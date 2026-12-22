"""Tool Gateway：注册表查找 → 参数校验 → 权限 → 策略/审批 → 执行 → 脱敏审计。

每一次调用都走完整管线，与模型提示词无关；工具实现本身不能绕过网关。
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any

from pydantic import ValidationError

from ..approvals.service import ApprovalError, attach_tool_call, create_tool_approval
from ..security.risk import RiskLevel
from ..storage.db import get_sessionmaker
from ..storage.models import ToolCall, new_id, now_ms
from .base import ToolContext, ToolError, ToolResult
from .registry import get_tool
from .sanitize import preview, sanitize_output

logger = logging.getLogger("aura.tools.gateway")

DEFAULT_TIMEOUT = 120


class GatewayError(Exception):
    def __init__(self, code: str, message: str, result: ToolResult | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.result = result


def _risk_of(raw: Any, fallback: RiskLevel) -> RiskLevel:
    if isinstance(raw, RiskLevel):
        return raw
    text = str(raw or "").strip().lower()
    for level in RiskLevel:
        if text == level.value:
            return level
    return fallback


async def _write_audit(
    *,
    tool_name: str,
    args: dict[str, Any],
    result: ToolResult,
    task_id: str,
    step_id: str,
    agent_id: str,
    status: str,
    call_id: str | None = None,
) -> str:
    call_id = call_id or new_id()
    async with get_sessionmaker()() as session:
        row = ToolCall(
            id=call_id,
            task_id=task_id or None,
            step_id=step_id or "",
            agent_id=agent_id or None,
            tool_name=tool_name,
            args=_clip_args(args),
            result=result.to_audit() if result else None,
            status=status,
            risk_level=result.risk.value if result else "low",
            approval_id=result.approval_id if result else None,
            error=result.error if result else "",
            duration_ms=result.duration_ms if result else 0,
        )
        await session.merge(row)
        await session.commit()
    return call_id


def _clip_args(args: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for key, value in (args or {}).items():
        if isinstance(value, str):
            out[key] = value if len(value) <= 2000 else value[:1999] + "…"
        elif isinstance(value, (int, float, bool)) or value is None:
            out[key] = value
        else:
            # 嵌套对象（如 mcp_call 的 arguments）保留 JSON 结构：审批通过后要原样重放给工具，
            # 不能像以前那样字符串化，否则参数校验必然失败。超长则退化为截断字符串。
            try:
                encoded = json.dumps(value, ensure_ascii=False)
            except (TypeError, ValueError):
                out[key] = sanitize_output(str(value), 500)
                continue
            if len(encoded) <= 4000:
                try:
                    out[key] = json.loads(encoded)
                except ValueError:
                    out[key] = sanitize_output(encoded, 500)
            else:
                out[key] = sanitize_output(encoded, 500)
    return out


async def execute(
    tool_name: str,
    args: dict[str, Any] | Any,
    ctx: ToolContext,
    *,
    requested_by: str = "executor",
    allowlist: list[str] | None = None,
    auto_approve_low: bool = True,
) -> ToolResult:
    """执行一次工具调用。高风险会创建审批单并返回 needs_approval=True（不执行）。"""
    tool = get_tool(tool_name)
    if tool is None:
        result = ToolResult(
            ok=False,
            tool_name=tool_name,
            risk=RiskLevel.HIGH,
            error=f"未注册的工具：{tool_name}",
            error_code="unknown_tool",
        )
        await _write_audit(
            tool_name=tool_name,
            args=dict(args) if isinstance(args, dict) else {},
            result=result,
            task_id=ctx.task_id,
            step_id=ctx.step_id,
            agent_id=ctx.agent_id,
            status="failed",
        )
        raise GatewayError("unknown_tool", result.error, result)

    # 权限：Agent 白名单（None 表示不限制，例如用户手动执行）
    if allowlist is not None and tool.name not in allowlist and tool.permission not in allowlist:
        result = ToolResult(
            ok=False,
            tool_name=tool.name,
            risk=tool.risk,
            error=f"工具「{tool.name}」不在当前智能体的工具白名单内",
            error_code="not_allowed",
        )
        await _write_audit(
            tool_name=tool.name,
            args={},
            result=result,
            task_id=ctx.task_id,
            step_id=ctx.step_id,
            agent_id=ctx.agent_id,
            status="denied",
        )
        raise GatewayError("not_allowed", result.error, result)

    # 参数校验
    raw_args = args if isinstance(args, dict) else args.model_dump() if hasattr(args, "model_dump") else {}
    try:
        parsed = tool.parameters.model_validate(raw_args)
    except ValidationError as exc:
        msg = "; ".join(f"{e['loc']}: {e['msg']}" for e in exc.errors()[:4])
        result = ToolResult(
            ok=False,
            tool_name=tool.name,
            risk=tool.risk,
            error=f"参数校验失败：{msg}",
            error_code="bad_args",
        )
        await _write_audit(
            tool_name=tool.name,
            args=raw_args,
            result=result,
            task_id=ctx.task_id,
            step_id=ctx.step_id,
            agent_id=ctx.agent_id,
            status="failed",
        )
        raise GatewayError("bad_args", result.error, result)

    # 对 run_command：先做策略判定以拿到真实风险（不执行）
    effective_risk = _risk_of(tool.risk, RiskLevel.MEDIUM)
    if tool.name == "run_command":
        from ..security.commands import judge_command

        try:
            verdict = judge_command(parsed.command)  # type: ignore[attr-defined]
        except Exception as exc:  # noqa: BLE001
            raise GatewayError("command_denied", str(exc)) from exc
        if verdict.decision != "allow":
            result = ToolResult(
                ok=False,
                tool_name=tool.name,
                risk=RiskLevel.HIGH,
                error=verdict.reason,
                error_code="command_denied",
            )
            await _write_audit(
                tool_name=tool.name,
                args=raw_args,
                result=result,
                task_id=ctx.task_id,
                step_id=ctx.step_id,
                agent_id=ctx.agent_id,
                status="denied",
            )
            raise GatewayError("command_denied", result.error, result)
        effective_risk = _risk_of(verdict.risk, effective_risk)

    # 对 mcp_call：先预检服务器存在 / 已启用 / 工具在已探测目录中（不联网），避免无效审批
    if tool.name == "mcp_call":
        from ..mcp.client import McpError as McpCallError
        from ..mcp.service import precheck_call

        try:
            await precheck_call(parsed.server, parsed.tool)  # type: ignore[attr-defined]
        except McpCallError as exc:
            result = ToolResult(
                ok=False,
                tool_name=tool.name,
                risk=RiskLevel.HIGH,
                error=exc.message,
                error_code=exc.code,
            )
            await _write_audit(
                tool_name=tool.name,
                args=raw_args,
                result=result,
                task_id=ctx.task_id,
                step_id=ctx.step_id,
                agent_id=ctx.agent_id,
                status="denied" if exc.code == "mcp_disabled" else "failed",
            )
            raise GatewayError(exc.code, result.error, result) from exc

    needs_approval = effective_risk is RiskLevel.HIGH

    if needs_approval and not ctx.approval_id:
        # 创建审批单 + 挂起的 tool_call，不执行
        try:
            async with get_sessionmaker()() as session:
                approval = await create_tool_approval(
                    session,
                    task_id=ctx.task_id,
                    tool_call_id=None,
                    action=f"tool.{tool.name}",
                    target=_target_summary(tool.name, raw_args),
                    reason=f"高风险工具「{tool.name}」需要人工批准后才能执行",
                    risk_level=effective_risk.value,
                    requested_by=requested_by,
                )
                call_id = new_id()
                session.add(
                    ToolCall(
                        id=call_id,
                        task_id=ctx.task_id or None,
                        step_id=ctx.step_id or "",
                        agent_id=ctx.agent_id or None,
                        tool_name=tool.name,
                        args=_clip_args(raw_args),
                        result=None,
                        status="pending",
                        risk_level=effective_risk.value,
                        approval_id=approval.id,
                        error="",
                        duration_ms=0,
                    )
                )
                await session.commit()
                await attach_tool_call(session, approval.id, call_id)
                approval_id = approval.id
                payload = approval_payload_safe(approval)
        except ApprovalError as exc:
            raise GatewayError(exc.code, exc.message) from exc

        return ToolResult(
            ok=False,
            tool_name=tool.name,
            risk=effective_risk,
            needs_approval=True,
            approval_id=approval_id,
            error="等待人工审批",
            error_code="awaiting_approval",
            data={"approval": payload, "tool_call_id": call_id},
            output_preview="",
        )

    if needs_approval and ctx.approval_id:
        # 已有审批：TOCTOU 重校验由调用方（resume 路径）先 consume_once
        pass

    # 执行
    started = time.monotonic()
    ctx.ensure_active()
    audit_id = new_id()
    async with get_sessionmaker()() as session:
        session.add(ToolCall(id=audit_id, task_id=ctx.task_id or None, step_id=ctx.step_id or "",
                             agent_id=ctx.agent_id or None, tool_name=tool.name, args={}, status="running",
                             risk_level=effective_risk.value, approval_id=ctx.approval_id or None))
        await session.commit()
    try:
        data = await asyncio.wait_for(tool.execute(parsed, ctx), timeout=DEFAULT_TIMEOUT)
        duration_ms = int((time.monotonic() - started) * 1000)
        if isinstance(data, dict) and data.get("_risk_override"):
            effective_risk = _risk_of(data.pop("_risk_override"), effective_risk)
        text = ""
        if isinstance(data, dict):
            for key in ("content", "stdout", "stderr", "message", "error"):
                val = data.get(key)
                if isinstance(val, str):
                    text += val + "\n"
        result = ToolResult(
            ok=True,
            tool_name=tool.name,
            risk=effective_risk,
            data=data if isinstance(data, dict) else {"result": data},
            duration_ms=duration_ms,
            output_preview=preview(text),
            approval_id=ctx.approval_id,
        )
        status = "done"
    except ToolError as exc:
        duration_ms = int((time.monotonic() - started) * 1000)
        result = ToolResult(
            ok=False,
            tool_name=tool.name,
            risk=effective_risk,
            error=exc.message,
            error_code=exc.code,
            duration_ms=duration_ms,
            approval_id=ctx.approval_id,
            output_preview=preview(exc.message),
        )
        status = "denied" if exc.code in {"command_denied", "denied_extension", "not_allowed"} else "failed"
    except asyncio.TimeoutError:
        result = ToolResult(
            ok=False,
            tool_name=tool.name,
            risk=effective_risk,
            error=f"工具执行超时（>{DEFAULT_TIMEOUT}s）",
            error_code="timeout",
            duration_ms=DEFAULT_TIMEOUT * 1000,
            approval_id=ctx.approval_id,
        )
        status = "failed"
    except asyncio.CancelledError:
        result = ToolResult(
            ok=False,
            tool_name=tool.name,
            risk=effective_risk,
            error="工具调用已取消",
            error_code="cancelled",
            approval_id=ctx.approval_id,
        )
        await _write_audit(
            tool_name=tool.name,
            args=raw_args,
            result=result,
            task_id=ctx.task_id,
            step_id=ctx.step_id,
            agent_id=ctx.agent_id,
            status="cancelled", call_id=audit_id,
        )
        raise
    except Exception as exc:  # noqa: BLE001
        logger.exception("工具执行失败 tool=%s", tool.name)
        result = ToolResult(
            ok=False,
            tool_name=tool.name,
            risk=effective_risk,
            error=f"工具内部错误：{type(exc).__name__}",
            error_code="internal_error",
            duration_ms=int((time.monotonic() - started) * 1000),
            approval_id=ctx.approval_id,
        )
        status = "failed"

    await _write_audit(
        tool_name=tool.name,
        args=raw_args,
        result=result,
        task_id=ctx.task_id,
        step_id=ctx.step_id,
        agent_id=ctx.agent_id,
        status=status, call_id=audit_id,
    )
    return result


def _target_summary(tool_name: str, args: dict[str, Any]) -> str:
    if tool_name in {"read_file", "write_file", "delete_file", "make_dir", "list_dir"}:
        return str(args.get("path") or "")
    if tool_name == "run_command":
        cmd = args.get("command")
        return cmd if isinstance(cmd, str) else " ".join(str(c) for c in (cmd or []))
    if tool_name == "mcp_call":
        return f"{args.get('server') or '?'} · {args.get('tool') or '?'}"
    return tool_name


def approval_payload_safe(row: Any) -> dict[str, Any]:
    from ..approvals.service import approval_payload

    return approval_payload(row)


async def execute_after_approval(
    tool_call_id: str,
    ctx: ToolContext,
) -> ToolResult:
    """用户批准后执行此前挂起的工具调用（一次性消费 + TOCTOU 重校验）。"""
    from ..approvals.service import consume_once

    try:
        async with get_sessionmaker()() as session:
            call = await consume_once(session, tool_call_id)
            tool_name = call.tool_name
            raw_args = dict(call.args or {})
            approval_id = call.approval_id
    except ApprovalError as exc:
        raise GatewayError(exc.code, exc.message) from exc

    ctx.approval_id = approval_id
    return await execute(tool_name, raw_args, ctx, requested_by="user_approved")
