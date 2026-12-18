"""记忆 API：项目记忆与用户长期偏好的显式保存 / 查询 / 确认 / 删除。

写入策略（后端强制）：
- 用户长期偏好（scope=user）只能由用户主动保存（source=user）。
- Agent 提议（source=agent）只能落在 project / conversation / task 作用域，且必须经用户 confirm 才转正。
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ...memory.service import (
    MemoryError,
    confirm_memory,
    delete_memory,
    list_memories,
    memory_dict,
    save_memory,
    update_memory,
)
from ...storage.db import get_sessionmaker

router = APIRouter(prefix="/memories", tags=["memories"])


class MemoryCreate(BaseModel):
    model_config = {"extra": "ignore"}

    scope: Literal["conversation", "task", "project", "user"]
    content: str = Field(min_length=1, max_length=4000)
    kind: Literal["fact", "preference", "decision", "context"] = "fact"
    scope_id: str = Field(default="", max_length=64)
    source: Literal["user", "agent"] = "user"
    pinned: bool = False


class MemoryPatch(BaseModel):
    model_config = {"extra": "ignore"}

    content: str | None = Field(default=None, min_length=1, max_length=4000)
    kind: Literal["fact", "preference", "decision", "context"] | None = None
    pinned: bool | None = None


@router.get("")
async def list_all(
    scope: str | None = Query(default=None),
    scope_id: str | None = Query(default=None),
    kind: str | None = Query(default=None),
    include_agent_proposals: bool = Query(default=True),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict:
    async with get_sessionmaker()() as session:
        rows = await list_memories(
            session,
            scope=scope,
            scope_id=scope_id,
            kind=kind,
            include_agent_proposals=include_agent_proposals,
            limit=limit,
        )
    return {"memories": [memory_dict(m) for m in rows]}


@router.post("", status_code=201)
async def create_memory(payload: MemoryCreate) -> dict:
    async with get_sessionmaker()() as session:
        try:
            m = await save_memory(
                session,
                scope=payload.scope,
                scope_id=payload.scope_id,
                kind=payload.kind,
                content=payload.content,
                source=payload.source,
                pinned=payload.pinned,
            )
        except MemoryError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        await session.commit()
        await session.refresh(m)
    return {"memory": memory_dict(m)}


@router.post("/{memory_id}/confirm")
async def confirm(memory_id: str) -> dict:
    async with get_sessionmaker()() as session:
        m = await confirm_memory(session, memory_id)
        if m is None:
            raise HTTPException(status_code=404, detail="记忆不存在")
        await session.commit()
        await session.refresh(m)
    return {"memory": memory_dict(m)}


@router.patch("/{memory_id}")
async def patch_memory(memory_id: str, payload: MemoryPatch) -> dict:
    async with get_sessionmaker()() as session:
        try:
            m = await update_memory(
                session,
                memory_id,
                content=payload.content,
                kind=payload.kind,
                pinned=payload.pinned,
            )
        except MemoryError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if m is None:
            raise HTTPException(status_code=404, detail="记忆不存在")
        await session.commit()
        await session.refresh(m)
    return {"memory": memory_dict(m)}


@router.delete("/{memory_id}")
async def remove_memory(memory_id: str) -> dict:
    async with get_sessionmaker()() as session:
        ok = await delete_memory(session, memory_id)
        await session.commit()
    if not ok:
        raise HTTPException(status_code=404, detail="记忆不存在")
    return {"deleted": True, "id": memory_id}
