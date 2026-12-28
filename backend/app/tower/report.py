"""Read models built in one SQLite snapshot. Never select credentials, prompts or tool payloads."""

import re
import shutil
from datetime import datetime, timedelta

from ..core.config import get_settings
from ..storage.models import now_ms
from ..tools.sanitize import scrub_secrets
from . import bus
from .meter import boundaries, decode, limits

ACTIVE = {
    "queued",
    "running",
    "analyzing",
    "discussing",
    "drafting",
    "executing",
    "cancelling",
}
WAITING = {"awaiting_approval", "awaiting_tool_approval", "approved"}
LIVE_CALLS = {"thinking", "streaming"}
PRIVATE = re.compile(
    r"(?i)(?:sk-[\w-]{6,}|(?:bearer|password|secret|token|api[_ -]?key|密码|密钥|口令|验证码)\s*[:：=\s]*\S+|[A-Za-z0-9_-]{35,}|https?://\S+)"
)


def brief(text, length=120):
    # Providers can put marked reasoning blocks inside the visible content field.
    content = re.sub(
        r"(?is)<(think|thinking|reasoning)\b[^>]*>.*?(?:</\1\s*>|$)",
        "",
        str(text or ""),
    )
    return PRIVATE.sub("[已隐藏]", scrub_secrets(content)).strip()[:length]


def rows(db, sql, *values):
    return [dict(r) for r in db.execute(sql, values)]


def event_rows(
    db,
    *,
    after=0,
    before=None,
    task=None,
    agent=None,
    kind=None,
    q=None,
    limit=100,
    forward=False,
):
    clauses = ["event_id>?"]
    args = [after]
    for col, op, val in (
        ("event_id", "<", before),
        ("task_id", "=", task),
        ("agent_id", "=", agent),
    ):
        if val is not None:
            clauses.append(col + op + "?")
            args.append(val)
    if kind:
        clauses.append("event_type LIKE ?")
        args.append(kind + ".%")
    if q:
        clauses.append(
            "instr(lower(event_type||' '||status||' '||coalesce(task_id,'')||' '||coalesce(agent_id,'')||' '||coalesce(provider_id,'')||' '||coalesce(model_id,'')||' '||coalesce(metadata,'')), lower(?))>0"
        )
        args.append(q)
    direction = "ASC" if forward else "DESC"
    result = rows(
        db,
        "SELECT * FROM execution_events WHERE "
        + " AND ".join(clauses)
        + f" ORDER BY event_id {direction} LIMIT ?",
        *args,
        limit,
    )
    for e in result:
        e["metadata"] = {
            k: v for k, v in decode(e["metadata"]).items() if v is not None
        }
    return result


def fault(code):
    if code in (
        "timeout",
        "unreachable",
        "network_error",
        "connection_error",
        "connect_error",
        "proxy_error",
        "network",
    ):
        return "网络"
    if code in (
        "bad_request",
        "provider_unavailable",
        "not_found",
        "auth_error",
        "unauthorized",
        "rate_limit",
        "rate_limited",
        "server_error",
        "http_error",
        "invalid_api_key",
        "provider_error",
    ):
        return "外部 API"
    if code in ("runtime_error", "interrupted", "credential_unavailable"):
        return "本地系统"
    return "模型调用"


def stats(db, by, since=0):
    cols = {
        "provider": "provider_id",
        "model": "provider_id,model_id",
        "agent": "agent_id",
        "project": "project_id",
        "task": "task_id",
        "day": "date(started/1000,'unixepoch','localtime')",
        "all": "'total'",
    }[by]
    # The only variable SQL fragment comes from the fixed map above.
    key = "provider_id,model_id AS label" if by == "model" else cols + " AS label"
    raw = rows(
        db,
        f"""SELECT {key},currency,cost_source, count(*) AS calls,
        coalesce(sum(prompt),0) AS input,coalesce(sum(completion),0) AS output,sum(cached) AS cached,
        sum(cost) AS amount,sum(usage_source='estimated') AS estimates,
        sum(usage_source IS NULL) AS missing
        FROM model_calls WHERE started>=? AND status!='blocked' AND ended IS NOT NULL
        GROUP BY {cols},currency,cost_source""",
        since,
    )
    totals = {}
    for r in raw:
        idx = (r.get("provider_id"), r["label"])
        item = totals.setdefault(
            idx,
            {
                "label": r["label"],
                "provider_id": r.get("provider_id"),
                "calls": 0,
                "input": 0,
                "output": 0,
                "cached": None,
                "actual": {},
                "estimated": {},
                "unknown": 0,
                "estimates": 0,
                "missing": 0,
            },
        )
        for name in ("calls", "input", "output", "estimates", "missing"):
            item[name] += r[name] or 0
        if r["cached"] is not None:
            item["cached"] = (item["cached"] or 0) + r["cached"]
        item["tokens"] = item["input"] + item["output"]
        if r["amount"] is None:
            item["unknown"] += r["calls"]
        else:
            item[r["cost_source"]][r["currency"]] = r["amount"]
    return sorted(totals.values(), key=lambda x: -x["tokens"])


