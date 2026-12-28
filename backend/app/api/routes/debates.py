"""多模型讨论接口：发起讨论、事件流（SSE，带 seq 可续传）、暂停 / 继续 / 取消 / 提前结束、
失败模型重试、移出参与者、历史与导出、删除。

安全边界：
- 所有接口位于全局 Bearer 令牌校验之后；讨论参数（轮数 / 预算 / 超时 / 费用）由本机用户设定并做硬上限裁剪。
- 模型输出只作为「内容」落库（DebateMessage / DebateOpinion / DebateRevision）；
  讨论状态、成本、结论字段全部由后端代码写入，模型输出中的控制字段在归一化阶段丢弃。
- 不向参与者发送任何凭据或未公开的会话历史；只交换用户目标与各模型公开方案。
"""

from __future__ import annotations

import asyncio
import json
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from ...core.config import get_settings
from ...debate.engine import (
    ACTIVE_DEBATE_STATUSES,
    TERMINAL_DEBATE_STATUSES,
    cancel_debate,
    default_debate_options,
    finish_debate,
    normalize_debate_options,
    pause_debate,
    resume_debate,
    runner_of,
    start_debate,
)
from ...debate.events import DEBATE_SSE_END_STATUSES, debate_event_dict, emit_debate_event
from ...debate.normalize import conclusion_markdown
from ...debate.prompts import STAGE_LABELS
from ...debate.serialize import (
    conclusion_dict,
    message_dict,
    opinion_dict,
    participant_dict,
    revision_dict,
    session_dict,
)
from ...models.base import ModelError
from ...models.registry import resolve_target
from ...storage.db import get_sessionmaker
from ...storage.models import (
    Conversation,
    DebateConclusion,
    DebateEvent,
    DebateMessage,
    DebateOpinion,
    DebateParticipant,
    DebateRevision,
    DebateSession,
    Message,
    ModelProvider,
    new_id,
    now_ms,
)
from ..sse import SSE_HEADERS, sse_event
from .conversations import DEFAULT_TITLE, _auto_title

router = APIRouter(prefix="/debates", tags=["debates"])


# --------------------------------------------------------------------------- 请求体


class DebateParticipantIn(BaseModel):
    provider_id: str = Field(min_length=1, max_length=32)
    model: str | None = Field(default=None, max_length=120)


class DebateCreate(BaseModel):
    strategy: Literal["general", "decision", "risk", "writing", "sides", "experts", "blind", "tournament", "redblue", "ideas", "vote"] = "general"
    goal: str = Field(min_length=1, max_length=4000)
    participants: list[DebateParticipantIn] = Field(min_length=1, max_length=8)
    conversation_id: str | None = None
    rounds: int | None = Field(default=None, ge=1, le=3)
    token_budget: int | None = Field(default=None, ge=400, le=400_000)
    timeout_seconds: int | None = Field(default=None, ge=10, le=1800)
    cost_budget: float | None = Field(default=None, ge=0, le=100_000)
    reviewer_index: int | None = Field(default=None, ge=0, le=7)


class ParticipantAction(BaseModel):
    reason: str = Field(default="", max_length=200)


# --------------------------------------------------------------------------- 工具函数


async def _load_session(session_id: str) -> DebateSession:
    async with get_sessionmaker()() as session:
        row = await session.get(DebateSession, session_id)
        if row is None:
            raise HTTPException(status_code=404, detail="讨论会话不存在")
        return row


