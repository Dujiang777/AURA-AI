"""最小 MCP stdio 服务器（测试与自检用）：真实实现 JSON-RPC 行协议。

用法：python tests/fake_mcp_server.py
支持：initialize / notifications/initialized / tools/list / tools/call / resources/list。
注意：仅用于测试，不对接任何真实数据。
"""

from __future__ import annotations

import json
import sys
from typing import Any

if __name__ == "__main__":
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")

TOOLS: list[dict[str, Any]] = [
    {
        "name": "echo",
        "description": "回显输入的文本（测试用）",
        "inputSchema": {
            "type": "object",
            "properties": {"text": {"type": "string", "description": "要回显的文本"}},
            "required": ["text"],
        },
    },
    {
        "name": "add",
        "description": "计算两个整数之和（测试用）",
        "inputSchema": {
            "type": "object",
            "properties": {"a": {"type": "integer"}, "b": {"type": "integer"}},
            "required": ["a", "b"],
        },
    },
    {
        "name": "fail",
        "description": "总是返回 isError 的工具（测试错误处理）",
        "inputSchema": {"type": "object", "properties": {}},
    },
]

RESOURCES: list[dict[str, Any]] = [
    {
        "uri": "file:///readme.txt",
        "name": "README",
        "description": "示例资源（测试用）",
        "mimeType": "text/plain",
    }
]


def handle(msg: dict[str, Any]) -> dict[str, Any] | None:
    """处理一条 JSON-RPC 消息；通知（无 id）返回 None。"""
    method = str(msg.get("method") or "")
    req_id = msg.get("id")
    if req_id is None:
        return None  # 通知：notifications/initialized 等
    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": "2025-03-26",
                "capabilities": {"tools": {}, "resources": {}},
                "serverInfo": {"name": "fake-mcp", "version": "0.1.0"},
            },
        }
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
    if method == "resources/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"resources": RESOURCES}}
    if method == "tools/call":
        params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
        name = str(params.get("name") or "")
        args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        if name == "echo":
            text = str(args.get("text", ""))
        elif name == "add":
            try:
                text = str(int(args.get("a", 0)) + int(args.get("b", 0)))
            except (TypeError, ValueError):
                return {
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {"code": -32602, "message": "a / b 必须是整数"},
                }
        elif name == "fail":
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {"content": [{"type": "text", "text": "模拟工具失败"}], "isError": True},
            }
        else:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32602, "message": f"unknown tool: {name}"},
            }
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {"content": [{"type": "text", "text": text}], "isError": False},
        }
    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"method not found: {method}"},
    }


def main() -> None:
    for line in sys.stdin:
        raw = line.strip()
        if not raw:
            continue
        try:
            msg = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if not isinstance(msg, dict):
            continue
        # 模拟真实服务器：调用工具前先发一条日志通知，客户端应能跳过
        if msg.get("method") == "tools/call" and msg.get("id") is not None:
            note = {"jsonrpc": "2.0", "method": "notifications/message", "params": {"level": "info", "data": "working"}}
            sys.stdout.write(json.dumps(note, ensure_ascii=False) + "\n")
            sys.stdout.flush()
        out = handle(msg)
        if out is not None:
            sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
