"""Local control tower. Uses the same transport authentication as other desktop endpoints."""

import asyncio
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ...storage.models import new_id, now_ms
from ...tower import bus, report
from ...tower.meter import boundaries, decode
from ..sse import SSE_HEADERS, sse_event
from . import accounts, debates, tasks, workflows

router = APIRouter(prefix="/tower", tags=["control tower"])


def access(request: Request):
    with accounts.database() as db:
        # A fresh personal installation has a local owner, authenticated by the sidecar bearer.
        if not db.execute("SELECT 1 FROM accounts LIMIT 1").fetchone():
            return True
        user, _ = accounts.session(db, request)
        caps = accounts.permissions(db, user)
        accounts.check(
            user and ("monitor" in caps or "control" in caps),
            "请使用拥有控制塔权限的账户登录",
        )
        if "projects" not in caps:
            accounts.check(
                not db.execute(
                    """SELECT 1 FROM project_access
                WHERE gid NOT IN (SELECT gid FROM account_members WHERE uid=?) LIMIT 1""",
                    (user["id"],),
                ).fetchone(),
                "当前身份无法查看包含受限项目的全局数据",
            )
        return "control" in caps


def operator(request: Request):
    accounts.check(access(request), "需要运行控制权限")


@router.get("/snapshot")
def snapshot(can_control: bool = Depends(access)):
    return report.snapshot(can_control)


@router.get("/events", dependencies=[Depends(access)])
def history(
    after: int = Query(0, ge=0),
    before: int | None = None,
    task: str | None = None,
    agent: str | None = None,
    kind: str | None = None,
    q: str = Query("", max_length=120),
    limit: int = Query(100, ge=1, le=500),
):
    with bus.connection() as db:
        return {
            "events": report.event_rows(
                db,
                after=after,
                before=before,
                task=task,
                agent=agent,
                kind=kind,
                q=q,
                limit=limit,
                forward=after > 0,
            )
        }


def read_batch(req, after):
    access(req)
    with bus.connection() as db:
        return report.event_rows(db, after=after, limit=200, forward=True)


@router.get("/stream", dependencies=[Depends(access)])
async def stream(request: Request, after: int = Query(0, ge=0)):
    """Backfill then tail the commit log. Heartbeats carry no fabricated activity."""
    last = request.headers.get("last-event-id")
    if last and last.isdecimal() and len(last) < 19:
        after = max(after, int(last))

    async def send(cursor):
        bus.listeners += 1
        try:
            yield sse_event({"type": "ready", "cursor": cursor})
            while bus.signal is not None and not await request.is_disconnected():
                signal = bus.signal
                signal.clear()
                try:
                    events = await asyncio.to_thread(read_batch, request, cursor)
                except HTTPException:
                    yield sse_event({"type": "revoked"})
                    break
                if events:
                    cursor = events[-1]["event_id"]
                    yield sse_event(
                        {"type": "events", "events": events, "cursor": cursor}, cursor
                    )
                    continue
                try:
                    await asyncio.wait_for(signal.wait(), timeout=4)
                except TimeoutError:
                    yield sse_event({"type": "heartbeat", "timestamp": now_ms()})
        finally:
            bus.listeners -= 1

    return StreamingResponse(
        send(after), media_type="text/event-stream", headers=SSE_HEADERS
    )


@router.get("/usage", dependencies=[Depends(access)])
def usage(
    group: Literal["model", "provider", "agent", "project", "task", "day"] = "model",
    period: Literal["daily", "monthly", "all"] = "monthly",
):
    with bus.connection() as db:
        day, month = boundaries()
        return {
            "items": report.stats(
                db, group, {"daily": day, "monthly": month, "all": 0}[period]
            )
        }


