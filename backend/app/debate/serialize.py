"""讨论会话序列化：接口与 SSE 共用同一套字段。"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from ..storage.models import (
    DebateConclusion,
    DebateMessage,
    DebateOpinion,
    DebateParticipant,
    DebateRevision,
    DebateSession,
)
from .output import parse_cross_review


def session_dict(s: DebateSession) -> dict[str, Any]:
    return {
        "id": s.id,
        "conversation_id": s.conversation_id,
        "goal": s.goal,
        "status": s.status,
        "stage": s.stage,
        "round": int(s.round_no or 0),
        "rounds": int(s.rounds or 1),
        "options": dict(s.options or {}),
        "conclusion": s.conclusion,
        "cost": dict(s.cost or {}),
        "error": s.error,
        "created_at": s.created_at,
        "updated_at": s.updated_at,
    }


def participant_dict(p: DebateParticipant) -> dict[str, Any]:
    return {
        "id": p.id,
        "session_id": p.session_id,
        "position": int(p.position or 0),
        "provider_id": p.provider_id,
        "provider_name": p.provider_name,
        "vendor": p.vendor,
        "model": p.model,
        "display_name": p.display_name or p.model,
        "status": p.status,
        "stage": p.stage,
        "round": int(p.round_no or 0),
        "tokens_used": int(p.tokens_used or 0),
        "prompt_tokens": int(p.prompt_tokens or 0),
        "completion_tokens": int(p.completion_tokens or 0),
        "calls": int(p.calls or 0),
        "cost": float(p.cost or 0),
        "last_latency_ms": int(p.last_latency_ms or 0),
        "error": p.error,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
    }


def message_dict(m: DebateMessage, *, participants: Sequence[DebateParticipant] = ()) -> dict[str, Any]:
    structured = m.structured
    # 旧记录只在读取时恢复展示，不补写意见、改变已完成的决策或重跑模型。
    if participants and m.stage == "cross_review" and not (structured or {}).get("parsed"):
        actors = [
            {
                "id": p.id,
                "ref": f"P{p.position + 1}",
                "label": p.display_name or p.model,
                "model": p.model,
                "provider_name": p.provider_name,
            }
            for p in participants
        ]
        structured, opinions = parse_cross_review(m.content, actors=actors, self_id=m.participant_id)
        if structured["parsed"]:
            structured["historical_opinions"] = opinions
    return {
        "id": m.id,
        "session_id": m.session_id,
        "participant_id": m.participant_id,
        "participant_label": m.participant_label,
        "round": int(m.round_no or 0),
        "stage": m.stage,
        "kind": m.kind,
        "content": m.content,
        "structured": structured,
        "token_in": int(m.token_in or 0),
        "token_out": int(m.token_out or 0),
        "duration_ms": int(m.duration_ms or 0),
        "seq": int(m.seq or 0),
        "created_at": m.created_at,
    }


def opinion_dict(o: DebateOpinion) -> dict[str, Any]:
    return {
        "id": o.id,
        "session_id": o.session_id,
        "round": int(o.round_no or 0),
        "from_participant_id": o.from_participant_id,
        "from_label": o.from_label,
        "target_participant_id": o.target_participant_id,
        "target_label": o.target_label,
        "kind": o.kind,
        "claim": o.claim,
        "rationale": o.rationale,
        "severity": o.severity,
        "accepted": o.accepted,
        "response": o.response,
        "created_at": o.created_at,
        "updated_at": o.updated_at,
    }


def revision_dict(r: DebateRevision) -> dict[str, Any]:
    return {
        "id": r.id,
        "session_id": r.session_id,
        "participant_id": r.participant_id,
        "participant_label": r.participant_label,
        "round": int(r.round_no or 0),
        "original_content": r.original_content,
        "revised_content": r.revised_content,
        "accepted": list(r.accepted or []),
        "rejected": list(r.rejected or []),
        "change_summary": r.change_summary,
        "created_at": r.created_at,
    }


def conclusion_dict(c: DebateConclusion) -> dict[str, Any]:
    return {
        "id": c.id,
        "session_id": c.session_id,
        "reviewer_participant_id": c.reviewer_participant_id,
        "reviewer_label": c.reviewer_label,
        "summary": c.summary,
        "consensus": list(c.consensus or []),
        "disagreements": list(c.disagreements or []),
        "tradeoffs": list(c.tradeoffs or []),
        "risks": list(c.risks or []),
        "recommendation": dict(c.recommendation or {}),
        "tasks": list(c.tasks or []),
        "degraded": bool(c.degraded),
        "stop_reason": c.stop_reason,
        "created_at": c.created_at,
    }
