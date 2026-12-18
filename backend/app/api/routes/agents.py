"""智能体（Agent）接口：列出六席预置智能体、后台修改系统提示词。"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from ...agents.presets import AGENT_BY_KEY, BUILTIN_AGENTS
from ...orchestration.serialize import agent_dict
from ...storage.db import get_sessionmaker
from ...storage.models import Agent

router = APIRouter(prefix="/agents", tags=["agents"])

_ORDER = {p.key: i for i, p in enumerate(BUILTIN_AGENTS)}

# 系统提示词长度护栏：太短会失去角色约束，太长会挤爆上下文
PROMPT_MIN, PROMPT_MAX = 10, 8000


class AgentPromptPatch(BaseModel):
    system_prompt: str | None = Field(default=None, min_length=1, max_length=PROMPT_MAX * 2)
    reset: bool = False


@router.get("")
async def list_agents() -> dict:
    async with get_sessionmaker()() as session:
        rows = (await session.execute(select(Agent))).scalars().all()
    rows.sort(key=lambda a: (_ORDER.get(a.key, 99), a.created_at))
    return {"agents": [agent_dict(a) for a in rows]}


@router.patch("/{agent_id}")
async def patch_agent_prompt(agent_id: str, body: AgentPromptPatch) -> dict:
    """后台修改席位系统提示词（用户可按自己的想法加严 / 放宽）；reset=True 恢复预置。"""
    async with get_sessionmaker()() as session:
        agent = await session.get(Agent, agent_id)
        if agent is None:
            raise HTTPException(status_code=404, detail="智能体不存在")

        if body.reset:
            preset = AGENT_BY_KEY.get(agent.key)
            agent.system_prompt = preset.system_prompt if preset else agent.system_prompt
        elif body.system_prompt is not None:
            text = body.system_prompt.strip()
            if len(text) < PROMPT_MIN:
                raise HTTPException(status_code=400, detail=f"提示词至少 {PROMPT_MIN} 个字符")
            if len(text) > PROMPT_MAX:
                raise HTTPException(status_code=400, detail=f"提示词最多 {PROMPT_MAX} 个字符")
            agent.system_prompt = text
        else:
            raise HTTPException(status_code=400, detail="需要 system_prompt 或 reset=true")

        await session.commit()
        await session.refresh(agent)
        return {"agent": agent_dict(agent)}