@router.get("/detail", dependencies=[Depends(access)])
def detail(task: str | None = None, agent: str | None = None, call: str | None = None):
    with bus.connection() as db:
        predicates = []
        args = []
        for col, value in (("task_id", task), ("agent_id", agent), ("id", call)):
            if value:
                predicates.append(col + "=?")
                args.append(value)
        where = " AND ".join(predicates) or "1"
        calls = report.rows(
            db,
            "SELECT * FROM model_calls WHERE "
            + where
            + " ORDER BY started DESC LIMIT 100",
            *args,
        )
        for c in calls:
            c["pricing"] = decode(c["pricing"])
        if call and calls:
            task, agent = calls[0]["task_id"], calls[0]["agent_id"]
        info = report.event_rows(db, task=task, agent=agent, limit=200)
        output = None
        failure = None
        if task:
            public = db.execute(
                """SELECT content FROM (
                SELECT content,created_at FROM messages WHERE (parent_id=? OR conversation_id=?) AND role IN ('agent','assistant') AND (? IS NULL OR agent_id=?)
                UNION ALL SELECT content,created_at FROM debate_messages WHERE session_id=? AND (? IS NULL OR participant_id=?)
                UNION ALL SELECT output,finished_at FROM workflow_run_steps WHERE run_id=? AND (? IS NULL OR agent_key=?) AND status='completed'
                ) ORDER BY created_at DESC LIMIT 1""",
                (task, task, agent, agent, task, agent, agent, task, agent, agent),
            ).fetchone()
            output = report.brief(public[0], 400) if public else None
            row = db.execute(
                """SELECT error, json_extract(plan,'$.summary'), json_extract(result,'$.execution.status')
                    FROM tasks WHERE id=? UNION ALL SELECT error,json_extract(conclusion,'$.recommendation'),NULL FROM debate_sessions WHERE id=?
                    UNION ALL SELECT error,NULL,status FROM workflow_runs WHERE id=?""",
                (task, task, task),
            ).fetchone()
            if row:
                if not agent and (row[1] or row[2]):
                    output = report.brief(row[1], 400) or output or row[2]
                failure = report.brief(row[0], 180)
        return {"calls": calls, "events": info, "output": output, "error": failure}


class Confirmation(BaseModel):
    confirm: Literal[True]


class Budget(Confirmation):
    scope: Literal["daily", "monthly", "task", "model"]
    target: str = Field("", max_length=120)
    provider_id: str = Field("", max_length=64)
    token_limit: int = Field(0, ge=0, le=10**12)
    cost_limit: float = Field(0, ge=0, le=10**10, allow_inf_nan=False)
    warning: int = Field(80, ge=1, le=100)
    currency: str = Field("CNY", pattern="^[A-Z]{3}$")


@router.post("/budgets", dependencies=[Depends(operator)])
def set_budget(b: Budget):
    accounts.check(b.token_limit or b.cost_limit, "请填写至少一个限额", 400)
    target = b.target if b.scope in {"task", "model"} else ""
    provider = b.provider_id if b.scope == "model" else ""
    with bus.connection(True) as db:
        if b.scope == "task":
            accounts.check(
                any(
                    db.execute(
                        "SELECT id FROM " + table + " WHERE id=?", (target,)
                    ).fetchone()
                    for table in (
                        "tasks",
                        "workflow_runs",
                        "debate_sessions",
                        "conversations",
                    )
                ),
                "任务不存在",
                404,
            )
        if b.scope == "model":
            check_model(db, provider, target)
        old = db.execute(
            "SELECT id FROM budget_rules WHERE scope=? AND target=? AND provider_id=?",
            (b.scope, target, provider),
        ).fetchone()
        uid = old[0] if old else new_id()
        db.execute(
            "INSERT OR REPLACE INTO budget_rules VALUES(?,?,?,?,?,?,?,?,?)",
            (
                uid,
                b.scope,
                target,
                provider,
                b.token_limit,
                b.cost_limit,
                b.currency,
                b.warning,
                now_ms(),
            ),
        )
        bus.record(db, "budget.changed", b.scope, rule_id=uid)
    return {"id": uid}


@router.post("/budgets/{uid}/remove", dependencies=[Depends(operator)])
def remove_budget(uid: str, b: Confirmation):
    with bus.connection(True) as db:
        accounts.check(
            db.execute("DELETE FROM budget_rules WHERE id=?", (uid,)).rowcount,
            "规则不存在",
            404,
        )
        bus.record(db, "budget.removed", "done", rule_id=uid)
    return {"ok": True}


def check_model(db, provider, model):
    p = db.execute(
        "SELECT default_model,fallback_models FROM model_providers WHERE id=?",
        (provider,),
    ).fetchone()
    accounts.check(
        p
        and model
        and (
            model == p[0]
            or model in decode(p[1])
            or db.execute(
                "SELECT 1 FROM models WHERE provider_id=? AND model_id=?",
                (provider, model),
            ).fetchone()
        ),
        "模型未配置",
        404,
    )


class Switch(Confirmation):
    provider_id: str
    model_id: str
    disabled: bool


@router.post("/model", dependencies=[Depends(operator)])
def model(b: Switch):
    with bus.connection(True) as db:
        check_model(db, b.provider_id, b.model_id)
        if b.disabled:
            db.execute(
                "INSERT OR REPLACE INTO tower_model_blocks VALUES(?,?,?)",
                (b.provider_id, b.model_id, now_ms()),
            )
        else:
            db.execute(
                "DELETE FROM tower_model_blocks WHERE provider_id=? AND model_id=?",
                (b.provider_id, b.model_id),
            )
        bus.record(
            db,
            "model.disabled" if b.disabled else "model.enabled",
            "done",
            provider=b.provider_id,
            model=b.model_id,
        )
    return {"ok": True}


