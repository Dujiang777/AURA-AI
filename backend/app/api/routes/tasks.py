"""任务接口：发起多智能体任务、事件流（SSE，带 seq 可续传）、审批门、暂停 / 继续 / 取消。

安全边界：
- 所有接口都在全局 Bearer 令牌校验之后；审批只能由持有本地令牌的桌面用户发起。
- Agent 的输出（含方案 JSON）只是提案：任务状态、审批单只能由本模块的后端代码改写。
- 审批门只在 `awaiting_approval` 且存在 pending 审批单时接受决策，其余情况一律 409。
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ...core.config import get_settings
from ...models.base import ModelError
from ...models.registry import resolve_target
from ...orchestration.events import SSE_END_STATUSES, emit_event, event_dict
from ...orchestration.executor import start_execution
from ...orchestration.runner import (
    ACTIVE_STATUSES,
    cancel_task,
    default_options,
    normalize_options,
    pause_task,
    resume_task,
    runner_of,
    start_task,
)
from ...orchestration.serialize import approval_dict, task_dict
from ...storage.db import get_sessionmaker
from ...storage.models import Approval, Conversation, Message, Task, TaskEvent, ToolCall, new_id, now_ms
from ..sse import SSE_HEADERS, sse_event
from .conversations import DEFAULT_TITLE, _auto_title, _http_from_model_error, _summary

logger = logging.getLogger("aura.tasks")

router = APIRouter(prefix="/tasks", tags=["tasks"])


# --------------------------------------------------------------------------- 请求体


class TaskCreate(BaseModel):
    goal: str = Field(min_length=1, max_length=4000)
    conversation_id: str | None = None
    max_rounds: int | None = Field(default=None, ge=1, le=3)
    token_budget: int | None = Field(default=None, ge=200, le=200_000)
    timeout_seconds: int | None = Field(default=None, ge=5, le=1800)


class TaskDecision(BaseModel):
    decision: Literal["approve", "reject", "rework"]
    note: str = Field(default="", max_length=2000)


async def _load_task(task_id: str) -> Task:
    async with get_sessionmaker()() as session:
        task = await session.get(Task, task_id)
        if task is None:
            raise HTTPException(status_code=404, detail="任务不存在")
        return task


async def _approval_for(task: Task) -> dict[str, Any] | None:
    approval_id = (task.result or {}).get("approval_id")
    if not approval_id:
        return None
    async with get_sessionmaker()() as session:
        row = await session.get(Approval, str(approval_id))
        return approval_dict(row) if row is not None else None


# --------------------------------------------------------------------------- 任务列表 / 详情


@router.get("")
async def list_tasks(limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0)) -> dict:
    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(select(Task).order_by(Task.created_at.desc()).limit(limit).offset(offset))
        ).scalars().all()
        total = (await session.execute(select(func.count()).select_from(Task))).scalar_one()
        return {"tasks": [task_dict(t) for t in rows], "total": int(total)}


@router.get("/{task_id}")
async def get_task(task_id: str) -> dict:
    task = await _load_task(task_id)
    return {"task": task_dict(task), "approval": await _approval_for(task)}


@router.get("/{task_id}/tree")
async def get_task_tree(task_id: str) -> dict:
    """任务树：方案步骤（含依赖 / 工具）+ 执行状态 + 工具调用审计，按拓扑层级组织。"""
    task = await _load_task(task_id)
    plan = task.plan or {}
    exec_state = (task.result or {}).get("execution") or {}
    plan_steps = list(plan.get("steps") or [])
    exec_steps = {str(s.get("id") or ""): s for s in exec_state.get("steps") or []}

    async with get_sessionmaker()() as session:
        calls = (
            await session.execute(
                select(ToolCall).where(ToolCall.task_id == task_id).order_by(ToolCall.created_at)
            )
        ).scalars().all()
    calls_by_step: dict[str, list[dict[str, Any]]] = {}
    for c in calls:
        calls_by_step.setdefault(str(c.step_id or ""), []).append(
            {
                "id": c.id,
                "tool_name": c.tool_name,
                "status": c.status,
                "risk_level": c.risk_level,
                "error": c.error,
                "duration_ms": c.duration_ms,
                "created_at": c.created_at,
            }
        )

    nodes: list[dict[str, Any]] = []
    for i, s in enumerate(plan_steps):
        sid = str(s.get("id") or f"s{i+1}")
        es = exec_steps.get(sid) or {}
        nodes.append(
            {
                "id": sid,
                "title": str(s.get("title") or ""),
                "detail": str(s.get("detail") or ""),
                "risk": str(s.get("risk") or es.get("risk") or "low"),
                "depends_on": [str(d) for d in (s.get("depends_on") or [])],
                "tools": [str(t) for t in (s.get("tools") or [])],
                "status": str(es.get("status") or "pending"),
                "note": str(es.get("note") or ""),
                "tool_calls": calls_by_step.get(sid, []),
            }
        )
    # 无方案步骤但有执行状态（降级路径）
    for sid, es in exec_steps.items():
        if not any(n["id"] == sid for n in nodes):
            nodes.append(
                {
                    "id": sid,
                    "title": str(es.get("title") or sid),
                    "detail": "",
                    "risk": str(es.get("risk") or "low"),
                    "depends_on": [],
                    "tools": [],
                    "status": str(es.get("status") or "pending"),
                    "note": str(es.get("note") or ""),
                    "tool_calls": calls_by_step.get(sid, []),
                }
            )
    loose_calls = calls_by_step.get("", [])
    counts = {"steps": len(nodes), "tool_calls": sum(len(n["tool_calls"]) for n in nodes) + len(loose_calls)}
    for key in ("completed", "failed", "skipped", "pending", "running"):
        counts[key] = sum(1 for n in nodes if n["status"] == key)
    return {
        "task": task_dict(task),
        "tree": {
            "goal": task.goal,
            "status": task.status,
            "execution_status": str(exec_state.get("status") or ""),
            "started_at": exec_state.get("started_at"),
            "finished_at": exec_state.get("finished_at"),
            "nodes": nodes,
            "loose_tool_calls": loose_calls,
            "counts": counts,
        },
    }


# --------------------------------------------------------------------------- 发起任务


@router.post("", status_code=201)
async def create_task(payload: TaskCreate) -> dict:
    goal = payload.goal.strip()
    if not goal:
        raise HTTPException(status_code=400, detail="任务目标不能为空")
    settings = get_settings()
    if payload.max_rounds is not None and payload.max_rounds > settings.discussion_max_rounds:
        raise HTTPException(status_code=400, detail=f"讨论轮数上限为 {settings.discussion_max_rounds}")

    opts = normalize_options(
        {
            "max_rounds": payload.max_rounds,
            "token_budget": payload.token_budget,
            "timeout_seconds": payload.timeout_seconds,
        }
    )

    async with get_sessionmaker()() as session:
        if payload.conversation_id:
            conv = await session.get(Conversation, payload.conversation_id)
            if conv is None:
                raise HTTPException(status_code=404, detail="对话不存在")
            existing = (
                await session.execute(
                    select(Task).where(Task.conversation_id == conv.id).order_by(Task.created_at.desc()).limit(1)
                )
            ).scalar_one_or_none()
            if existing is not None:
                raise HTTPException(status_code=409, detail="该会话已有一个任务，请新建对话后再发起")
            try:
                target = await resolve_target(session, provider_id=conv.model_provider_id, model=conv.model_name)
            except ModelError as exc:
                raise _http_from_model_error(exc) from exc
            conv.mode = "task"
            conv.model_provider_id = target.provider_id
            conv.model_name = target.model
            if conv.title in {"", DEFAULT_TITLE}:
                conv.title = _auto_title(goal)
            created = now_ms()
            session.add(
                Message(
                    id=new_id(),
                    conversation_id=conv.id,
                    role="user",
                    content=goal,
                    content_type="text",
                    created_at=created,
                    updated_at=created,
                )
            )
        else:
            try:
                target = await resolve_target(session, provider_id=None, model=None)
            except ModelError as exc:
                raise _http_from_model_error(exc) from exc
            conv = Conversation(
                id=new_id(),
                title=_auto_title(goal),
                mode="task",
                model_provider_id=target.provider_id,
                model_name=target.model,
            )
            session.add(conv)
            await session.flush()
            created = now_ms()
            session.add(
                Message(
                    id=new_id(),
                    conversation_id=conv.id,
                    role="user",
                    content=goal,
                    content_type="text",
                    created_at=created,
                    updated_at=created,
                )
            )

        conv.updated_at = now_ms()
        task = Task(
            id=new_id(),
            conversation_id=conv.id,
            goal=goal,
            complexity="unknown",
            status="queued",
            plan=None,
            result={"revision": 1, **opts},
            cost={
                "tokens_used": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "model_calls": 0,
                "budget": opts["token_budget"],
                "max_rounds": opts["max_rounds"],
                "seats": [],
                "revision": 1,
            },
            error="",
        )
        session.add(task)
        await session.commit()
        await session.refresh(task)
        await session.refresh(conv)
        task_data = task_dict(task)
        conv_data = await _summary(session, conv)

    await emit_event(task.id, "task.created", {"task": task_data, "conversation_id": conv.id, "options": opts})
    start_task(task.id, revision=1, feedback="", opts=opts)
    return {"task": task_data, "conversation": conv_data, "options": opts}


# --------------------------------------------------------------------------- 审批门


@router.post("/{task_id}/approve")
async def decide_task(task_id: str, payload: TaskDecision) -> dict:
    note = payload.note.strip()
    if payload.decision == "rework" and not note:
        raise HTTPException(status_code=400, detail="重新讨论需要填写修改意见")

    rework_opts: dict[str, Any] | None = None
    rework_revision = 0
    async with get_sessionmaker()() as session:
        task = await session.get(Task, task_id)
        if task is None:
            raise HTTPException(status_code=404, detail="任务不存在")
        result = dict(task.result or {})
        approval_id = result.get("approval_id")
        approval = await session.get(Approval, str(approval_id)) if approval_id else None
        if task.status != "awaiting_approval" or approval is None or approval.status != "pending":
            raise HTTPException(status_code=409, detail="当前任务不在待审批状态（可能已审批或正在讨论）")

        now = now_ms()
        approval.decided_by = "user"
        approval.decided_at = now
        approval.decision_note = note
        event_type = ""
        event_payload: dict[str, Any] = {}

        if payload.decision == "approve":
            approval.status = "approved"
            task.status = "approved"
            result.update({"approved_at": now, "decision_note": note, "decided_approval_id": approval.id})
            event_type = "task.approved"
            event_payload = {"status": "approved", "approval_id": approval.id, "note": note}
        elif payload.decision == "reject":
            approval.status = "rejected"
            task.status = "rejected"
            result.update({"rejected_at": now, "decision_note": note, "decided_approval_id": approval.id})
            event_type = "task.rejected"
            event_payload = {"status": "rejected", "approval_id": approval.id, "note": note}
        else:
            approval.status = "expired"
            approval.decision_note = note or "用户要求重新讨论"
            rework_revision = int(result.get("revision") or 1) + 1
            defaults = default_options()
            rework_opts = normalize_options(
                {
                    "max_rounds": result.get("max_rounds", defaults["max_rounds"]),
                    "token_budget": result.get("token_budget", defaults["token_budget"]),
                    "timeout_seconds": result.get("timeout_seconds", defaults["timeout_seconds"]),
                }
            )
            task.status = "queued"
            task.complexity = "unknown"
            task.error = ""
            result.update(
                {
                    "revision": rework_revision,
                    "rework_note": note,
                    "rework_from_approval": approval.id,
                    "degraded": False,
                    "stop_reason": "",
                    **rework_opts,
                }
            )
            task.cost = {
                "tokens_used": 0,
                "prompt_tokens": 0,
                "completion_tokens": 0,
                "model_calls": 0,
                "budget": rework_opts["token_budget"],
                "max_rounds": rework_opts["max_rounds"],
                "seats": [],
                "revision": rework_revision,
            }
            event_type = "task.rework"
            event_payload = {
                "status": "queued",
                "note": note,
                "revision": rework_revision,
                "approval_id": approval.id,
            }

        task.result = result
        task.updated_at = now
        await session.commit()
        await session.refresh(task)
        await session.refresh(approval)
        task_data = task_dict(task)
        approval_data = approval_dict(approval)

    await emit_event(task_id, event_type, event_payload)
    if payload.decision == "rework" and rework_opts is not None:
        start_task(task_id, revision=rework_revision, feedback=note, opts=rework_opts)
    if payload.decision == "approve":
        # 阶段四：方案批准后启动工具执行（经 Tool Gateway；高风险会再进工具级审批）
        start_execution(task_id)
    return {"task": task_data, "approval": approval_data}


# --------------------------------------------------------------------------- 暂停 / 继续 / 取消


@router.post("/{task_id}/pause")
async def pause(task_id: str) -> dict:
    task = await _load_task(task_id)
    if task.status not in ACTIVE_STATUSES:
        raise HTTPException(status_code=409, detail="只有进行中的任务可以暂停")
    if not pause_task(task_id):
        raise HTTPException(status_code=409, detail="任务当前没有在运行")
    task = await _load_task(task_id)
    return {"task": task_dict(task)}


@router.post("/{task_id}/resume")
async def resume(task_id: str) -> dict:
    task = await _load_task(task_id)
    if task.status not in ACTIVE_STATUSES:
        raise HTTPException(status_code=409, detail="只有已暂停或进行中的任务可以继续")
    if not resume_task(task_id):
        raise HTTPException(status_code=409, detail="任务当前没有在运行")
    task = await _load_task(task_id)
    return {"task": task_dict(task)}


@router.post("/{task_id}/cancel")
async def cancel(task_id: str) -> dict:
    task = await _load_task(task_id)
    if task.status not in ACTIVE_STATUSES:
        raise HTTPException(status_code=409, detail="只有进行中的任务可以取消")
    runner = runner_of(task_id)
    if not cancel_task(task_id):
        raise HTTPException(status_code=409, detail="任务当前没有在运行")
    if runner is not None:
        try:
            await asyncio.wait_for(asyncio.shield(runner), timeout=3.0)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            pass
    task = await _load_task(task_id)
    return {"task": task_dict(task)}


# --------------------------------------------------------------------------- 事件流（SSE，可续传）


@router.get("/{task_id}/events")
async def task_events(
    task_id: str,
    request: Request,
    after: int = Query(default=0, ge=0),
) -> StreamingResponse:
    await _load_task(task_id)
    start_after = int(after)
    last_event_id = request.headers.get("last-event-id")
    if last_event_id and last_event_id.strip().isdigit():
        start_after = max(start_after, int(last_event_id.strip()))

    async def gen():
        cursor = start_after
        while True:
            if await request.is_disconnected():
                break
            async with get_sessionmaker()() as session:
                rows = (
                    await session.execute(
                        select(TaskEvent)
                        .where(TaskEvent.task_id == task_id, TaskEvent.seq > cursor)
                        .order_by(TaskEvent.seq.asc())
                        .limit(200)
                    )
                ).scalars().all()
                task = await session.get(Task, task_id)
                status = task.status if task is not None else "failed"
            for row in rows:
                cursor = row.seq
                yield sse_event(event_dict(row), row.seq)
            if status in SSE_END_STATUSES and not rows:
                break
            await asyncio.sleep(0.12)

    return StreamingResponse(gen(), media_type="text/event-stream; charset=utf-8", headers=dict(SSE_HEADERS))

