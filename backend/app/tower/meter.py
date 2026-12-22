"""One row per physical inference request (including retries and probes)."""

import asyncio
import json
import math
from datetime import datetime

from ..models.base import ModelError
from ..storage.models import new_id, now_ms
from . import bus


def boundaries():
    day = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    return int(day.timestamp() * 1000), int(day.replace(day=1).timestamp() * 1000)


def decode(data):
    return (json.loads(data) or {}) if isinstance(data, str) and data else {}


def quote(db, provider, model):
    row = db.execute(
        "SELECT input_price,output_price,currency FROM models WHERE provider_id=? AND model_id=?",
        (provider, model),
    ).fetchone()
    if row and (row[0] or row[1]):
        return {
            "source": "model",
            "input": row[0],
            "output": row[1],
            "currency": row[2],
        }
    row = db.execute(
        "SELECT pricing FROM model_providers WHERE id=?", (provider,)
    ).fetchone()
    price = decode(row[0]) if row else {}
    if price.get("input_per_mtok") or price.get("output_per_mtok"):
        return {
            "source": "provider",
            "input": price.get("input_per_mtok") or 0,
            "output": price.get("output_per_mtok") or 0,
            "currency": price.get("currency") or "CNY",
        }
    return {"source": "unknown", "currency": None}


def limits(db, rule):
    """Model caps are monthly, task caps span a run, global rules use local calendar time."""
    day, month = boundaries()
    scope = rule["scope"]
    cond = "status!='blocked'"
    args = []
    if scope == "task":
        cond += " AND task_id=?"
        args.append(rule["target"])
    else:
        cond += " AND started>=?"
        args.append(day if scope == "daily" else month)
    if scope == "model":
        cond += " AND provider_id=? AND model_id=?"
        args.extend([rule["provider_id"], rule["target"]])
    tokens, cost, unknown = db.execute(
        f"""SELECT coalesce(sum(coalesce(prompt,0)+coalesce(completion,0)),0),
        coalesce(sum(CASE WHEN currency=? THEN cost ELSE 0 END),0),
        count(CASE WHEN cost IS NULL AND ended IS NOT NULL AND (prompt>0 OR completion>0) THEN 1 END)
        FROM model_calls WHERE {cond}""",
        (rule["currency"], *args),
    ).fetchone()
    ratio = max(
        tokens / rule["token_limit"] if rule["token_limit"] else 0,
        cost / rule["cost_limit"] if rule["cost_limit"] else 0,
    )
    return {
        "tokens": tokens,
        "cost": cost,
        "unknown": unknown,
        "ratio": ratio,
        "state": "blocked"
        if ratio >= 1
        else "warning"
        if ratio * 100 >= rule["warning"]
        else "normal",
    }


def admission(db, provider, model, task, price):
    if db.execute(
        "SELECT 1 FROM tower_model_blocks WHERE provider_id=? AND model_id=?",
        (provider, model),
    ).fetchone():
        return "model_disabled"
    if db.execute(
        "SELECT 1 FROM models WHERE provider_id=? AND model_id=? AND enabled=0",
        (provider, model),
    ).fetchone():
        return "model_disabled"
    for r in db.execute(
        """SELECT * FROM budget_rules WHERE scope IN ('daily','monthly')
                          OR (scope='task' AND target=?) OR (scope='model' AND provider_id=? AND target=?)""",
        (task, provider, model),
    ):
        used = limits(db, r)
        if r["token_limit"] and used["tokens"] >= r["token_limit"]:
            return "budget_exhausted"
        if r["cost_limit"]:
            if not price.get("currency") or price["currency"] != r["currency"]:
                return "unpriced_budget"
            if used["cost"] >= r["cost_limit"]:
                return "budget_exhausted"
    return None


REASONS = {
    "model_disabled": "控制塔已禁用此模型",
    "budget_exhausted": "已达到控制塔预算上限，后续请求已暂停",
    "unpriced_budget": "预算缺少可用的同币种模型价格，已暂停调用",
}


def start(call_id, provider, model, trace):
    mode, task, agent, stage = trace
    project = None
    with bus.connection(True) as db:
        if task:
            row = db.execute(
                """SELECT coalesce(t.project_id,c.project_id) FROM tasks t LEFT JOIN conversations c ON t.conversation_id=c.id WHERE t.id=?
                         UNION ALL SELECT project_id FROM conversations WHERE id=?
                         UNION ALL SELECT project_id FROM conversations WHERE id=(SELECT conversation_id FROM debate_sessions WHERE id=?)
                         UNION ALL SELECT nullif(project_id,'') FROM skill_runs WHERE task_id=? AND status='running' LIMIT 1""",
                (task, task, task, task),
            ).fetchone()
            project = row[0] if row else None
        price = quote(db, provider, model)
        reason = admission(db, provider, model, task, price)
        now = now_ms()
        if agent and not reason:
            bus.record(
                db,
                "agent.started",
                stage,
                task=task,
                agent=agent,
                provider=provider,
                model=model,
                mode=mode,
            )
        db.execute(
            """INSERT INTO model_calls(id,mode,task_id,project_id,agent_id,provider_id,model_id,
              stage,status,started,ended,currency,pricing,cost_source,error_code,output_chars)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)""",
            (
                call_id,
                mode,
                task,
                project,
                agent,
                provider,
                model,
                stage,
                "blocked" if reason else "thinking",
                now,
                now if reason else None,
                price["currency"],
                json.dumps(price),
                "unknown",
                reason,
            ),
        )
    return reason, price


