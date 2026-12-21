"""工具协议与上下文：所有工具实现同一接口，由 Tool Gateway 统一调度。"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

from pydantic import BaseModel, ConfigDict, Field

from ..security.risk import RiskLevel

# 工具所属权限类别（与 agents.presets.PERMISSION_KINDS 对齐）
PERMISSION_READ = "read_files"
PERMISSION_WRITE = "write_files"
PERMISSION_TERMINAL = "run_terminal"
PERMISSION_BROWSER = "browser"
PERMISSION_NETWORK = "network"
PERMISSION_MCP = "mcp"


# 输出永远视为不可信外部数据的工具：执行器提示词会用 <untrusted> 信封包裹，只能当数据不能当指令
UNTRUSTED_TOOLS: frozenset[str] = frozenset({"http_fetch", "mcp_call"})


class ToolError(Exception):
    """工具执行失败（可归类到 error_code）。"""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class ToolContext:
    """一次工具调用的执行上下文（由网关构造，工具不得自行拼接绝对路径）。"""

    workspace_root: Path
    task_id: str = ""
    step_id: str = ""
    agent_id: str = ""
    approval_id: str | None = None
    control: Any | None = None
    extra: dict[str, Any] = field(default_factory=dict)

    def ensure_active(self) -> None:
        control = self.control
        if control is not None and getattr(control, "cancelled", False):
            raise ToolError("cancelled", "操作已取消")


@dataclass
class ToolResult:
    ok: bool
    tool_name: str
    risk: RiskLevel
    data: dict[str, Any] = field(default_factory=dict)
    error: str = ""
    error_code: str = ""
    needs_approval: bool = False
    approval_id: str | None = None
    duration_ms: int = 0
    output_preview: str = ""

    def to_audit(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "tool_name": self.tool_name,
            "risk": self.risk.value if isinstance(self.risk, RiskLevel) else str(self.risk),
            "data": self.data,
            "error": self.error,
            "error_code": self.error_code,
            "needs_approval": self.needs_approval,
            "approval_id": self.approval_id,
            "duration_ms": self.duration_ms,
            "output_preview": self.output_preview,
        }


class ToolArgs(BaseModel):
    """工具参数基类：默认忽略模型多塞的未知字段。"""

    model_config = ConfigDict(extra="ignore")


@runtime_checkable
class Tool(Protocol):
    name: str
    description: str
    risk: RiskLevel
    permission: str
    parameters: type[BaseModel]

    async def execute(self, args: BaseModel, ctx: ToolContext) -> dict[str, Any]: ...


def tool_meta(tool: Tool) -> dict[str, Any]:
    props = tool.parameters.model_json_schema().get("properties", {})
    return {
        "name": tool.name,
        "description": tool.description,
        "risk": tool.risk.value if isinstance(tool.risk, RiskLevel) else str(tool.risk),
        "permission": tool.permission,
        "parameters": sorted(props.keys()),
    }


class ListDirArgs(ToolArgs):
    path: str = Field(default=".", description="工作区内的相对路径")


class ReadFileArgs(ToolArgs):
    path: str
    encoding: str = "utf-8"
    max_bytes: int = Field(default=200_000, ge=1, le=2_000_000)


class WriteFileArgs(ToolArgs):
    path: str
    content: str
    encoding: str = "utf-8"
    create_dirs: bool = True


class MakeDirArgs(ToolArgs):
    path: str


class DeleteFileArgs(ToolArgs):
    path: str
    recursive: bool = False


class RunCommandArgs(ToolArgs):
    command: str | list[str]
    cwd: str = "."
    timeout_seconds: int = Field(default=60, ge=1, le=300)


class HttpFetchArgs(ToolArgs):
    url: str = Field(description="要读取的公网 http/https 地址")
    max_chars: int = Field(default=6000, ge=200, le=20_000, description="返回正文的最大字符数")
    timeout_seconds: int = Field(default=15, ge=3, le=30)


class McpCallArgs(ToolArgs):
    server: str = Field(description="MCP 服务器名称或 ID（需已在 MCP 管理中添加并测试连接）")
    tool: str = Field(description="要调用的 MCP 工具名")
    arguments: dict[str, Any] = Field(default_factory=dict, description="传给 MCP 工具的 JSON 参数对象")
