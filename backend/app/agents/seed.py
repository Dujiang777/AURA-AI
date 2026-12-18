"""把六席预置智能体幂等写入 agents 表（首次启动写入，之后保持内容同步）。"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..storage.models import Agent, new_id
from .presets import BUILTIN_AGENTS


async def seed_builtin_agents(session: AsyncSession) -> int:
    """幂等写入 / 更新内置 Agent。返回本次新增的数量。

    - 不存在则插入（builtin=True, enabled=True）
    - 已存在则同步名称 / 职责 / 系统提示词 / 工具白名单（保留用户设置的模型绑定与启用状态）
    """
    created = 0
    existing = {a.key: a for a in (await session.execute(select(Agent))).scalars().all()}
    for preset in BUILTIN_AGENTS:
        agent = existing.get(preset.key)
        if agent is None:
            session.add(
                Agent(
                    id=new_id(),
                    key=preset.key,
                    name=preset.name,
                    role=preset.role,
                    description=preset.description,
                    system_prompt=preset.system_prompt,
                    tool_allowlist=list(preset.tool_allowlist),
                    budget={},
                    enabled=True,
                    builtin=True,
                )
            )
            created += 1
            continue
        if agent.builtin:
            agent.name = preset.name
            agent.role = preset.role
            agent.description = preset.description
            agent.system_prompt = preset.system_prompt
            agent.tool_allowlist = list(preset.tool_allowlist)
    await session.commit()
    return created
