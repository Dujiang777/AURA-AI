from __future__ import annotations

from fastapi import APIRouter
from .routes import accounts, prompts, reading, search, tower, skills, task_panel
from .routes import studio

from .routes import agents, conversations, data, debates, extract, mcp, memories, providers, projects, system, tasks, tools, workflows, workspace

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(accounts.router)
api_router.include_router(studio.router)
api_router.include_router(prompts.router)
api_router.include_router(reading.router)
api_router.include_router(search.router)
api_router.include_router(tower.router)
api_router.include_router(skills.router)
api_router.include_router(system.router)
api_router.include_router(providers.router)
api_router.include_router(conversations.router)
api_router.include_router(tasks.router)
api_router.include_router(task_panel.router)
api_router.include_router(agents.router)
api_router.include_router(debates.router)
api_router.include_router(tools.router)
api_router.include_router(mcp.router)
api_router.include_router(projects.router)
api_router.include_router(memories.router)
api_router.include_router(data.router)
api_router.include_router(workspace.router)
api_router.include_router(workflows.router)
api_router.include_router(extract.router)