def tasks(db):
    result = rows(
        db,
        """SELECT 'task' mode,t.id,t.status,t.goal,t.created_at,t.updated_at,t.conversation_id,
          coalesce(t.project_id,c.project_id) project_id, json_extract(t.result,'$.execution.steps') steps,
          NULL stage,NULL rounds,NULL round_no
          FROM tasks t LEFT JOIN conversations c ON t.conversation_id=c.id
        UNION ALL SELECT 'debate',d.id,d.status,d.goal,d.created_at,d.updated_at,d.conversation_id,
          c.project_id,NULL,d.stage,d.rounds,d.round_no
          FROM debate_sessions d LEFT JOIN conversations c ON d.conversation_id=c.id
        UNION ALL SELECT 'workflow',id,status,goal,created_at,coalesce(finished_at,updated_at),NULL,
          NULL,NULL,NULL,NULL,NULL FROM workflow_runs ORDER BY created_at DESC""",
    )
    flow = {}
    for step in rows(
        db,
        "SELECT run_id,step_key id,name,status,agent_key FROM workflow_run_steps ORDER BY ordinal",
    ):
        flow.setdefault(step["run_id"], []).append(step)
    totals = {r["label"]: r for r in stats(db, "task")}
    for t in result:
        t["goal"] = brief(t["goal"])
        t["running"] = t["status"] in ACTIVE
        t["waiting"] = t["status"] in WAITING
        t["usage"] = totals.get(t["id"])
        steps = flow.get(t["id"]) or decode(t.pop("steps")) or []
        t.pop("steps", None)
        t["step"] = next(
            (
                brief(x.get("name") or x.get("title") or x.get("id"))
                for x in steps
                if x.get("status") in {"running", "awaiting_approval"}
            ),
            None,
        )
        t["total"] = len(steps)
        t["done"] = sum(x.get("status") in {"completed", "skipped"} for x in steps)
        t["agents"] = []
    return result


