"""工具级审批：15 分钟过期、一次性消费、TOCTOU 重校验。"""

from __future__ import annotations

from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..storage.db import get_sessionmaker
from ..storage.models import Approval, Task, ToolCall, now_ms

APPROVAL_TTL_MS = 15 * 60 * 1000

Decision = Literal["approve", "reject"]


class ApprovalError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def is_expired(approval: Approval, *, now: int | None = None) -> bool:
    if approval.status != "pending" or approval.action == "plan.approve":
        return False
    current = now if now is not None else now_ms()
    return int(current) - int(approval.created_at) > APPROVAL_TTL_MS


async def _close_waiting_task(session: AsyncSession, approval: Approval, now: int) -> None:
    if not approval.task_id or not approval.tool_call_id:
        return
    task = await session.get(Task, approval.task_id)
    if not task or task.status != "awaiting_tool_approval":
        return
    execution = dict((task.result or {}).get("execution") or {})
    if execution.get("pending_approval_id") != approval.id:
        return
    task.status = "rejected" if approval.status == "rejected" else "failed"
    task.error = "工具调用已拒绝" if approval.status == "rejected" else "工具审批已过期"
    task.updated_at = now
    execution.update(status=task.status, finished_at=now, pending_approval_id="", pending_tool_call_id="")
    execution["steps"] = [
        {**step, "status": "failed", "note": task.error} if step.get("status") == "awaiting_approval" else step
        for step in execution.get("steps", [])
    ]
    task.result = {**task.result, "execution": execution}


async def expire_stale(session: AsyncSession, *, task_id: str | None = None) -> int:
    """把超时未决的审批单置为 expired；返回处理条数。"""
    stmt = select(Approval).where(Approval.status == "pending")
    if task_id:
        stmt = stmt.where(Approval.task_id == task_id)
    rows = (await session.execute(stmt)).scalars().all()
    now = now_ms()
    n = 0
    for row in rows:
        if is_expired(row, now=now):
            row.status = "expired"
            row.decision_note = "审批超时（15 分钟）自动过期"
            row.decided_at = now
            row.updated_at = now
            await _close_waiting_task(session, row, now)
            n += 1
    if n:
        await session.commit()
    return n


async def create_tool_approval(
    session: AsyncSession,
    *,
    task_id: str | None,
    tool_call_id: str | None,
    action: str,
    target: str,
    reason: str,
    risk_level: str,
    requested_by: str = "executor",
) -> Approval:
    row = Approval(
        task_id=task_id or None,
        tool_call_id=tool_call_id or None,
        risk_level=risk_level,
        action=action,
        target=target,
        reason=reason,
        requested_by=requested_by,
        status="pending",
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    return row


async def decide_approval(
    session: AsyncSession,
    approval_id: str,
    *,
    decision: Decision,
    note: str = "",
) -> Approval:
    """用户决策：只允许 pending 且未过期的审批单；一次性消费由 tool_calls.status 保证。"""
    row = await session.get(Approval, approval_id)
    if row is None:
        raise ApprovalError("not_found", "审批单不存在")
    if row.action == "plan.approve":
        raise ApprovalError("conflict", "请在任务面板核对方案后审批")
    if row.status != "pending":
        raise ApprovalError("conflict", f"审批单已处理（当前 {row.status}），不可重复决策")
    if is_expired(row):
        row.status = "expired"
        row.decision_note = "审批超时（15 分钟）自动过期"
        row.decided_at = now_ms()
        row.updated_at = now_ms()
        await _close_waiting_task(session, row, row.updated_at)
        await session.commit()
        raise ApprovalError("expired", "审批单已过期，请重新发起操作")
    now = now_ms()
    row.status = "approved" if decision == "approve" else "rejected"
    row.decided_by = "user"
    row.decided_at = now
    row.decision_note = (note or "").strip()[:500]
    row.updated_at = now
    if decision == "reject":
        await _close_waiting_task(session, row, now)
    await session.commit()
    await session.refresh(row)
    return row


async def attach_tool_call(session: AsyncSession, approval_id: str, tool_call_id: str) -> None:
    row = await session.get(Approval, approval_id)
    if row is not None:
        row.tool_call_id = tool_call_id
        row.updated_at = now_ms()
        await session.commit()


async def consume_once(session: AsyncSession, tool_call_id: str) -> ToolCall:
    """TOCTOU 重校验 + 一次性消费：只有 pending 的 tool_call 能被标记为 running。"""
    call = await session.get(ToolCall, tool_call_id)
    if call is None:
        raise ApprovalError("not_found", "工具调用记录不存在")
    if call.status != "pending":
        raise ApprovalError("conflict", f"工具调用已处理（当前 {call.status}），不可重放")
    call.status = "running"
    call.updated_at = now_ms()
    await session.commit()
    await session.refresh(call)
    return call


def approval_payload(row: Approval) -> dict[str, Any]:
    expires_at = int(row.created_at) + APPROVAL_TTL_MS
    return {
        "id": row.id,
        "task_id": row.task_id,
        "tool_call_id": row.tool_call_id,
        "action": row.action,
        "target": row.target,
        "reason": row.reason,
        "risk_level": row.risk_level,
        "status": row.status,
        "requested_by": row.requested_by,
        "decided_by": row.decided_by,
        "decided_at": row.decided_at,
        "decision_note": row.decision_note,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
        "expires_at": expires_at,
        "ttl_minutes": APPROVAL_TTL_MS // 60000,
    }