class Clear(Confirmation):
    through: int = Field(ge=0)


@router.post("/clear", dependencies=[Depends(operator)])
def clear(b: Clear):
    with bus.connection(True) as db:
        count = db.execute(
            "DELETE FROM execution_events WHERE event_id<=?", (b.through,)
        ).rowcount
        bus.record(db, "system.events_cleared", "done", count=count)
    return {"count": count}


class Action(Confirmation):
    mode: Literal["task", "workflow", "debate"]
    task_id: str
    action: Literal["pause", "resume", "cancel", "terminate", "retry"]
    agent_id: str | None = None


async def retry(b):
    from ...orchestration.runner import normalize_options, start_task

    table = {"task": "tasks", "workflow": "workflow_runs", "debate": "debate_sessions"}[
        b.mode
    ]
    with bus.connection(True) as db:
        row = db.execute(f"SELECT * FROM {table} WHERE id=?", (b.task_id,)).fetchone()
        accounts.check(
            row and row["status"] in {"failed", "cancelled"},
            "只允许重试失败或取消的任务",
            409,
        )
        if b.mode == "task":
            result = decode(row["result"])
            revision = int(result.get("revision", 1)) + 1
            opts = normalize_options(result)
            # Re-plan from scratch, retaining the same task budget. Never replay tool grants.
            db.execute(
                "UPDATE approvals SET status='expired' WHERE task_id=? AND status='pending'",
                (b.task_id,),
            )
            db.execute(
                "UPDATE tasks SET status='queued',plan=NULL,error='',result=?,updated_at=? WHERE id=?",
                (json.dumps({"revision": revision, **opts}), now_ms(), b.task_id),
            )
        if b.mode == "debate":
            participants = report.rows(
                db,
                "SELECT provider_id,model FROM debate_participants WHERE session_id=? ORDER BY position",
                b.task_id,
            )
    if b.mode == "task":
        start_task(b.task_id, revision=revision, opts=opts)
        return b.task_id
    if b.mode == "workflow":
        result = await workflows.start_run(
            row["workflow_id"], workflows.RunCreate(goal=row["goal"])
        )
        return result["run"]["id"]
    options = decode(row["options"])
    result = await debates.create_debate(
        debates.DebateCreate(
            goal=row["goal"],
            participants=participants,
            rounds=row["rounds"],
            **{
                k: options[k]
                for k in (
                    "token_budget",
                    "timeout_seconds",
                    "cost_budget",
                    "reviewer_index",
                )
                if k in options
            },
        )
    )
    return result["session"]["id"]


@router.post("/action", dependencies=[Depends(operator)])
async def action(b: Action):
    from ...workflows.service import control_workflow

    task = b.task_id
    act = b.action
    if b.agent_id:
        accounts.check(act == "terminate", "Agent 标识只能用于终止当前执行", 400)
        with bus.connection() as db:
            active = db.execute(
                "SELECT id FROM model_calls WHERE agent_id=? AND task_id=? AND ended IS NULL UNION SELECT id FROM tool_calls WHERE agent_id=? AND task_id=? AND status='running'",
                (b.agent_id, task, b.agent_id, task),
            ).fetchone()
            accounts.check(active, "Agent 已结束，请刷新后再操作", 409)
    if act == "terminate" and b.mode == "debate" and b.agent_id:
        from ...debate.control import get_control

        ctrl = get_control(task)
        request = ctrl.actor_calls.get(b.agent_id) if ctrl else None
        accounts.check(request and not request.done(), "该模型调用已结束", 409)
        await debates.remove_participant(task, b.agent_id)
        ctrl.terminated.add(b.agent_id)
        request.cancel()
    elif act == "retry":
        task = await retry(b)
    elif b.mode == "workflow":
        accounts.check(control_workflow(task, act), "工作流没有运行", 409)
    else:
        api = tasks if b.mode == "task" else debates
        handler = {
            "terminate": api.cancel,
            "cancel": api.cancel,
            "pause": api.pause,
            "resume": api.resume,
        }[act]
        await handler(task)
    await bus.publish(
        "control." + act,
        "requested",
        task=b.task_id,
        agent=b.agent_id,
        mode=b.mode,
        new_id=task,
    )
    return {"task_id": task}