async def _detail(session_id: str) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        sess = await session.get(DebateSession, session_id)
        if sess is None:
            raise HTTPException(status_code=404, detail="讨论会话不存在")
        participants = (
            await session.execute(
                select(DebateParticipant)
                .where(DebateParticipant.session_id == session_id)
                .order_by(DebateParticipant.position.asc())
            )
        ).scalars().all()
        messages = (
            await session.execute(
                select(DebateMessage).where(DebateMessage.session_id == session_id).order_by(DebateMessage.seq.asc())
            )
        ).scalars().all()
        opinions = (
            await session.execute(
                select(DebateOpinion)
                .where(DebateOpinion.session_id == session_id)
                .order_by(DebateOpinion.created_at.asc())
            )
        ).scalars().all()
        revisions = (
            await session.execute(
                select(DebateRevision)
                .where(DebateRevision.session_id == session_id)
                .order_by(DebateRevision.created_at.asc())
            )
        ).scalars().all()
        concl = (
            await session.execute(select(DebateConclusion).where(DebateConclusion.session_id == session_id))
        ).scalar_one_or_none()
        conclusion = conclusion_dict(concl) if concl is not None else sess.conclusion
        return {
            "session": session_dict(sess),
            "participants": [participant_dict(p) for p in participants],
            "messages": [message_dict(m, participants=participants) for m in messages],
            "opinions": [opinion_dict(o) for o in opinions],
            "revisions": [revision_dict(r) for r in revisions],
            "conclusion": conclusion,
        }


def _initial_cost(opts: dict[str, Any]) -> dict[str, Any]:
    return {
        "tokens_used": 0,
        "prompt_tokens": 0,
        "completion_tokens": 0,
        "model_calls": 0,
        "cost": 0.0,
        "cost_budget": opts["cost_budget"],
        "currency": "",
        "pricing_configured": False,
        "budget": opts["token_budget"],
        "rounds": opts["rounds"],
    }


def _export_markdown(detail: dict[str, Any]) -> str:
    s = detail["session"]
    parts: list[str] = [
        f"# AURA AI 多模型讨论记录\n\n**目标**：{s['goal']}\n\n"
        f"- 状态：{s['status']}　轮数：{s['rounds']}　模型数：{len(detail['participants'])}　"
        f"Token：{s['cost'].get('tokens_used', 0)}　费用：{s['cost'].get('cost', 0)} {s['cost'].get('currency', '')}",
        "## 参与模型\n"
        + "\n".join(
            f"- P{i + 1} · {p['display_name']}（{p['provider_name']} / {p['model']}）— {p['status']}"
            for i, p in enumerate(detail["participants"])
        ),
    ]
    labels = {p["id"]: p["display_name"] for p in detail["participants"]}
    for stage in ("independent", "cross_review", "revise", "review"):
        msgs = [m for m in detail["messages"] if m["stage"] == stage]
        if not msgs:
            continue
        parts.append(f"## {STAGE_LABELS.get(stage, stage)}")
        for m in msgs:
            parts.append(
                f"### 第 {m['round']} 轮 · {labels.get(m['participant_id'], m['participant_label'])}\n\n{m['content']}"
            )
    if detail["opinions"]:
        parts.append("## 不同意见")
        for op in detail["opinions"]:
            state = {True: "已接受", False: "已拒绝", None: "未回应"}.get(op["accepted"], "未回应")
            parts.append(
                f"- {op['from_label']} → {op['target_label']}（{op['kind']}，{op['severity']}）：{op['claim']}"
                f"　理由：{op['rationale']}　处理：{state}{'：' + op['response'] if op['response'] else ''}"
            )
    if detail["revisions"]:
        parts.append("## 方案修改")
        for r in detail["revisions"]:
            parts.append(
                f"### {r['participant_label']}（第 {r['round']} 轮）\n\n"
                f"修改说明：{r['change_summary'] or '（无）'}；接受 {len(r['accepted'])} 条，拒绝 {len(r['rejected'])} 条\n\n"
                f"**修改前**\n\n{r['original_content']}\n\n**修改后**\n\n{r['revised_content']}"
            )
    concl = detail.get("conclusion")
    if concl:
        parts.append("## 最终结论")
        parts.append(conclusion_markdown(concl))
    return "\n\n".join(parts).strip() + "\n"


# --------------------------------------------------------------------------- 列表 / 详情