def agents(db, jobs, calls, tools):
    by_id = {j["id"]: j for j in jobs}
    profiles = rows(
        db, "SELECT key id,name,role,enabled FROM agents ORDER BY created_at"
    )
    # The global monitor may show activity but never a private brief, answer or staff name.
    profiles.extend(rows(db, """SELECT DISTINCT s.id, '数字员工 · '||substr(s.id,1,6) name,
        '员工派单' role,json_extract(s.profile,'$.enabled') enabled
        FROM studio_staff s JOIN studio_jobs j ON j.staff=s.id"""))
    profiles.extend(rows(db, """SELECT o.id,'竞技场 · '||substr(o.id,1,6) name,
        '独立作答' role,1 enabled FROM studio_outputs o JOIN studio_jobs j ON j.id=o.job
        WHERE j.kind='arena' AND j.status='running'"""))
    participants = rows(
        db,
        """SELECT p.id,p.display_name name,'讨论参与者' role,p.status,p.session_id task_id,
        p.stage,p.model model_id,p.provider_id FROM debate_participants p JOIN debate_sessions s ON s.id=p.session_id
        WHERE s.status IN ('running','queued','paused')""",
    )
    agents_by_key = {r["id"]: r for r in profiles + participants}
    latest = {
        c["agent_id"]: c
        for c in rows(
            db,
            """SELECT id,agent_id,task_id,stage,status,started,ended,
             provider_id,model_id,output_chars,error_code FROM
             (SELECT *,row_number() OVER(PARTITION BY agent_id ORDER BY started DESC,rowid DESC) n
             FROM model_calls WHERE agent_id IS NOT NULL) WHERE n=1""",
        )
    }
    usage = {r["label"]: r for r in stats(db, "agent")}
    activity = {}
    for c in calls:
        if c["agent_id"]:
            activity.setdefault(c["agent_id"], []).append(c)
    for tool in tools:
        if tool["status"] == "running" and tool["agent_id"]:
            activity.setdefault(tool["agent_id"], []).append(
                dict(
                    tool,
                    stage="executing",
                    status="executing",
                    started=tool["created_at"],
                )
            )
    for task in jobs:
        if task["status"] in (
            "awaiting_approval",
            "awaiting_tool_approval",
            "queued",
            "paused",
            "executing",
        ):
            agent = (
                "executor"
                if task["status"] in ("executing", "awaiting_tool_approval")
                else "supervisor"
            )
            if (
                task["mode"] == "task"
                and not any(c["task_id"] == task["id"] for c in calls)
                and not any(c["task_id"] == task["id"] for c in activity.get(agent, []))
            ):
                activity.setdefault(agent, []).append(
                    {
                        "task_id": task["id"],
                        "status": task["status"],
                        "started": task["updated_at"],
                        "stage": task["status"],
                    }
                )
    result = []
    for key, profile in agents_by_key.items():
        active = activity.get(key, [])
        for c in active or [latest.get(key, {})]:
            task = by_id.get(c.get("task_id") or profile.get("task_id"))
            state = c.get("status", profile.get("status", "idle"))
            if active and task and task["status"] == "paused":
                state = "paused"
            elif (
                active
                and state == "thinking"
                and c.get("stage")
                in {
                    "reviewing",
                    "review",
                    "cross_review",
                    "revise",
                    "challenging",
                    "revising",
                    "executing",
                }
            ):
                state = {
                    "review": "reviewing",
                    "cross_review": "challenging",
                    "revise": "revising",
                }.get(c["stage"], c["stage"])
            elif state in WAITING:
                state = "waiting_approval"
            if (
                not active
                and task
                and task["status"] in {"cancelled", "failed"}
                and state in LIVE_CALLS
            ):
                state = task["status"]
            if state == "blocked":
                state = "failed"
            if active and task:
                task["agents"].append(profile["name"])
            # Show only previously persisted public messages, never streamed internal content.
            summary = None
            if task:
                public = db.execute(
                    """SELECT content FROM (
                    SELECT content,created_at FROM messages WHERE parent_id=? AND role='agent' AND agent_id=?
                    UNION ALL SELECT content,created_at FROM debate_messages WHERE session_id=? AND participant_id=?
                    UNION ALL SELECT output,finished_at FROM workflow_run_steps
                      WHERE run_id=? AND agent_key=? AND status='completed'
                    ) ORDER BY created_at DESC LIMIT 1""",
                    (task["id"], key) * 3,
                ).fetchone()
                if public:
                    summary = brief(public[0], 100)
            result.append(
                {
                    **profile,
                    "summary": summary,
                    **{k: v for k, v in c.items() if k not in {"id", "status"}},
                    "status": state,
                    "running": bool(
                        active and state not in {"paused", "queued", "waiting_approval"}
                    ),
                    "usage": usage.get(key),
                    "id": key,
                    "call_id": c.get("id"),
                }
            )
    return sorted(
        result,
        key=lambda a: (
            not a["running"],
            a["status"] not in {"paused", "waiting_approval", "queued"},
            -(a.get("started") or 0),
        ),
    )


def models(db):
    providers = rows(
        db,
        "SELECT id,name,kind,vendor,enabled,default_model,fallback_models,last_test_at,last_test_status FROM model_providers",
    )
    index = {}
    for p in providers:
        for model in [p["default_model"], *decode(p.pop("fallback_models"))]:
            index[(p["id"], model)] = {"label": model, "enabled": True}
    for m in rows(db, "SELECT provider_id,model_id,label,enabled FROM models"):
        index[(m["provider_id"], m["model_id"])] = m
    blocked = set(
        map(tuple, db.execute("SELECT provider_id,model_id FROM tower_model_blocks"))
    )
    usage = {(x["provider_id"], x["label"]): x for x in stats(db, "model")}
    perf = {
        (r["provider_id"], r["model_id"]): r
        for r in rows(
            db,
            """
        SELECT provider_id,model_id,count(*) requests,
        sum(status='completed') successes,sum(status='failed') failures,
        sum(ended IS NULL) active,max(started) last_call,
        avg(CASE WHEN status IN ('completed','failed') THEN ended-started END) latency
        FROM model_calls WHERE status!='blocked' GROUP BY provider_id,model_id""",
        )
    }
    probes = {}
    for p in rows(
        db,
        "SELECT provider_id,model_id,status,ended FROM model_calls WHERE mode='probe' AND status IN ('completed','failed') ORDER BY ended",
    ):
        probes[(p["provider_id"], p["model_id"])] = p
    return providers, [
        {
            **m,
            **perf.get(k, {}),
            "provider_id": k[0],
            "model_id": k[1],
            "blocked": k in blocked,
            "probe": probes.get(k),
            "usage": usage.get(k),
        }
        for k, m in index.items()
    ]


