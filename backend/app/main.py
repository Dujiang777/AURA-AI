"""AURA AI 本地后端入口。

独立运行：  uvicorn app.main:app --host 127.0.0.1 --port 8765
作为 sidecar：由 Tauri 壳注入 AURA_AUTH_TOKEN 与 AURA_PORT 后拉起。
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from .agents.seed import seed_builtin_agents
from .agents import studio
from .api.router import api_router
from .core.config import get_settings
from .core.security import ensure_auth_token, extract_token, token_matches
from .debate.engine import recover_interrupted_debates, shutdown_debates
from .orchestration.runner import recover_interrupted_tasks, shutdown_runners
from .tower import bus
from .skills.registry import recover as recover_skills
from .workflows.service import shutdown_workflow_runs
from .storage.db import dispose_engine, get_sessionmaker, init_database, migrate

logger = logging.getLogger("aura")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    settings.ensure_dirs()
    ensure_auth_token(settings)
    migrate(settings)
    await init_database(settings)
    async with get_sessionmaker()() as session:
        created = await seed_builtin_agents(session)
    await bus.start()
    recover_skills()
    studio.recover()
    interrupted = await recover_interrupted_tasks()
    interrupted_debates = await recover_interrupted_debates()
    logger.info(
        "AURA backend ready on %s:%s (db=%s, seeded_agents=%s, interrupted_tasks=%s, interrupted_debates=%s)",
        settings.host,
        settings.port,
        settings.db_path,
        created,
        interrupted,
        interrupted_debates,
    )
    try:
        yield
    finally:
        await shutdown_runners()
        await studio.stop()
        await shutdown_debates()
        await shutdown_workflow_runs()
        await bus.stop()
        await dispose_engine()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version=settings.version,
        docs_url=None,       # 本地服务不暴露交互式文档
        redoc_url=None,
        openapi_url="/api/v1/openapi.json",  # 仍受令牌保护
        lifespan=lifespan,
    )

    @app.middleware("http")
    async def require_local_token(request: Request, call_next):
        """除 /healthz 外的 /api/* 一律要求 Bearer 令牌；写请求仅接受 JSON。"""
        if request.url.path.startswith("/api/"):
            current = get_settings()
            token = ensure_auth_token(current)
            if not token_matches(extract_token(request.headers), token):
                return JSONResponse(
                    status_code=401,
                    content={"error": {"code": "unauthorized", "message": "缺少或无效的访问令牌"}},
                )
            if request.method in {"POST", "PUT", "PATCH"}:
                ctype = request.headers.get("content-type", "")
                if ctype and not ctype.lower().startswith("application/json"):
                    return JSONResponse(
                        status_code=415,
                        content={"error": {"code": "unsupported_media_type", "message": "仅接受 application/json"}},
                    )
        return await call_next(request)

    @app.get("/healthz")
    async def healthz() -> dict:
        return {"status": "ok"}

    @app.exception_handler(StarletteHTTPException)
    async def _http_exception(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": {"code": f"http_{exc.status_code}", "message": str(exc.detail)}},
        )

    @app.exception_handler(Exception)
    async def _unhandled_exception(_request: Request, exc: Exception) -> JSONResponse:
        """未预期异常也返回统一 JSON 错误格式；只记录异常类型，不把堆栈或请求内容回传。"""
        logger.exception("unhandled %s", type(exc).__name__)
        return JSONResponse(
            status_code=500,
            content={"error": {"code": "internal_error", "message": "本地服务内部错误，请查看后端日志"}},
        )

    app.include_router(api_router)

    # 注意顺序：最后添加的中间件位于最外层 —— CORS 先处理预检，再进入令牌校验
    app.add_middleware(
        CORSMiddleware,
        allow_origins=get_settings().cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-AURA-Token", "X-AURA-Client", "X-Aura-Session"],
        max_age=600,
    )
    return app


app = create_app()