@router.get("")
async def list_debates(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    conversation_id: str | None = Query(default=None, max_length=32),
) -> dict:
    async with get_sessionmaker()() as session:
        stmt = select(DebateSession)
        count_stmt = select(func.count()).select_from(DebateSession)
        if conversation_id:
            stmt = stmt.where(DebateSession.conversation_id == conversation_id)
            count_stmt = count_stmt.where(DebateSession.conversation_id == conversation_id)
        rows = (
            await session.execute(stmt.order_by(DebateSession.created_at.desc()).limit(limit).offset(offset))
        ).scalars().all()
        total = (await session.execute(count_stmt)).scalar_one()
        ids = [r.id for r in rows]
        participants = (
            await session.execute(
                select(DebateParticipant)
                .where(DebateParticipant.session_id.in_(ids))
                .order_by(DebateParticipant.position.asc())
            )
        ).scalars().all() if ids else []
        grouped: dict[str, list[dict[str, Any]]] = {}
        for p in participants:
            grouped.setdefault(p.session_id, []).append(participant_dict(p))
        return {
            "debates": [
                {**session_dict(r), "participants": grouped.get(r.id, [])} for r in rows
            ],
            "total": int(total),
        }


@router.get("/{session_id}")
async def get_debate(session_id: str) -> dict:
    return await _detail(session_id)


# --------------------------------------------------------------------------- 发起讨论