def snapshot(can_control):
    day, month = boundaries()
    with bus.connection() as db:
        cursor = db.execute(
            "SELECT coalesce(max(event_id),0) FROM execution_events"
        ).fetchone()[0]
        calls = rows(
            db,
            "SELECT id,mode,task_id,agent_id,provider_id,model_id,stage,status,started,output_chars FROM model_calls WHERE ended IS NULL",
        )
        jobs = tasks(db)
        tools = rows(
            db,
            """SELECT id,tool_name,status,task_id,agent_id,risk_level,duration_ms,created_at FROM tool_calls
             ORDER BY (status='running') DESC,created_at DESC LIMIT 60""",
        )
        team = agents(db, jobs, calls, tools)
        providers, model_rows = models(db)
        disk = shutil.disk_usage(get_settings().data_dir)
        errors = rows(
            db,
            """SELECT event_id,timestamp,event_type,task_id,agent_id,provider_id,model_id,status,
            json_extract(metadata,'$.error') code FROM execution_events
            WHERE status IN ('failed','blocked','error','denied') OR event_type LIKE '%.failed'
            ORDER BY event_id DESC LIMIT 12""",
        )
        for err in errors:
            err["category"] = (
                fault(err["code"])
                if err["event_type"].startswith("model.")
                else "本地执行"
            )
        today = datetime.now().date()
        last_week = [
            (today - timedelta(days=i)).isoformat() for i in reversed(range(7))
        ]
        daily = {
            r["label"]: r
            for r in stats(
                db,
                "day",
                int(
                    (
                        datetime.now().replace(
                            hour=0, minute=0, second=0, microsecond=0
                        )
                        - timedelta(days=6)
                    ).timestamp()
                    * 1000
                ),
            )
        }
        return {
            "cursor": cursor,
            "now": now_ms(),
            "control": can_control,
            "tasks": jobs,
            "agents": team,
            "calls": calls,
            "providers": providers,
            "models": model_rows,
            "tools": tools,
            "errors": errors,
            "counts": {
                "agents": len({x["id"] for x in team}),
                "running_agents": len({x["id"] for x in team if x["running"]}),
                "running": sum(j["running"] for j in jobs),
                "waiting": sum(j["waiting"] for j in jobs),
                "completed": sum(j["status"] == "completed" for j in jobs),
                "failed": sum(j["status"] == "failed" for j in jobs),
            },
            "today": next(iter(stats(db, "all", day)), None),
            "month": next(iter(stats(db, "all", month)), None),
            "trend": [{"date": d, "usage": daily.get(d)} for d in last_week],
            "projects": {
                r[0]: brief(r[1]) for r in db.execute("SELECT id,name FROM projects")
            },
            "budgets": [
                {**r, **limits(db, r)}
                for r in rows(db, "SELECT * FROM budget_rules ORDER BY updated_at DESC")
            ],
            "events": event_rows(db, limit=40),
            "system": event_rows(db, kind="system", limit=12),
            "approvals": rows(
                db,
                "SELECT id,task_id,action,status,risk_level,created_at FROM approvals WHERE status='pending' ORDER BY created_at DESC",
            ),
            "health": {
                "disk_free": disk.free,
                "disk_total": disk.total,
                "database": db.execute("SELECT 1").fetchone()[0] == 1,
                "runtime": bus.signal is not None,
                "skill_ready": db.execute("SELECT 1 FROM skill_installs LIMIT 1").description is not None,
                "extensions": dict(bus.extensions),
                "sse_clients": bus.listeners,
                "mcp": rows(
                    db,
                    "SELECT id,name,transport,enabled,last_status,last_checked_at FROM mcp_servers",
                ),
            },
        }
