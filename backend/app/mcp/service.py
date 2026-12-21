"""MCP 服务器管理：配置校验、凭据库环境变量、连接探测与工具调用。

安全边界：
- 只连接用户主动添加的服务器（stdio 子进程 / Streamable HTTP 端点）；
- 环境变量值只写系统凭据库（`mcp:{server_id}:{KEY}`），数据库只保存变量名；
- 探测结果（工具 / 资源目录）写入缓存，call 前要求服务器已启用且工具在缓存中；
- 所有工具调用由 Tool Gateway 以高风险审批 + 审计执行，结果标记 untrusted。
"""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.config import get_settings
from ..security.commands import allowed_environment
from ..security.credentials import CredentialError, delete_secret, get_secret, set_secret
from ..storage.db import get_sessionmaker
from ..storage.models import McpServer, now_ms, new_id
from .client import McpError, McpSession, open_http_session, open_stdio_session

logger = logging.getLogger("aura.mcp.service")

ENV_REF_PREFIX = "mcp:"

MAX_NAME = 60
MAX_COMMAND = 500
MAX_ARGS = 50
MAX_ARG_LEN = 2000
MAX_ENV = 50
MAX_URL = 500
MAX_CONTENT_CHARS = 20_000
PROBE_TIMEOUT = 15.0

_ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,63}$")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")


class McpConfigError(ValueError):
    """用户配置不合法（路由转 400）。"""


# --------------------------------------------------------------------------- 校验


def validate_name(name: str) -> str:
    cleaned = str(name or "").strip()
    if not cleaned:
        raise McpConfigError("服务器名称不能为空")
    if len(cleaned) > MAX_NAME:
        raise McpConfigError(f"服务器名称不能超过 {MAX_NAME} 个字符")
    if _CONTROL_RE.search(cleaned):
        raise McpConfigError("服务器名称不能包含控制字符")
    return cleaned


def validate_connection(
    transport: str,
    command: str,
    args: list[str] | None,
    url: str,
) -> tuple[str, str, list[str], str]:
    """按传输方式校验并归一连接配置；返回 (transport, command, args, url)。"""
    kind = str(transport or "").strip().lower()
    if kind == "stdio":
        cmd = str(command or "").strip()
        if not cmd:
            raise McpConfigError("stdio 传输需要填写启动命令（例如 python 或完整可执行文件路径）")
        if len(cmd) > MAX_COMMAND:
            raise McpConfigError(f"启动命令不能超过 {MAX_COMMAND} 个字符")
        if _CONTROL_RE.search(cmd):
            raise McpConfigError("启动命令不能包含换行或控制字符")
        raw_args = list(args or [])
        if len(raw_args) > MAX_ARGS:
            raise McpConfigError(f"启动参数不能超过 {MAX_ARGS} 个")
        clean_args: list[str] = []
        for item in raw_args:
            text = str(item)
            if "\x00" in text or "\n" in text or "\r" in text:
                raise McpConfigError("启动参数不能包含 NUL 或换行")
            if len(text) > MAX_ARG_LEN:
                raise McpConfigError(f"单个启动参数不能超过 {MAX_ARG_LEN} 个字符")
            clean_args.append(text)
        return kind, cmd, clean_args, ""
    if kind == "http":
        endpoint = str(url or "").strip()
        if not endpoint:
            raise McpConfigError("HTTP 传输需要填写端点地址（例如 http://127.0.0.1:3001/mcp）")
        if len(endpoint) > MAX_URL:
            raise McpConfigError(f"端点地址不能超过 {MAX_URL} 个字符")
        if any(ch.isspace() for ch in endpoint) or _CONTROL_RE.search(endpoint):
            raise McpConfigError("端点地址不能包含空白或控制字符")
        parts = urlsplit(endpoint)
        if parts.scheme not in {"http", "https"}:
            raise McpConfigError("MCP 端点只支持 http:// 或 https://")
        if parts.username or parts.password:
            raise McpConfigError("端点地址不允许内嵌用户名或密码（凭据请改用环境变量）")
        if not parts.hostname:
            raise McpConfigError("端点地址缺少主机名")
        return kind, "", [], endpoint
    raise McpConfigError("传输方式只支持 stdio 或 http")


