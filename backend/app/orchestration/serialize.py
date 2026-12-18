"""任务级可序列化辅助：把 Task / Approval / Agent ORM 对象转成前端接口使用的字典。"""

from __future__ import annotations

from typing import Any

from ..storage.models import Agent, Approval, Message, Task


def message_dict(m: Message) -> dict[str, Any]:
    return {
        "id": m.id,
        "conversation_id": m.conversation_id,
        "parent_id": m.parent_id,
        "role": m.role,
        "agent_id": m.agent_id,
        "content": m.content,
        "content_type": m.content_type,
        "token_in": m.token_in,
        "token_out": m.token_out,
        "created_at": m.created_at,
        "updated_at": m.updated_at,
    }


def task_dict(t: Task) -> dict[str, Any]:
    return {
        "id": t.id,
        "conversation_id": t.conversation_id,
        "project_id": t.project_id,
        "goal": t.goal,
        "complexity": t.complexity,
        "status": t.status,
        "plan": t.plan,
        "result": t.result,
        "cost": t.cost or {},
        "error": t.error,
        "created_at": t.created_at,
        "updated_at": t.updated_at,
    }


def approval_dict(a: Approval) -> dict[str, Any]:
    return {
        "id": a.id,
        "task_id": a.task_id,
        "action": a.action,
        "target": a.target,
        "reason": a.reason,
        "risk_level": a.risk_level,
        "status": a.status,
        "requested_by": a.requested_by,
        "decided_by": a.decided_by,
        "decided_at": a.decided_at,
        "decision_note": a.decision_note,
        "created_at": a.created_at,
        "updated_at": a.updated_at,
    }


def agent_dict(a: Agent) -> dict[str, Any]:
    return {
        "id": a.id,
        "key": a.key,
        "name": a.name,
        "role": a.role,
        "description": a.description,
        "system_prompt": a.system_prompt,
        "model_provider_id": a.model_provider_id,
        "model_name": a.model_name,
        "tool_allowlist": a.tool_allowlist or [],
        "enabled": bool(a.enabled),
        "builtin": bool(a.builtin),
    }
