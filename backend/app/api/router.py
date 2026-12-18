from __future__ import annotations

from fastapi import APIRouter

from .routes import agents, conversations, debates, providers, system, tasks, tools

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(system.router)
api_router.include_router(providers.router)
api_router.include_router(conversations.router)
api_router.include_router(tasks.router)
api_router.include_router(agents.router)
api_router.include_router(debates.router)
api_router.include_router(tools.router)
