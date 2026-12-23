"""工具中心 API：工具目录、调用审计、审批单列表与决策。"""

from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ...approvals.service import (
    APPROVAL_TTL_MS,
    ApprovalError,
    approval_payload,
    decide_approval,
    expire_stale,
)
from ...orchestration.events import emit_event
from ...orchestration.executor import resume_after_tool_approval
from ...orchestration.serialize import task_dict
from ...security.commands import describe_policy
from ...storage.db import get_sessionmaker
from ...storage.models import Approval, Task, ToolCall, now_ms
from ...tools.base import ToolContext
from ...tools.gateway import GatewayError, execute as gateway_execute, execute_after_approval
from ...tools.registry import describe_registry
from ...core.config import get_settings
from .task_panel import task_access, visible_tasks

router = APIRouter(prefix="/tools", tags=["tools"])


class ApprovalDecision(BaseModel):
    model_config = {"extra": "ignore"}

    decision: Literal["approve", "reject"]
    note: str = Field(default="", max_length=500)


class ManualExecute(BaseModel):
    model_config = {"extra": "ignore"}

    tool: str
    args: dict[str, Any] = Field(default_factory=dict)
    task_id: str | None = None


def tool_call_dict(row: ToolCall) -> dict[str, Any]:
    return {
        "id": row.id,
        "task_id": row.task_id,
        "step_id": row.step_id,
        "agent_id": row.agent_id,
        "tool_name": row.tool_name,
        "args": row.args or {},
        "result": row.result,
        "status": row.status,
        "risk_level": row.risk_level,
        "approval_id": row.approval_id,
        "error": row.error,
        "duration_ms": row.duration_ms,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


@router.get("/catalog")
async def catalog() -> dict[str, Any]:
    settings = get_settings()
    data = describe_registry()
    data["command_policy"] = describe_policy()
    data["workspace_root"] = str(settings.workspace_root)
    data["max_file_size_mb"] = settings.max_file_size_mb
    data["approval_ttl_minutes"] = APPROVAL_TTL_MS // 60000
    return data


@router.get("/calls")
async def list_calls(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    task_id: str | None = None,
    status: str | None = None,
    denied: set = Depends(task_access),
) -> dict[str, Any]:
    stmt = select(ToolCall).order_by(ToolCall.created_at.desc(), ToolCall.id.desc())
    if task_id:
        stmt = stmt.where(ToolCall.task_id == task_id)
    if status:
        stmt = stmt.where(ToolCall.status == status)
    total_stmt = select(func.count()).select_from(ToolCall)
    if denied:
        allowed = ToolCall.task_id.is_(None) | ToolCall.task_id.in_(visible_tasks(denied))
        stmt = stmt.where(allowed)
        total_stmt = total_stmt.where(allowed)
    if task_id:
        total_stmt = total_stmt.where(ToolCall.task_id == task_id)
    if status:
        total_stmt = total_stmt.where(ToolCall.status == status)
    async with get_sessionmaker()() as session:
        total = int((await session.execute(total_stmt)).scalar_one())
        rows = (await session.execute(stmt.offset(offset).limit(limit))).scalars().all()
    return {"items": [tool_call_dict(r) for r in rows], "total": total, "limit": limit, "offset": offset}


@router.get("/approvals")
async def list_approvals(
    status: str | None = None,
    task_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    denied: set = Depends(task_access),
) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        await expire_stale(session, task_id=task_id)
        stmt = select(Approval).where(Approval.action != "plan.approve").order_by(Approval.created_at.desc()).limit(limit)
        if denied:
            stmt = stmt.where(Approval.task_id.is_(None) | Approval.task_id.in_(visible_tasks(denied)))
        if status:
            stmt = stmt.where(Approval.status == status)
        if task_id:
            stmt = stmt.where(Approval.task_id == task_id)
        rows = (await session.execute(stmt)).scalars().all()
    return {"items": [approval_payload(r) for r in rows], "ttl_minutes": APPROVAL_TTL_MS // 60000}


@router.get("/approvals/{approval_id}")
async def get_approval(approval_id: str, denied: set = Depends(task_access)) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        await expire_stale(session)
        row = await session.get(Approval, approval_id)
        if row is None or (denied and row.task_id and not await session.scalar(
            visible_tasks(denied).where(Task.id == row.task_id)
        )):
            raise HTTPException(status_code=404, detail="审批单不存在")
    return approval_payload(row)


@router.post("/approvals/{approval_id}/decide")
async def decide(approval_id: str, payload: ApprovalDecision, denied: set = Depends(task_access)) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        pending = await session.get(Approval, approval_id)
        if denied and pending and pending.task_id and not await session.scalar(
            visible_tasks(denied).where(Task.id == pending.task_id)
        ):
            raise HTTPException(404, "审批单不存在")
        if pending and pending.requested_by.startswith("skill:") and payload.decision == "approve":
            raise HTTPException(409, "请在技能实验室核对技能、版本和工具参数后审批")
    return await decide_checked(approval_id, payload)


async def decide_checked(approval_id: str, payload: ApprovalDecision) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        try:
            row = await decide_approval(
                session,
                approval_id,
                decision=payload.decision,
                note=payload.note,
            )
        except ApprovalError as exc:
            status = 404 if exc.code == "not_found" else 409
            raise HTTPException(status_code=status, detail=exc.message) from exc
        task_id = row.task_id
        data = approval_payload(row)

    if task_id:
        await emit_event(
            task_id,
            "approval.decided",
            {
                "approval_id": approval_id,
                "decision": payload.decision,
                "status": data["status"],
                "note": payload.note,
            },
        )
        if payload.decision == "approve" and data.get("tool_call_id"):
            resumed = await resume_after_tool_approval(task_id)
            data["resumed_execution"] = resumed
        elif payload.decision == "reject":
            await emit_event(
                task_id,
                "tool.rejected",
                {"approval_id": approval_id, "message": "用户拒绝了高风险工具调用"},
            )
    elif payload.decision == "approve" and data.get("tool_call_id"):
        # 非任务场景（工具中心手动执行 / MCP 试运行）：批准后立即执行挂起的工具调用
        data["execution"] = await _execute_manual_approved(str(data["tool_call_id"]))
    return {"approval": data}


async def _execute_manual_approved(tool_call_id: str) -> dict[str, Any]:
    """审批通过后执行挂起的手动工具调用（仍走完整网关与一次性消费校验）。"""
    settings = get_settings()
    settings.ensure_dirs()
    ctx = ToolContext(workspace_root=settings.workspace_root, step_id="manual_approved")
    try:
        result = await execute_after_approval(tool_call_id, ctx)
    except GatewayError as exc:
        return {"ok": False, "error": exc.message, "error_code": exc.code}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": f"执行失败：{type(exc).__name__}", "error_code": "internal_error"}
    return {
        "ok": result.ok,
        "tool": result.tool_name,
        "risk": result.risk.value,
        "data": result.data,
        "error": result.error,
        "error_code": result.error_code,
        "duration_ms": result.duration_ms,
        "output_preview": result.output_preview,
    }


@router.post("/execute")
async def manual_execute(payload: ManualExecute) -> dict[str, Any]:
    """工具中心里的手动执行（仍走完整网关管线；高风险会创建审批单）。"""
    settings = get_settings()
    settings.ensure_dirs()
    ctx = ToolContext(workspace_root=settings.workspace_root, task_id=payload.task_id or "", step_id="manual")
    try:
        result = await gateway_execute(payload.tool, payload.args, ctx, requested_by="user")
    except GatewayError as exc:
        raise HTTPException(status_code=400, detail=exc.message) from exc
    return {
        "ok": result.ok,
        "tool": result.tool_name,
        "risk": result.risk.value,
        "data": result.data,
        "error": result.error,
        "error_code": result.error_code,
        "needs_approval": result.needs_approval,
        "approval_id": result.approval_id,
        "duration_ms": result.duration_ms,
        "output_preview": result.output_preview,
    }


@router.get("/tasks/{task_id}/execution", dependencies=[Depends(task_access)])
async def get_execution(task_id: str) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        task = await session.get(Task, task_id)
        if task is None:
            raise HTTPException(status_code=404, detail="任务不存在")
        data = task_dict(task)
    execution = (data.get("result") or {}).get("execution") or {}
    return {"task": data, "execution": execution, "status": data.get("status"), "updated_at": data.get("updated_at")}
