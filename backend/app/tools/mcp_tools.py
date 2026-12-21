"""MCP 外部工具调用（mcp_call）：经 Tool Gateway 以高风险审批执行。"""

from __future__ import annotations

from typing import Any

from ..mcp.client import McpError
from ..mcp.service import execute_mcp_call
from ..security.risk import RiskLevel
from .base import PERMISSION_MCP, McpCallArgs, ToolContext, ToolError


class McpCallTool:
    name = "mcp_call"
    description = "调用 MCP 管理中已启用的外部服务器工具（高风险，每次需人工审批；结果标记为不可信外部数据）"
    risk = RiskLevel.HIGH
    permission = PERMISSION_MCP
    parameters = McpCallArgs

    async def execute(self, args: McpCallArgs, ctx: ToolContext) -> dict[str, Any]:
        ctx.ensure_active()
        try:
            return await execute_mcp_call(args.server, args.tool, args.arguments)
        except McpError as exc:
            raise ToolError(exc.code, exc.message) from exc