@router.post("", status_code=201)
async def create_debate(payload: DebateCreate) -> dict:
    if payload.strategy in {"sides", "blind", "redblue", "vote", "tournament"} and len(payload.participants) < 2:
        raise HTTPException(400, "该模式至少需要两个不同模型")
    goal = payload.goal.strip()
    if not goal:
        raise HTTPException(status_code=400, detail="讨论目标不能为空")
    settings = get_settings()
    if len(payload.participants) > settings.debate_max_participants:
        raise HTTPException(status_code=400, detail=f"最多支持 {settings.debate_max_participants} 个模型参与讨论")
    if payload.rounds is not None and payload.rounds > settings.debate_max_rounds:
        raise HTTPException(status_code=400, detail=f"讨论轮数上限为 {settings.debate_max_rounds}")
    if payload.reviewer_index is not None and payload.reviewer_index >= len(payload.participants):
        raise HTTPException(status_code=400, detail="评审模型编号超出参与模型范围")

    opts = normalize_debate_options(
        {
            "strategy": payload.strategy,
            "rounds": payload.rounds,
            "token_budget": payload.token_budget,
            "timeout_seconds": payload.timeout_seconds,
            "cost_budget": payload.cost_budget,
        }
    )

    async with get_sessionmaker()() as session:
        resolved: list[dict[str, Any]] = []
        seen: set[tuple[str, str]] = set()
        for item in payload.participants:
            provider = await session.get(ModelProvider, item.provider_id)
            if provider is None:
                raise HTTPException(status_code=404, detail="参与讨论的模型服务不存在，请先在模型中心配置")
            if not provider.enabled:
                raise HTTPException(status_code=400, detail=f"模型服务「{provider.name}」已停用，请先启用")
            model_name = (item.model or "").strip() or provider.default_model.strip()
            if not model_name:
                raise HTTPException(status_code=400, detail=f"「{provider.name}」没有指定模型，请填写模型名称")
            key = (provider.id, model_name)
            if key in seen:
                raise HTTPException(status_code=400, detail=f"参与模型重复：{provider.name} / {model_name}")
            seen.add(key)
            try:
                await resolve_target(session, provider_id=provider.id, model=model_name)
            except ModelError as exc:
                raise HTTPException(status_code=400, detail=exc.message) from exc
            resolved.append(
                {
                    "provider_id": provider.id,
                    "provider_name": provider.name,
                    "vendor": provider.vendor or "",
                    "model": model_name,
                }
            )

        # 显示名去重：同名模型追加序号
        name_counts: dict[str, int] = {}
        for item in resolved:
            base = item["model"]
            count = name_counts.get(base, 0) + 1
            name_counts[base] = count
            item["display_name"] = base if count == 1 else f"{base} #{count}"

        if payload.conversation_id:
            conv = await session.get(Conversation, payload.conversation_id)
            if conv is None:
                raise HTTPException(status_code=404, detail="对话不存在")
            existing = (
                await session.execute(
                    select(DebateSession).where(DebateSession.conversation_id == conv.id).limit(1)
                )
            ).scalar_one_or_none()
            if existing is not None:
                raise HTTPException(status_code=409, detail="该会话已有一个讨论，请新建对话后再发起")
            conv.mode = "debate"
            conv.model_provider_id = resolved[0]["provider_id"]
            conv.model_name = resolved[0]["model"]
            if conv.title in {"", DEFAULT_TITLE}:
                conv.title = _auto_title(goal)
            created = now_ms()
            conv.updated_at = created
            session.add(
                Message(
                    id=new_id(),
                    conversation_id=conv.id,
                    role="user",
                    content=goal,
                    content_type="text",
                    created_at=created,
                    updated_at=created,
                )
            )
            conversation_id = conv.id
        else:
            conv = Conversation(
                id=new_id(),
                title=_auto_title(goal),
                mode="debate",
                model_provider_id=resolved[0]["provider_id"],
                model_name=resolved[0]["model"],
            )
            session.add(conv)
            await session.flush()
            created = now_ms()
            session.add(
                Message(
                    id=new_id(),
                    conversation_id=conv.id,
                    role="user",
                    content=goal,
                    content_type="text",
                    created_at=created,
                    updated_at=created,
                )
            )
            conversation_id = conv.id

        session_id = new_id()
        sessions_row = DebateSession(
            id=session_id,
            conversation_id=conversation_id,
            goal=goal,
            status="queued",
            stage="",
            round_no=0,
            rounds=int(opts["rounds"]),
            options=dict(opts),
            conclusion=None,
            cost=_initial_cost(opts),
            error="",
        )
        session.add(sessions_row)
        await session.flush()

        participants: list[DebateParticipant] = []
        for idx, item in enumerate(resolved):
            p = DebateParticipant(
                id=new_id(),
                session_id=session_id,
                position=idx,
                provider_id=item["provider_id"],
                provider_name=item["provider_name"],
                vendor=item["vendor"],
                model=item["model"],
                display_name=item["display_name"],
                status="queued",
                stage="",
                round_no=0,
                last_stage="",
            )
            session.add(p)
            participants.append(p)
        await session.flush()

        if payload.reviewer_index is not None:
            opts["reviewer_participant_id"] = participants[payload.reviewer_index].id
            sessions_row.options = dict(opts)

        await session.commit()
        await session.refresh(sessions_row)
        participant_payload = [participant_dict(p) for p in participants]
        session_payload = session_dict(sessions_row)
        conv_summary = {
            "id": conv.id,
            "title": conv.title,
            "mode": conv.mode,
            "model_provider_id": conv.model_provider_id,
            "model_name": conv.model_name,
            "pinned": bool(conv.pinned),
            "created_at": conv.created_at,
            "updated_at": conv.updated_at,
        }

    await emit_debate_event(
        session_id,
        "debate.created",
        {"session": session_payload, "participants": participant_payload, "options": opts},
    )
    start_debate(session_id, opts)
    return {"session": session_payload, "participants": participant_payload, "conversation": conv_summary}


# --------------------------------------------------------------------------- 控制


class Intervention(BaseModel):
    text: str = Field(min_length=1, max_length=800)


@router.post("/{session_id}/intervene")
async def intervene(session_id: str, body: Intervention, request: Request) -> dict:
    from ...debate.events import exclusive
    from .accounts import restricted_projects

    text = body.text.strip()
    if not text:
        raise HTTPException(400, "补充内容不能为空")
    denied = restricted_projects(request)
    async with exclusive(), get_sessionmaker()() as session:
        row = await session.get(DebateSession, session_id)
        if row is None:
            raise HTTPException(404, "讨论不存在")
        conv = await session.get(Conversation, row.conversation_id) if row.conversation_id else None
        if conv and conv.project_id in denied:
            raise HTTPException(403, "没有该项目的权限")
        if row.status not in {"queued","running","paused"} or row.stage == "review":
            raise HTTPException(409, "本次讨论已进入定稿或已结束")
        notes = list(row.options.get("notes", []))
        if len(notes) >= 6:
            raise HTTPException(409, "每次讨论最多补充 6 条")
        notes.append({"text": text, "at": now_ms(), "stage": row.stage, "round": row.round_no})
        row.options = {**row.options, "notes": notes}
        await session.commit()
    await emit_debate_event(session_id, "debate.intervention", {"count": len(notes)})
    return {"notes": notes}


