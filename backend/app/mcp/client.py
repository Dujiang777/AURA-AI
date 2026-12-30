"""MCP（Model Context Protocol）最小客户端：stdio 与 Streamable HTTP 两种传输。

不依赖第三方 MCP SDK，直接实现协议核心：
- JSON-RPC 2.0 请求 / 通知 / 错误映射；
- 启动握手 `initialize`（协议版本协商）→ `notifications/initialized`；
- `tools/list` / `tools/call` / `resources/list`；
- stdio：asyncio 子进程按行 JSON（stdout），stderr 单独收集用于错误诊断；
- HTTP：POST JSON-RPC，兼容 JSON 与 SSE 响应，透传 `Mcp-Session-Id`。

所有请求都带超时；任何失败统一抛 `McpError(code, message)`，由上层转成 HTTP 错误或工具错误。
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import sys
from typing import Any

import httpx

logger = logging.getLogger("aura.mcp.client")

MCP_PROTOCOL_VERSION = "2025-03-26"
CLIENT_INFO = {"name": "aura-ai", "version": "0.8.13"}
DEFAULT_TIMEOUT = 20.0
_MAX_LINE_BYTES = 4 * 1024 * 1024
_MAX_TOOLS = 200
_MAX_RESOURCES = 200
_STDERR_KEEP = 4000


class McpError(Exception):
    """MCP 调用失败，带可归类的错误码与可读消息。"""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _rpc_error(exc: Any) -> McpError:
    if isinstance(exc, dict):
        code = exc.get("code", "")
        msg = str(exc.get("message") or "未知错误")
        return McpError("rpc_error", f"MCP 服务器返回错误：{msg}（code {code}）")
    return McpError("rpc_error", f"MCP 服务器返回错误：{exc}")


def _normalize_tools(raw: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not isinstance(raw, list):
        return out
    for item in raw[:_MAX_TOOLS]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        if not name:
            continue
        schema = item.get("inputSchema")
        if not isinstance(schema, dict):
            schema = {}
        out.append(
            {
                "name": name[:120],
                "description": str(item.get("description") or "")[:500],
                "input_schema": schema,
            }
        )
    return out


def _normalize_resources(raw: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if not isinstance(raw, list):
        return out
    for item in raw[:_MAX_RESOURCES]:
        if not isinstance(item, dict):
            continue
        uri = str(item.get("uri") or "").strip()
        if not uri:
            continue
        out.append(
            {
                "uri": uri[:500],
                "name": str(item.get("name") or "")[:200],
                "description": str(item.get("description") or "")[:500],
                "mime_type": str(item.get("mimeType") or "")[:120],
            }
        )
    return out


def _extract_call_text(result: Any) -> tuple[str, bool]:
    """从 tools/call 的 result 里提取文本与 isError 标记。"""
    if not isinstance(result, dict):
        return json.dumps(result, ensure_ascii=False)[:4000], False
    is_error = bool(result.get("isError"))
    parts: list[str] = []
    content = result.get("content")
    if isinstance(content, list):
        for item in content:
            if not isinstance(item, dict):
                continue
            kind = str(item.get("type") or "")
            if kind == "text":
                parts.append(str(item.get("text") or ""))
            elif kind == "resource":
                res = item.get("resource") if isinstance(item.get("resource"), dict) else {}
                parts.append(str(res.get("text") or res.get("uri") or "[resource]"))
            elif kind:
                parts.append(f"[{kind} 内容已省略]")
    if not parts and result.get("structuredContent") is not None:
        parts.append(json.dumps(result.get("structuredContent"), ensure_ascii=False))
    return "\n".join(p for p in parts if p).strip(), is_error


# --------------------------------------------------------------------------- stdio 传输


class _StdioTransport:
    def __init__(self, argv: list[str], env: dict[str, str], cwd: str | None, timeout: float) -> None:
        self.argv = argv
        self.env = env
        self.cwd = cwd
        self.timeout = timeout
        self._proc: asyncio.subprocess.Process | None = None
        self._stderr_buf = bytearray()
        self._stderr_task: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()
        self._next_id = 0

    async def start(self) -> None:
        kwargs: dict[str, Any] = {
            "stdin": asyncio.subprocess.PIPE,
            "stdout": asyncio.subprocess.PIPE,
            "stderr": asyncio.subprocess.PIPE,
            "cwd": self.cwd,
            "env": self.env,
            "limit": _MAX_LINE_BYTES,
        }
        if sys.platform == "win32":
            kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW：不弹出控制台窗口
        try:
            self._proc = await asyncio.create_subprocess_exec(*self.argv, **kwargs)
        except FileNotFoundError as exc:
            raise McpError("spawn_failed", f"找不到 MCP 服务器可执行文件：{self.argv[0]}") from exc
        except OSError as exc:
            raise McpError("spawn_failed", f"无法启动 MCP 服务器进程：{exc}") from exc
        self._stderr_task = asyncio.create_task(self._drain_stderr())

    async def _drain_stderr(self) -> None:
        proc = self._proc
        if proc is None or proc.stderr is None:
            return
        try:
            while True:
                chunk = await proc.stderr.read(1024)
                if not chunk:
                    break
                self._stderr_buf.extend(chunk)
                if len(self._stderr_buf) > _STDERR_KEEP:
                    del self._stderr_buf[: len(self._stderr_buf) - _STDERR_KEEP]
        except Exception:  # noqa: BLE001 - 诊断流，失败不影响主流程
            logger.debug("mcp stderr drain stopped", exc_info=True)

    def stderr_tail(self) -> str:
        return self._stderr_buf.decode("utf-8", errors="replace").strip()

    def _exited_detail(self) -> str:
        tail = self.stderr_tail()
        detail = "MCP 服务器进程已退出"
        if self._proc is not None and self._proc.returncode is not None:
            detail += f"（退出码 {self._proc.returncode}）"
        if tail:
            detail += f"：{tail[-400:]}"
        return detail

    async def _send(self, message: dict[str, Any]) -> None:
        proc = self._proc
        if proc is None or proc.stdin is None:
            raise McpError("not_connected", "MCP 服务器尚未启动")
        if proc.returncode is not None:
            raise McpError("connection_closed", self._exited_detail())
        data = (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")
        try:
            proc.stdin.write(data)
            await proc.stdin.drain()
        except (BrokenPipeError, ConnectionResetError, RuntimeError) as exc:
            raise McpError("connection_closed", self._exited_detail()) from exc

    async def _read_message(self, timeout: float) -> dict[str, Any]:
        proc = self._proc
        if proc is None or proc.stdout is None:
            raise McpError("not_connected", "MCP 服务器尚未启动")
        deadline = asyncio.get_running_loop().time() + timeout
        while True:
            remaining = max(0.05, deadline - asyncio.get_running_loop().time())
            try:
                line = await asyncio.wait_for(proc.stdout.readline(), timeout=remaining)
            except asyncio.TimeoutError as exc:
                raise McpError("timeout", f"等待 MCP 服务器响应超时（>{int(timeout)}s）") from exc
            if not line:
                raise McpError("connection_closed", self._exited_detail())
            text = line.decode("utf-8", errors="replace").strip()
            if not text:
                continue
            try:
                msg = json.loads(text)
            except json.JSONDecodeError:
                continue  # 服务器可能往 stdout 打印日志，跳过非 JSON 行
            if isinstance(msg, dict):
                return msg
            if asyncio.get_running_loop().time() >= deadline:
                raise McpError("timeout", f"等待 MCP 服务器响应超时（>{int(timeout)}s）")

    async def _handle_server_request(self, msg: dict[str, Any]) -> None:
        """服务器反向发来的请求（如 sampling / roots）：明确回不支持，避免对端挂等。"""
        if "method" in msg and "id" in msg:
            await self._send(
                {
                    "jsonrpc": "2.0",
                    "id": msg["id"],
                    "error": {"code": -32601, "message": "AURA AI MCP 客户端不支持服务端发起的方法"},
                }
            )

    async def request(self, method: str, params: dict[str, Any] | None = None, *, timeout: float | None = None) -> Any:
        async with self._lock:
            self._next_id += 1
            req_id = self._next_id
            payload: dict[str, Any] = {"jsonrpc": "2.0", "id": req_id, "method": method}
            if params is not None:
                payload["params"] = params
            await self._send(payload)
            wait = timeout or self.timeout
            while True:
                msg = await self._read_message(wait)
                if "method" in msg and "id" in msg:
                    await self._handle_server_request(msg)
                    continue
                if "method" in msg and "id" not in msg:
                    continue  # 通知
                if msg.get("id") != req_id:
                    continue
                if "error" in msg and msg["error"] is not None:
                    raise _rpc_error(msg["error"])
                return msg.get("result")

    async def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        async with self._lock:
            payload: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
            if params is not None:
                payload["params"] = params
            await self._send(payload)

    async def close(self) -> None:
        proc = self._proc
        self._proc = None
        if self._stderr_task is not None:
            self._stderr_task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._stderr_task
            self._stderr_task = None
        if proc is None:
            return
        with contextlib.suppress(Exception):
            if proc.stdin is not None:
                proc.stdin.close()
        if proc.returncode is None:
            with contextlib.suppress(asyncio.TimeoutError, Exception):
                await asyncio.wait_for(proc.wait(), timeout=1.0)
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError, Exception):
                proc.terminate()
            with contextlib.suppress(asyncio.TimeoutError, Exception):
                await asyncio.wait_for(proc.wait(), timeout=1.5)
        if proc.returncode is None:
            with contextlib.suppress(ProcessLookupError, Exception):
                proc.kill()
            with contextlib.suppress(asyncio.TimeoutError, Exception):
                await asyncio.wait_for(proc.wait(), timeout=1.0)


# --------------------------------------------------------------------------- HTTP 传输


class _HttpTransport:
    """MCP Streamable HTTP：POST JSON-RPC，响应可为 application/json 或 text/event-stream。"""

    def __init__(self, url: str, timeout: float) -> None:
        self.url = url
        self.timeout = timeout
        self._client: httpx.AsyncClient | None = None
        self._session_id = ""
        self._protocol_version = ""
        self._lock = asyncio.Lock()
        self._next_id = 0

    async def start(self) -> None:
        self._client = httpx.AsyncClient(
            timeout=httpx.Timeout(self.timeout),
            follow_redirects=False,
            trust_env=False,  # 不走系统代理，避免本地 MCP 端点被代理劫持
        )
        # 常见 MCP 端点：如果用户填的是根地址，POST 会直接发到该地址。

    def _headers(self) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        if self._protocol_version:
            headers["MCP-Protocol-Version"] = self._protocol_version
        return headers

    @staticmethod
    def _parse_sse(text: str, req_id: int) -> dict[str, Any] | None:
        blocks = text.replace("\r\n", "\n").split("\n\n")
        for block in blocks:
            data_lines = [ln[5:].lstrip() for ln in block.split("\n") if ln.startswith("data:")]
            if not data_lines:
                continue
            raw = "\n".join(data_lines).strip()
            if not raw or raw == "[DONE]":
                continue
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if isinstance(msg, dict) and msg.get("id") == req_id:
                return msg
        return None

    async def request(self, method: str, params: dict[str, Any] | None = None, *, timeout: float | None = None) -> Any:
        async with self._lock:
            if self._client is None:
                raise McpError("not_connected", "MCP HTTP 客户端尚未初始化")
            self._next_id += 1
            req_id = self._next_id
            payload: dict[str, Any] = {"jsonrpc": "2.0", "id": req_id, "method": method}
            if params is not None:
                payload["params"] = params
            try:
                resp = await self._client.post(self.url, json=payload, headers=self._headers(), timeout=timeout or self.timeout)
            except httpx.TimeoutException as exc:
                raise McpError("timeout", f"请求 MCP HTTP 服务器超时（>{int(timeout or self.timeout)}s）") from exc
            except httpx.HTTPError as exc:
                raise McpError("http_error", f"连接 MCP HTTP 服务器失败：{type(exc).__name__}") from exc
            sid = resp.headers.get("mcp-session-id")
            if sid:
                self._session_id = sid
            if resp.status_code >= 400:
                raise McpError("http_error", f"MCP HTTP 服务器返回 {resp.status_code}：{resp.text[:200]}")
            ctype = resp.headers.get("content-type", "").lower()
            if "text/event-stream" in ctype:
                msg = self._parse_sse(resp.text, req_id)
                if msg is None:
                    raise McpError("bad_response", "MCP SSE 响应中没有对应的 JSON-RPC 结果")
            else:
                try:
                    data = resp.json()
                except ValueError as exc:
                    raise McpError("bad_response", "MCP HTTP 响应不是合法 JSON") from exc
                if isinstance(data, list):
                    msg = next((m for m in data if isinstance(m, dict) and m.get("id") == req_id), None)
                else:
                    msg = data if isinstance(data, dict) else None
                if msg is None:
                    raise McpError("bad_response", "MCP HTTP 响应中没有对应的 JSON-RPC 结果")
            if msg.get("error") is not None:
                raise _rpc_error(msg["error"])
            return msg.get("result")

    async def notify(self, method: str, params: dict[str, Any] | None = None) -> None:
        async with self._lock:
            if self._client is None:
                raise McpError("not_connected", "MCP HTTP 客户端尚未初始化")
            payload: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
            if params is not None:
                payload["params"] = params
            try:
                await self._client.post(self.url, json=payload, headers=self._headers())
            except httpx.HTTPError as exc:
                raise McpError("http_error", f"连接 MCP HTTP 服务器失败：{type(exc).__name__}") from exc

    async def close(self) -> None:
        client = self._client
        self._client = None
        if client is None:
            return
        if self._session_id:
            with contextlib.suppress(Exception):
                await client.delete(self.url, headers=self._headers(), timeout=2.0)
        with contextlib.suppress(Exception):
            await client.aclose()


# --------------------------------------------------------------------------- 会话


class McpSession:
    """一次 MCP 会话：握手、工具列表、资源列表与工具调用。"""

    def __init__(self, transport: _StdioTransport | _HttpTransport) -> None:
        self._transport = transport
        self.protocol_version = ""
        self.server_info: dict[str, Any] = {}

    async def open(self) -> None:
        result = await self._transport.request(
            "initialize",
            {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": CLIENT_INFO,
            },
        )
        if not isinstance(result, dict):
            raise McpError("bad_response", "MCP initialize 返回格式不正确")
        self.protocol_version = str(result.get("protocolVersion") or MCP_PROTOCOL_VERSION)
        info = result.get("serverInfo")
        self.server_info = dict(info) if isinstance(info, dict) else {}
        await self._transport.notify("notifications/initialized")

    async def list_tools(self) -> list[dict[str, Any]]:
        result = await self._transport.request("tools/list", {})
        if not isinstance(result, dict):
            return []
        return _normalize_tools(result.get("tools"))

    async def list_resources(self) -> list[dict[str, Any]]:
        """资源列表是可选能力：服务器未实现（-32601）或出错时返回空列表，不影响工具发现。"""
        try:
            result = await self._transport.request("resources/list", {})
        except McpError:
            return []
        if not isinstance(result, dict):
            return []
        return _normalize_resources(result.get("resources"))

    async def call_tool(self, name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
        result = await self._transport.request(
            "tools/call",
            {"name": name, "arguments": arguments or {}},
            timeout=max(getattr(self._transport, "timeout", DEFAULT_TIMEOUT), 30.0),
        )
        text, is_error = _extract_call_text(result)
        return {"content": text, "is_error": is_error, "untrusted": True}

    async def close(self) -> None:
        await self._transport.close()

    async def __aenter__(self) -> "McpSession":
        await self.open()
        return self

    async def __aexit__(self, *_exc: Any) -> None:
        await self.close()


async def open_stdio_session(
    argv: list[str],
    *,
    env: dict[str, str] | None = None,
    cwd: str | None = None,
    timeout: float = DEFAULT_TIMEOUT,
) -> McpSession:
    transport = _StdioTransport(list(argv), dict(env or {}), cwd, timeout)
    await transport.start()
    session = McpSession(transport)
    try:
        await session.open()
    except BaseException:
        await session.close()
        raise
    return session


async def open_http_session(url: str, *, timeout: float = DEFAULT_TIMEOUT) -> McpSession:
    transport = _HttpTransport(url, timeout)
    await transport.start()
    session = McpSession(transport)
    try:
        await session.open()
    except BaseException:
        await session.close()
        raise
    return session
