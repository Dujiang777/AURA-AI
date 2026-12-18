"""任务事件流：每个事件带任务内单调递增的 seq，写入 task_events 表并可通过 SSE 续传。"""

from __future__ import annotations

from typing import Any

from sqlalchemy import func, select

from ..storage.db import get_sessionmaker
from ..storage.models import TaskEvent, new_id, now_ms

# 事件流在这些状态后结束（之后要等用户操作或重新讨论才会产生新事件）
SSE_END_STATUSES: frozenset[str] = frozenset(
    {"awaiting_approval", "awaiting_tool_approval", "completed", "rejected", "cancelled", "failed"}
)


async def emit_event(task_id: str, type_: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    """写入一条任务事件并返回其可序列化形式。seq 在任务内从 1 开始严格递增。"""
    body = payload or {}
    async with get_sessionmaker()() as session:
        current = (
            await session.execute(
                select(func.coalesce(func.max(TaskEvent.seq), 0)).where(TaskEvent.task_id == task_id)
            )
        ).scalar_one()
        seq = int(current) + 1
        created = now_ms()
        row = TaskEvent(id=new_id(), task_id=task_id, seq=seq, type=type_, payload=body, created_at=created)
        session.add(row)
        await session.commit()
    return {"seq": seq, "type": type_, "task_id": task_id, "payload": body, "created_at": created}


def event_dict(row: TaskEvent) -> dict[str, Any]:
    return {
        "seq": row.seq,
        "type": row.type,
        "task_id": row.task_id,
        "payload": row.payload or {},
        "created_at": row.created_at,
    }