@router.post("/{session_id}/pause")
async def pause(session_id: str) -> dict:
    sess = await _load_session(session_id)
    if sess.status not in {"queued", "running"}:
        raise HTTPException(status_code=409, detail="只有进行中的讨论可以暂停")
    if not pause_debate(session_id):
        raise HTTPException(status_code=409, detail="讨论当前没有在运行")
    sess = await _load_session(session_id)
    return {"session": session_dict(sess)}


@router.post("/{session_id}/resume")
async def resume(session_id: str) -> dict:
    sess = await _load_session(session_id)
    if sess.status not in {"queued", "running", "paused"}:
        raise HTTPException(status_code=409, detail="只有已暂停或进行中的讨论可以继续")
    if not resume_debate(session_id):
        raise HTTPException(status_code=409, detail="讨论当前没有在运行")
    sess = await _load_session(session_id)
    return {"session": session_dict(sess)}


@router.post("/{session_id}/finish")
async def finish(session_id: str) -> dict:
    """提前结束：停止发起新阶段，直接进入（降级）评审。"""
    sess = await _load_session(session_id)
    if sess.status not in ACTIVE_DEBATE_STATUSES:
        raise HTTPException(status_code=409, detail="只有进行中的讨论可以提前结束")
    if not finish_debate(session_id):
        raise HTTPException(status_code=409, detail="讨论当前没有在运行")
    await emit_debate_event(session_id, "debate.finish_requested", {"status": sess.status})
    sess = await _load_session(session_id)
    return {"session": session_dict(sess)}


@router.post("/{session_id}/cancel")
async def cancel(session_id: str) -> dict:
    sess = await _load_session(session_id)
    if sess.status not in ACTIVE_DEBATE_STATUSES:
        raise HTTPException(status_code=409, detail="只有进行中的讨论可以取消")
    runner = runner_of(session_id)
    if not cancel_debate(session_id):
        raise HTTPException(status_code=409, detail="讨论当前没有在运行")
    if runner is not None:
        try:
            await asyncio.wait_for(asyncio.shield(runner), timeout=3.0)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            pass
    sess = await _load_session(session_id)
    return {"session": session_dict(sess)}


# --------------------------------------------------------------------------- 参与者操作


@router.post("/{session_id}/participants/{participant_id}/retry")
async def retry_participant(session_id: str, participant_id: str) -> dict:
    """重试失败模型：状态回到 queued，引擎在当前阶段（或下一阶段）重新调用它。"""
    async with get_sessionmaker()() as session:
        sess = await session.get(DebateSession, session_id)
        if sess is None:
            raise HTTPException(status_code=404, detail="讨论会话不存在")
        if sess.status not in {"running", "paused"}:
            raise HTTPException(status_code=409, detail="讨论已结束，无法重试失败模型；请重新发起讨论")
        p = await session.get(DebateParticipant, participant_id)
        if p is None or p.session_id != session_id:
            raise HTTPException(status_code=404, detail="参与模型不存在")
        if p.status != "failed":
            raise HTTPException(status_code=409, detail="只有失败的模型可以重试")
        p.status = "queued"
        p.error = ""
        p.updated_at = now_ms()
        await session.commit()
        await session.refresh(p)
        data = participant_dict(p)
    await emit_debate_event(session_id, "participant.retried", {"participant_id": participant_id, "status": "queued"})
    await emit_debate_event(
        session_id,
        "participant.status",
        {"participant_id": participant_id, "status": "queued", "stage": data["stage"], "round": data["round"]},
    )
    return {"participant": data}


