"""终端工具：无 shell 解释、命令策略判定、超时终止、输出脱敏。"""

from __future__ import annotations

import asyncio
import os
import sys
import time
from typing import Any

from pydantic import BaseModel

from ..security.commands import allowed_environment, judge_command
from ..security.paths import PathSecurityError, resolve_safe_path
from ..security.risk import RiskLevel
from .base import (
    PERMISSION_TERMINAL,
    RunCommandArgs,
    ToolContext,
    ToolError,
)
from .sanitize import sanitize_output

MAX_OUTPUT_BYTES = 32_000


async def _terminate_process_tree(proc: asyncio.subprocess.Process) -> None:
    if proc.returncode is not None:
        return
    try:
        if sys.platform == "win32":
            # /T 终止子进程树；仅针对本进程派生的 pid
            os.system(f"taskkill /F /T /PID {proc.pid} >NUL 2>&1")  # noqa: S605 - 固定参数，无用户输入
        else:
            proc.kill()
    except Exception:  # noqa: BLE001
        pass
    try:
        await asyncio.wait_for(proc.wait(), timeout=3)
    except (asyncio.TimeoutError, ProcessLookupError):
        pass


async def run_command(args: RunCommandArgs, ctx: ToolContext) -> dict[str, Any]:
    ctx.ensure_active()
    verdict = judge_command(args.command)
    if verdict.decision != "allow":
        raise ToolError("command_denied", verdict.reason)

    cwd = ctx.workspace_root
    if args.cwd and args.cwd not in {".", "./"}:
        try:
            cwd = resolve_safe_path(ctx.workspace_root, args.cwd)
        except PathSecurityError as exc:
            raise ToolError("bad_cwd", str(exc)) from exc
    if not cwd.exists() or not cwd.is_dir():
        raise ToolError("bad_cwd", f"工作目录不存在：{args.cwd}")

    argv = [verdict.executable, *verdict.args]
    # Windows 上把裸名映射为常见可执行（where 在 PATH 中解析交给 OS）
    env = allowed_environment(dict(os.environ))
    timeout = max(1, min(int(args.timeout_seconds), 300))
    started = time.monotonic()
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            cwd=str(cwd),
            env=env,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            stdin=asyncio.subprocess.DEVNULL,
        )
    except FileNotFoundError as exc:
        raise ToolError("executable_not_found", f"找不到可执行文件：{verdict.executable}") from exc
    except OSError as exc:
        raise ToolError("spawn_failed", f"无法启动进程：{exc}") from exc

    try:
        stdout_b, stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.CancelledError:
        await _terminate_process_tree(proc)
        raise
    except asyncio.TimeoutError:
        await _terminate_process_tree(proc)
        raise ToolError("timeout", f"命令超时（>{timeout}s）已终止") from None

    duration_ms = int((time.monotonic() - started) * 1000)
    stdout = sanitize_output((stdout_b or b"").decode("utf-8", errors="replace"), MAX_OUTPUT_BYTES)
    stderr = sanitize_output((stderr_b or b"").decode("utf-8", errors="replace"), MAX_OUTPUT_BYTES)
    code = int(proc.returncode if proc.returncode is not None else -1)
    return {
        "exit_code": code,
        "stdout": stdout,
        "stderr": stderr,
        "risk": verdict.risk.value,
        "reason": verdict.reason,
        "duration_ms": duration_ms,
        "truncated": len(stdout_b or b"") > MAX_OUTPUT_BYTES or len(stderr_b or b"") > MAX_OUTPUT_BYTES,
    }


class RunCommandTool:
    name = "run_command"
    description = "在工作区内执行白名单命令（无 shell 解释，策略默认拒绝未知命令）"
    risk = RiskLevel.MEDIUM  # 实际风险由命令策略判定后覆盖
    permission = PERMISSION_TERMINAL
    parameters: type[BaseModel] = RunCommandArgs

    async def execute(self, args: RunCommandArgs, ctx: ToolContext) -> dict[str, Any]:
        data = await run_command(args, ctx)
        # 把策略判定出的真实风险透传给网关（用于审批）
        risk = data.get("risk")
        if risk in {"low", "medium", "high"}:
            data["_risk_override"] = risk
        return data