def delta(cid, chars):
    with bus.connection(True) as db:
        db.execute(
            "UPDATE model_calls SET status='streaming', first_delta=?,output_chars=? WHERE id=?",
            (now_ms(), chars, cid),
        )


def finish(cid, price, status, code, pt, ct, cached, chars, source, billed):
    currency = price["currency"]
    charge = None
    kind = "unknown"
    if billed is not None:
        charge, currency = billed
        kind = "actual"
    elif source and price["source"] != "unknown":
        charge = (pt * price["input"] + ct * price["output"]) / 1_000_000
        kind = "estimated"
    with bus.connection(True) as db:
        db.execute(
            """UPDATE model_calls SET status=?,error_code=?,ended=?,prompt=?,completion=?,
                  cached=?,output_chars=?,usage_source=?,currency=?,cost=?,cost_source=? WHERE id=?""",
            (
                status,
                code,
                now_ms(),
                pt,
                ct,
                cached,
                chars,
                source,
                currency,
                charge,
                kind,
                cid,
            ),
        )


async def checkpoint(mode, task):
    if mode == "task":
        from ..orchestration.control import get_control
    elif mode == "debate":
        from ..debate.control import get_control
    elif mode == "workflow":
        from ..workflows.service import checkpoint_workflow

        await checkpoint_workflow(task)
        return
    else:
        return
    ctrl = get_control(task)
    if ctrl and ctrl.paused:
        await ctrl.checkpoint()


async def gated_chunks(stream, mode, task):
    """Stop consuming the provider even when pause arrives during a slow first token."""
    gate = None
    if mode in {"task", "debate"}:
        if mode == "task":
            from ..orchestration.control import get_control
        else:
            from ..debate.control import get_control
        ctrl = get_control(task)
        gate = ctrl.pause_requested if ctrl else None
    elif mode == "workflow":
        from ..workflows.service import pause_requests

        gate = pause_requests.get(task)
    if not gate:
        async for chunk in stream:
            yield chunk
        return
    pause = asyncio.create_task(gate.wait())
    pending = None
    try:
        while True:
            pending = asyncio.create_task(anext(stream))
            while not pending.done():
                await asyncio.wait(
                    (pending, pause), return_when=asyncio.FIRST_COMPLETED
                )
                if pause.done():
                    await checkpoint(mode, task)
                    pause = asyncio.create_task(gate.wait())
            try:
                yield pending.result()
            except StopAsyncIteration:
                return
    finally:
        pause.cancel()
        if pending:
            pending.cancel()
        await asyncio.gather(
            pause, *([pending] if pending else []), return_exceptions=True
        )
        await stream.aclose()


async def observe(stream, target, turns, trace):
    # The adapters are also usable standalone outside the app lifespan.
    if bus.signal is None:
        async for chunk in stream:
            yield chunk
        return
    cid = new_id()
    mode, task, _, _ = trace
    await checkpoint(mode, task)
    pending = asyncio.create_task(
        asyncio.to_thread(start, cid, target.provider_id, target.model, trace)
    )
    try:
        reason, price = await asyncio.shield(pending)
    except asyncio.CancelledError:
        reason, price = await pending
        if not reason:
            await asyncio.to_thread(
                finish,
                cid,
                price,
                "cancelled",
                "cancelled",
                None,
                None,
                None,
                0,
                None,
                None,
            )
        raise
    if reason:
        raise ModelError(reason, REASONS[reason])
    chars = 0
    pt = ct = cached = billed = None
    status, code = "cancelled", "cancelled"
    try:
        async for chunk in gated_chunks(stream, mode, task):
            await checkpoint(mode, task)
            if chunk.type == "delta" and chunk.text:
                if not chars:
                    await asyncio.to_thread(delta, cid, len(chunk.text))
                chars += len(chunk.text)
            if chunk.type == "usage":
                pt, ct, cached = (
                    chunk.prompt_tokens,
                    chunk.completion_tokens,
                    chunk.cached_tokens,
                )
                if (
                    chunk.billed
                    and math.isfinite(chunk.billed[0])
                    and chunk.billed[0] >= 0
                ):
                    billed = chunk.billed
            if chunk.type == "done":
                status, code = "completed", None
            yield chunk
        status, code = "completed", None
    except ModelError as exc:
        status, code = "failed", exc.code
        raise
    except Exception as exc:
        if type(exc).__name__ not in ("TaskCancelled", "DebateCancelled"):
            status, code = "failed", "runtime_error"
        raise
    finally:
        source = "provider" if pt is not None else None
        if source is None and (chars or status == "completed"):
            pt = max(1, sum(len(t.content) for t in turns) // 2)
            ct = max(1, chars // 2) if chars else 0
            source = "estimated"
        await asyncio.shield(
            asyncio.to_thread(
                finish, cid, price, status, code, pt, ct, cached, chars, source, billed
            )
        )
        bus.wake()