def normalize_env(env: dict[str, str] | None) -> dict[str, str]:
    if env is None:
        return {}
    if not isinstance(env, dict):
        raise McpConfigError("环境变量必须是「变量名 → 值」的对象")
    if len(env) > MAX_ENV:
        raise McpConfigError(f"环境变量不能超过 {MAX_ENV} 个")
    out: dict[str, str] = {}
    for raw_key, raw_val in env.items():
        key = str(raw_key).strip()
        if not _ENV_KEY_RE.match(key):
            raise McpConfigError(f"环境变量名不合法：{key!r}（仅允许字母、数字、下划线，且不能以数字开头）")
        value = str(raw_val)
        if "\x00" in value:
            raise McpConfigError(f"环境变量 {key} 的值包含非法字符")
        if len(value) > 4000:
            raise McpConfigError(f"环境变量 {key} 的值不能超过 4000 个字符")
        out[key] = value
    return out


# --------------------------------------------------------------------------- 凭据库环境变量


def env_ref(server_id: str, key: str) -> str:
    return f"{ENV_REF_PREFIX}{server_id}:{key}"


def apply_env_secrets(server_id: str, env: dict[str, str], old_keys: list[str] | None = None) -> None:
    """写入环境变量值到系统凭据库；旧变量名中已移除的条目一并清理。"""
    try:
        for key in list(old_keys or []):
            if key not in env:
                delete_secret(env_ref(server_id, key))
        for key, value in env.items():
            set_secret(env_ref(server_id, key), value)
    except CredentialError as exc:
        raise McpError("credential_unavailable", str(exc)) from exc


def drop_env_secrets(server_id: str, keys: list[str] | None) -> None:
    try:
        for key in list(keys or []):
            delete_secret(env_ref(server_id, key))
    except CredentialError as exc:
        raise McpError("credential_unavailable", str(exc)) from exc


def _load_process_env(row: McpServer) -> dict[str, str]:
    env = allowed_environment(dict(os.environ))
    try:
        for key in list(row.env_keys or []):
            value = get_secret(env_ref(row.id, key))
            if value is not None:
                env[key] = value
    except CredentialError as exc:
        raise McpError("credential_unavailable", str(exc)) from exc
    return env


# --------------------------------------------------------------------------- 序列化与查询


