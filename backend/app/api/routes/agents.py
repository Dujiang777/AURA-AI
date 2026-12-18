"""智能体（Agent）接口：列出六席预置智能体（阶段三起可用）。"""

from __future__ import annotations

from fastapi import APIRouter
from sqlalchemy import select

from ...agents.presets import BUILTIN_AGENTS
from ...orchestration.serialize import agent_dict
from ...storage.db import get_sessionmaker
from ...storage.models import Agent

router = APIRouter(prefix="/agents", tags=["agents"])

_ORDER = {p.key: i for i, p in enumerate(BUILTIN_AGENTS)}


@router.get("")
async def list_agents() -> dict:
    async with get_sessionmaker()() as session:
        rows = (await session.execute(select(Agent))).scalars().all()
    rows.sort(key=lambda a: (_ORDER.get(a.key, 99), a.created_at))
    return {"agents": [agent_dict(a) for a in rows]}
