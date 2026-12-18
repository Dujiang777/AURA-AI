"""四层记忆服务：会话上下文 / 任务状态之外的项目记忆与用户长期偏好。

写入策略（与 ARCHITECTURE §7 一致）：
- 项目记忆（scope=project）：显式保存——用户手动保存，或 Agent 提议后由用户确认（source=agent 的条目必须经 confirm）。
- 用户长期偏好（scope=user）：只能由用户主动保存（source=user），接口不提供任何自动写入路径。
- 会话 / 任务层由消息表与 LangGraph 检查点自动维护，不进入本模块。
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..storage.models import Memory, new_id

VALID_SCOPES = {"conversation", "task", "project", "user"}
VALID_KINDS = {"fact", "preference", "decision", "context"}
MAX_CONTENT_CHARS = 4000


class MemoryError(ValueError):
    """记忆写入校验错误。"""


def memory_dict(m: Memory) -> dict[str, Any]:
    return {
        "id": m.id,
        "scope": m.scope,
        "scope_id": m.scope_id,
        "kind": m.kind,
        "content": m.content,
        "source": m.source,
        "pinned": bool(m.pinned),
        "created_at": m.created_at,
        "updated_at": m.updated_at,
    }


def _validate(scope: str, kind: str, content: str) -> None:
    if scope not in VALID_SCOPES:
        raise MemoryError(f"scope 必须是 {sorted(VALID_SCOPES)} 之一")
    if kind not in VALID_KINDS:
        raise MemoryError(f"kind 必须是 {sorted(VALID_KINDS)} 之一")
    content = (content or "").strip()
    if not content:
        raise MemoryError("记忆内容不能为空")
    if len(content) > MAX_CONTENT_CHARS:
        raise MemoryError(f"记忆内容超过 {MAX_CONTENT_CHARS} 字符")


async def save_memory(
    session: AsyncSession,
    *,
    scope: str,
    content: str,
    kind: str = "fact",
    scope_id: str = "",
    source: str = "user",
    pinned: bool = False,
) -> Memory:
    """保存一条记忆。默认 source=user（用户主动保存）。"""
    _validate(scope, kind, content)
    if source not in {"user", "agent"}:
        raise MemoryError("source 只能是 user 或 agent")
    # 用户长期偏好只能由用户主动保存
    if scope == "user" and source != "user":
        raise MemoryError("用户长期偏好只能由用户主动保存")
    m = Memory(
        id=new_id(),
        scope=scope,
        scope_id=scope_id or "",
        kind=kind,
        content=content.strip(),
        source=source,
        pinned=bool(pinned),
    )
    session.add(m)
    await session.flush()
    return m


async def list_memories(
    session: AsyncSession,
    *,
    scope: str | None = None,
    scope_id: str | None = None,
    kind: str | None = None,
    include_agent_proposals: bool = True,
    limit: int = 100,
) -> list[Memory]:
    stmt = select(Memory).order_by(Memory.pinned.desc(), Memory.created_at.desc()).limit(max(1, min(limit, 500)))
    if scope:
        stmt = stmt.where(Memory.scope == scope)
    if scope_id is not None:
        stmt = stmt.where(Memory.scope_id == scope_id)
    if kind:
        stmt = stmt.where(Memory.kind == kind)
    rows = list((await session.execute(stmt)).scalars().all())
    if not include_agent_proposals:
        rows = [r for r in rows if r.source == "user"]
    return rows


async def confirm_memory(session: AsyncSession, memory_id: str) -> Memory | None:
    """用户确认 Agent 提议的记忆（source=agent → user）。已确认的幂等返回。"""
    res = await session.execute(select(Memory).where(Memory.id == memory_id))
    m = res.scalar_one_or_none()
    if m is None:
        return None
    if m.source == "agent":
        m.source = "user"
        await session.flush()
    return m


async def update_memory(
    session: AsyncSession,
    memory_id: str,
    *,
    content: str | None = None,
    kind: str | None = None,
    pinned: bool | None = None,
) -> Memory | None:
    res = await session.execute(select(Memory).where(Memory.id == memory_id))
    m = res.scalar_one_or_none()
    if m is None:
        return None
    if content is not None:
        _validate(m.scope, m.kind if kind is None else kind, content)
        m.content = content.strip()
    if kind is not None:
        if kind not in VALID_KINDS:
            raise MemoryError(f"kind 必须是 {sorted(VALID_KINDS)} 之一")
        m.kind = kind
    if pinned is not None:
        m.pinned = bool(pinned)
    await session.flush()
    return m


async def delete_memory(session: AsyncSession, memory_id: str) -> bool:
    res = await session.execute(select(Memory).where(Memory.id == memory_id))
    m = res.scalar_one_or_none()
    if m is None:
        return False
    await session.delete(m)
    await session.flush()
    return True
