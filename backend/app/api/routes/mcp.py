"""MCP 管理 API：服务器 CRUD、连接测试（工具 / 资源发现）与启停。"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select

from ...mcp.client import McpError
from ...mcp.service import (
    McpConfigError,
    apply_env_secrets,
    drop_env_secrets,
    name_taken,
    new_server_id,
    normalize_env,
    server_dict,
    test_server,
    validate_connection,
    validate_name,
)
from ...storage.db import get_sessionmaker
from ...storage.models import McpServer, now_ms

router = APIRouter(prefix="/mcp", tags=["mcp"])


class McpServerCreate(BaseModel):
    model_config = {"extra": "ignore"}

    name: str
    transport: Literal["stdio", "http"] = "stdio"
    command: str = ""
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)
    url: str = ""
    enabled: bool = True


class McpServerPatch(BaseModel):
    model_config = {"extra": "ignore"}

    name: str | None = None
    transport: Literal["stdio", "http"] | None = None
    command: str | None = None
    args: list[str] | None = None
    env: dict[str, str] | None = None
    url: str | None = None
    enabled: bool | None = None


@router.get("/servers")
async def list_servers() -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        rows = (await session.execute(select(McpServer).order_by(McpServer.created_at.asc()))).scalars().all()
        servers = [server_dict(r) for r in rows]
    return {
        "servers": servers,
        "total": len(servers),
        "enabled": sum(1 for s in servers if s["enabled"]),
        "total_tools": sum(len(s["tools"]) for s in servers),
    }


@router.post("/servers", status_code=201)
async def create_server(payload: McpServerCreate) -> dict[str, Any]:
    try:
        name = validate_name(payload.name)
        transport, command, args, url = validate_connection(
            payload.transport, payload.command, payload.args, payload.url
        )
        env = normalize_env(payload.env)
    except McpConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    server_id = new_server_id()
    now = now_ms()
    async with get_sessionmaker()() as session:
        if await name_taken(session, name):
            raise HTTPException(status_code=409, detail=f"已存在同名 MCP 服务器：{name}")
        row = McpServer(
            id=server_id,
            name=name,
            transport=transport,
            command=command,
            args=args,
            env_keys=list(env.keys()),
            url=url,
            enabled=bool(payload.enabled),
            tools=[],
            resources=[],
            last_status="",
            last_error="",
            last_checked_at=None,
            created_at=now,
            updated_at=now,
        )
        session.add(row)
        await session.commit()
        data = server_dict(row)

    try:
        apply_env_secrets(server_id, env)
    except McpError as exc:
        async with get_sessionmaker()() as session:
            row = await session.get(McpServer, server_id)
            if row is not None:
                await session.delete(row)
                await session.commit()
        raise HTTPException(status_code=503, detail=exc.message) from exc
    return {"server": data}


@router.patch("/servers/{server_id}")
async def patch_server(server_id: str, payload: McpServerPatch) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        row = await session.get(McpServer, server_id)
        if row is None:
            raise HTTPException(status_code=404, detail="MCP 服务器不存在")
        try:
            name = validate_name(payload.name) if payload.name is not None else row.name
            raw_transport = payload.transport if payload.transport is not None else row.transport
            raw_command = payload.command if payload.command is not None else row.command
            raw_args = payload.args if payload.args is not None else list(row.args or [])
            raw_url = payload.url if payload.url is not None else row.url
            transport, command, args, url = validate_connection(raw_transport, raw_command, raw_args, raw_url)
            new_env = normalize_env(payload.env) if payload.env is not None else None
        except McpConfigError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        if name != row.name and await name_taken(session, name, exclude_id=row.id):
            raise HTTPException(status_code=409, detail=f"已存在同名 MCP 服务器：{name}")

        old_keys = [str(k) for k in (row.env_keys or [])]
        if new_env is not None:
            try:
                apply_env_secrets(server_id, new_env, old_keys)
            except McpError as exc:
                await session.rollback()
                raise HTTPException(status_code=503, detail=exc.message) from exc
            row.env_keys = list(new_env.keys())

        connection_changed = (
            transport != row.transport
            or command != row.command
            or args != [str(a) for a in (row.args or [])]
            or url != row.url
        )
        row.name = name
        row.transport = transport
        row.command = command
        row.args = args
        row.url = url
        if payload.enabled is not None:
            row.enabled = bool(payload.enabled)
        if connection_changed:
            row.tools = []
            row.resources = []
            row.last_status = ""
            row.last_error = ""
            row.last_checked_at = None
        row.updated_at = now_ms()
        await session.commit()
        data = server_dict(row)
    return {"server": data}


@router.delete("/servers/{server_id}")
async def delete_server(server_id: str) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        row = await session.get(McpServer, server_id)
        if row is None:
            raise HTTPException(status_code=404, detail="MCP 服务器不存在")
        keys = [str(k) for k in (row.env_keys or [])]
        try:
            drop_env_secrets(server_id, keys)
        except McpError as exc:
            raise HTTPException(status_code=503, detail=exc.message) from exc
        await session.delete(row)
        await session.commit()
    return {"deleted": True}


@router.post("/servers/{server_id}/test")
async def test_server_route(server_id: str) -> dict[str, Any]:
    try:
        return await test_server(server_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
