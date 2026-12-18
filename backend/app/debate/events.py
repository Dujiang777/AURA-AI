"""讨论会话事件流：每个事件带会话内单调递增的 seq，写入 debate_events 表并通过 SSE 续传。"""

from __future__ import annotations

import asyncio
from typing import Any

from sqlalchemy import func, select

from ..storage.db import get_sessionmaker
from ..storage.models import DebateEvent, new_id, now_ms

# 事件流在这些状态后结束
DEBATE_SSE_END_STATUSES: frozenset[str] = frozenset({"completed", "failed", "cancelled"})

# 每个事件循环一把互斥锁：串行化「取 max(seq) + 插入」以及引擎侧需要序号的消息写入
_loop_locks: dict[int, asyncio.Lock] = {}


def exclusive() -> asyncio.Lock:
    """返回当前事件循环对应的互斥锁（避免并发写导致 seq 冲突 / 数据库锁竞争）。"""
    loop = asyncio.get_running_loop()
    lock = _loop_locks.get(id(loop))
    if lock is None:
        lock = asyncio.Lock()
        _loop_locks[id(loop)] = lock
    return lock


async def emit_debate_event(session_id: str, type_: str, payload: dict[str, Any] | None = None) -> dict[str, Any]:
    """写入一条讨论事件并返回可序列化形式；seq 在会话内从 1 开始严格递增。"""
    body = payload or {}
    async with exclusive():
        async with get_sessionmaker()() as session:
            current = (
                await session.execute(
                    select(func.coalesce(func.max(DebateEvent.seq), 0)).where(
                        DebateEvent.session_id == session_id
                    )
                )
            ).scalar_one()
            seq = int(current) + 1
            created = now_ms()
            row = DebateEvent(
                id=new_id(), session_id=session_id, seq=seq, type=type_, payload=body, created_at=created
            )
            session.add(row)
            await session.commit()
    return {"seq": seq, "type": type_, "session_id": session_id, "payload": body, "created_at": created}


def debate_event_dict(row: DebateEvent) -> dict[str, Any]:
    return {
        "seq": row.seq,
        "type": row.type,
        "session_id": row.session_id,
        "payload": row.payload or {},
        "created_at": row.created_at,
    }