def server_dict(row: McpServer) -> dict[str, Any]:
    args = [str(a) for a in (row.args or [])]
    tools = [t for t in (row.tools or []) if isinstance(t, dict)]
    resources = [r for r in (row.resources or []) if isinstance(r, dict)]
    summary = " ".join([row.command, *args]).strip() if row.transport == "stdio" else str(row.url or "")
    return {
        "id": row.id,
        "name": row.name,
        "transport": row.transport,
        "command": row.command,
        "args": args,
        "env_keys": [str(k) for k in (row.env_keys or [])],
        "url": row.url,
        "enabled": bool(row.enabled),
        "tools": tools,
        "resources": resources,
        "tool_count": len(tools),
        "last_status": row.last_status,
        "last_error": row.last_error,
        "last_checked_at": row.last_checked_at,
        "summary": summary,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


async def resolve_server(session: AsyncSession, ref: str) -> McpServer | None:
    text = str(ref or "").strip()
    if not text:
        return None
    row = await session.get(McpServer, text)
    if row is not None:
        return row
    stmt = select(McpServer).where(McpServer.name == text).order_by(McpServer.created_at.asc()).limit(1)
    return (await session.execute(stmt)).scalars().first()


async def name_taken(session: AsyncSession, name: str, *, exclude_id: str | None = None) -> bool:
    stmt = select(McpServer).where(McpServer.name == name)
    rows = (await session.execute(stmt)).scalars().all()
    return any(r.id != exclude_id for r in rows)


# --------------------------------------------------------------------------- 会话与探测


def _workspace_cwd() -> str:
    settings = get_settings()
    settings.ensure_dirs()
    root = settings.workspace_root
    root.mkdir(parents=True, exist_ok=True)
    return str(root)


async def _open_session(row: McpServer) -> McpSession:
    if row.transport == "stdio":
        argv = [str(row.command), *[str(a) for a in (row.args or [])]]
        env = _load_process_env(row)
        return await open_stdio_session(argv, env=env, cwd=_workspace_cwd(), timeout=PROBE_TIMEOUT)
    if row.transport == "http":
        return await open_http_session(str(row.url or ""), timeout=PROBE_TIMEOUT)
    raise McpError("bad_transport", f"不支持的传输方式：{row.transport}")


async def test_server(server_id: str) -> dict[str, Any]:
    """连接服务器、抓取工具 / 资源目录并写回缓存。失败也返回结构化结果而不是抛错。"""
    async with get_sessionmaker()() as session:
        row = await session.get(McpServer, server_id)
        if row is None:
            raise LookupError("MCP 服务器不存在")
        session.expunge(row)

    ok = True
    error = ""
    tools: list[dict[str, Any]] = []
    resources: list[dict[str, Any]] = []
    protocol_version = ""
    try:
        session_obj = await _open_session(row)
        try:
            tools = await session_obj.list_tools()
            resources = await session_obj.list_resources()
            protocol_version = session_obj.protocol_version
        finally:
            await session_obj.close()
    except McpError as exc:
        ok = False
        error = exc.message
    except Exception as exc:  # noqa: BLE001 - 第三方进程异常类型不可控
        logger.warning("mcp probe failed server=%s err=%s", row.name, type(exc).__name__)
        ok = False
        error = f"连接 MCP 服务器失败：{type(exc).__name__}"

    async with get_sessionmaker()() as session:
        row = await session.get(McpServer, server_id)
        if row is None:
            raise LookupError("MCP 服务器不存在")
        now = now_ms()
        row.last_checked_at = now
        row.last_status = "ok" if ok else "error"
        row.last_error = "" if ok else error[:1000]
        if ok:
            row.tools = tools
            row.resources = resources
        row.updated_at = now
        await session.commit()
        data = server_dict(row)
    return {"ok": ok, "error": error, "protocol_version": protocol_version, "server": data}


async def precheck_call(server_ref: str, tool_name: str) -> McpServer:
    """调用前预检（网关在创建审批单之前调用）：服务器存在、已启用、工具在已探测目录中。"""
    async with get_sessionmaker()() as session:
        row = await resolve_server(session, server_ref)
        if row is None:
            raise McpError("mcp_server_not_found", f"未找到 MCP 服务器：{server_ref}")
        if not row.enabled:
            raise McpError("mcp_disabled", f"MCP 服务器「{row.name}」已停用，请在 MCP 管理中启用")
        names = [str(t.get("name")) for t in (row.tools or []) if isinstance(t, dict) and t.get("name")]
        if not names:
            raise McpError(
                "mcp_not_ready",
                f"MCP 服务器「{row.name}」尚未探测到工具，请先在 MCP 管理点击「测试连接」",
            )
        target = str(tool_name or "").strip()
        if target not in names:
            preview = "、".join(names[:8])
            raise McpError("mcp_unknown_tool", f"MCP 服务器「{row.name}」没有工具「{target}」（可用：{preview}）")
        session.expunge(row)
        return row


def _normalize_call_arguments(arguments: Any) -> dict[str, Any]:
    if arguments is None:
        return {}
    if not isinstance(arguments, dict):
        raise McpError("bad_args", "arguments 必须是 JSON 对象")
    try:
        encoded = json.dumps(arguments, ensure_ascii=False)
    except (TypeError, ValueError) as exc:
        raise McpError("bad_args", "arguments 不能序列化为 JSON") from exc
    if len(encoded) > 20_000:
        raise McpError("bad_args", "arguments 过大（超过 20000 字符）")
    return arguments


async def call_tool_for_server(row: McpServer, tool_name: str, arguments: Any) -> dict[str, Any]:
    args = _normalize_call_arguments(arguments)
    target = str(tool_name or "").strip()
    if not target:
        raise McpError("bad_args", "工具名不能为空")
    try:
        session_obj = await _open_session(row)
        try:
            result = await session_obj.call_tool(target, args)
        finally:
            await session_obj.close()
    except McpError:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("mcp call failed server=%s tool=%s err=%s", row.name, target, type(exc).__name__)
        raise McpError("mcp_error", f"调用 MCP 工具失败：{type(exc).__name__}") from exc

    content = str(result.get("content") or "")
    truncated = len(content) > MAX_CONTENT_CHARS
    if truncated:
        content = content[:MAX_CONTENT_CHARS] + "\n…（输出过长已截断）"
    is_error = bool(result.get("is_error"))
    if is_error:
        raise McpError("tool_error", f"MCP 工具返回错误：{content or '（无详情）'}")
    return {
        "server": row.name,
        "server_id": row.id,
        "tool": target,
        "content": content,
        "truncated": truncated,
        "untrusted": True,
    }


async def execute_mcp_call(server_ref: str, tool_name: str, arguments: Any) -> dict[str, Any]:
    row = await precheck_call(server_ref, tool_name)
    return await call_tool_for_server(row, tool_name, arguments)


def new_server_id() -> str:
    return new_id()