@router.delete("/{session_id}/participants/{participant_id}")
async def remove_participant(session_id: str, participant_id: str) -> dict:
    """把某个模型移出当前讨论：后续阶段不再调用它，已有产出保留。"""
    async with get_sessionmaker()() as session:
        sess = await session.get(DebateSession, session_id)
        if sess is None:
            raise HTTPException(status_code=404, detail="讨论会话不存在")
        if sess.status in TERMINAL_DEBATE_STATUSES:
            raise HTTPException(status_code=409, detail="讨论已结束，无法移出模型")
        p = await session.get(DebateParticipant, participant_id)
        if p is None or p.session_id != session_id:
            raise HTTPException(status_code=404, detail="参与模型不存在")
        if p.status == "removed":
            raise HTTPException(status_code=409, detail="该模型已移出讨论")
        p.status = "removed"
        p.error = ""
        p.updated_at = now_ms()
        await session.commit()
        await session.refresh(p)
        data = participant_dict(p)
    await emit_debate_event(session_id, "participant.removed", {"participant_id": participant_id})
    await emit_debate_event(
        session_id,
        "participant.status",
        {"participant_id": participant_id, "status": "removed", "stage": data["stage"], "round": data["round"]},
    )
    return {"participant": data}


# --------------------------------------------------------------------------- 导出 / 删除


@router.get("/{session_id}/export")
async def export_debate(session_id: str, format: str = Query(default="markdown", pattern="^(markdown|json)$")) -> dict:
    detail = await _detail(session_id)
    if format == "json":
        content = json.dumps(detail, ensure_ascii=False, indent=2)
        return {"format": "json", "filename": f"debate-{session_id}.json", "content": content}
    return {"format": "markdown", "filename": f"debate-{session_id}.md", "content": _export_markdown(detail)}


@router.delete("/{session_id}")
async def delete_debate(session_id: str) -> dict:
    async with get_sessionmaker()() as session:
        sess = await session.get(DebateSession, session_id)
        if sess is None:
            raise HTTPException(status_code=404, detail="讨论会话不存在")
        conversation_id = sess.conversation_id
        status = sess.status
    if status in ACTIVE_DEBATE_STATUSES:
        runner = runner_of(session_id)
        cancel_debate(session_id)
        if runner is not None:
            try:
                await asyncio.wait_for(asyncio.shield(runner), timeout=3.0)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                pass
    async with get_sessionmaker()() as session:
        sess = await session.get(DebateSession, session_id)
        if sess is not None:
            await session.delete(sess)
        if conversation_id:
            conv = await session.get(Conversation, conversation_id)
            if conv is not None:
                await session.delete(conv)
        await session.commit()
    return {"ok": True}


# --------------------------------------------------------------------------- 事件流（SSE，可续传）


@router.get("/{session_id}/events")
async def debate_events(
    session_id: str,
    request: Request,
    after: int = Query(default=0, ge=0),
) -> StreamingResponse:
    await _load_session(session_id)
    start_after = int(after)
    last_event_id = request.headers.get("last-event-id")
    if last_event_id and last_event_id.strip().isdigit():
        start_after = max(start_after, int(last_event_id.strip()))

    async def gen():
        cursor = start_after
        while True:
            if await request.is_disconnected():
                break
            async with get_sessionmaker()() as session:
                rows = (
                    await session.execute(
                        select(DebateEvent)
                        .where(DebateEvent.session_id == session_id, DebateEvent.seq > cursor)
                        .order_by(DebateEvent.seq.asc())
                        .limit(200)
                    )
                ).scalars().all()
                sess = await session.get(DebateSession, session_id)
                status = sess.status if sess is not None else "failed"
            for row in rows:
                cursor = row.seq
                yield sse_event(debate_event_dict(row), row.seq)
            if status in DEBATE_SSE_END_STATUSES and not rows:
                break
            await asyncio.sleep(0.12)

    return StreamingResponse(gen(), media_type="text/event-stream; charset=utf-8", headers=dict(SSE_HEADERS))
