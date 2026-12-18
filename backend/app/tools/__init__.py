"""Tool Gateway：统一工具执行入口（阶段四）。"""

from .base import Tool, ToolContext, ToolError, ToolResult
from .gateway import GatewayError, execute, execute_after_approval
from .registry import all_tools, describe_registry, get_tool

__all__ = [
    "Tool",
    "ToolContext",
    "ToolError",
    "ToolResult",
    "GatewayError",
    "execute",
    "execute_after_approval",
    "all_tools",
    "describe_registry",
    "get_tool",
]
