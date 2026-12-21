"""工具注册表：登记可用工具，并如实标注未实现的能力。"""

from __future__ import annotations

from typing import Any

from ..security.risk import RiskLevel
from .base import (
    PERMISSION_BROWSER,
    PERMISSION_MCP,
    PERMISSION_NETWORK,
    PERMISSION_READ,
    PERMISSION_TERMINAL,
    PERMISSION_WRITE,
    Tool,
    tool_meta,
)
from .file_tools import DeleteFileTool, ListDirTool, MakeDirTool, ReadFileTool, WriteFileTool
from .mcp_tools import McpCallTool
from .net_tools import HttpFetchTool
from .shell_tools import RunCommandTool

_BUILTIN: tuple[Tool, ...] = (
    ListDirTool(),
    ReadFileTool(),
    WriteFileTool(),
    MakeDirTool(),
    DeleteFileTool(),
    RunCommandTool(),
    HttpFetchTool(),
    McpCallTool(),
)

_BY_NAME: dict[str, Tool] = {t.name: t for t in _BUILTIN}

# 方案步骤里的权限类别 → 具体工具名
PERMISSION_TOOLS: dict[str, tuple[str, ...]] = {
    PERMISSION_READ: ("list_dir", "read_file"),
    PERMISSION_WRITE: ("write_file", "make_dir", "delete_file"),
    PERMISSION_TERMINAL: ("run_command",),
    PERMISSION_NETWORK: ("http_fetch",),
    PERMISSION_MCP: ("mcp_call",),
}

# 尚未实现的能力：如实标注，不伪装成可用
PLANNED_CAPABILITIES: tuple[dict[str, str], ...] = (
    {
        "permission": PERMISSION_BROWSER,
        "title": "浏览器操作",
        "status": "planned",
        "note": "导航 / 截图 / 表单填写尚未实现；纯文本网页读取请改用 network（http_fetch）。当前不可调用。",
    },
)


def all_tools() -> list[Tool]:
    return list(_BUILTIN)


def get_tool(name: str) -> Tool | None:
    return _BY_NAME.get(str(name or "").strip())


def tools_for_permission(permission: str) -> list[Tool]:
    names = PERMISSION_TOOLS.get(permission, ())
    return [t for n in names if (t := _BY_NAME.get(n))]


def describe_registry() -> dict[str, Any]:
    return {
        "tools": [tool_meta(t) for t in _BUILTIN],
        "permissions": [
            {
                "key": PERMISSION_READ,
                "title": "读取文件",
                "tools": list(PERMISSION_TOOLS[PERMISSION_READ]),
                "status": "ready",
            },
            {
                "key": PERMISSION_WRITE,
                "title": "写入文件",
                "tools": list(PERMISSION_TOOLS[PERMISSION_WRITE]),
                "status": "ready",
            },
            {
                "key": PERMISSION_TERMINAL,
                "title": "终端命令",
                "tools": list(PERMISSION_TOOLS[PERMISSION_TERMINAL]),
                "status": "ready",
            },
            {
                "key": PERMISSION_NETWORK,
                "title": "读取网络",
                "tools": list(PERMISSION_TOOLS[PERMISSION_NETWORK]),
                "status": "ready",
                "note": "仅公网 http/https 只读；拒绝内网 / 回环 / 保留地址，内容标记为不可信外部数据。",
            },
            {
                "key": PERMISSION_MCP,
                "title": "MCP 外部工具",
                "tools": list(PERMISSION_TOOLS[PERMISSION_MCP]),
                "status": "ready",
                "note": "经 mcp_call 调用 MCP 管理中已启用的服务器工具；高风险，每次需人工审批，结果标记为不可信外部数据。",
            },
            *[
                {
                    "key": p["permission"],
                    "title": p["title"],
                    "tools": [],
                    "status": p["status"],
                    "note": p.get("note", ""),
                }
                for p in PLANNED_CAPABILITIES
            ],
        ],
        "risk_levels": [
            {"key": RiskLevel.LOW.value, "title": "低风险", "note": "只读，直接执行"},
            {"key": RiskLevel.MEDIUM.value, "title": "中风险", "note": "写入 / 受控命令，策略判定"},
            {"key": RiskLevel.HIGH.value, "title": "高风险", "note": "一律创建审批单，批准后才执行"},
        ],
    }
