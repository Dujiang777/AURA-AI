"""对话接口：会话管理 + SSE 流式对话。

事件协议（每条 SSE 的 data 为一个 JSON 对象）：
    {"type":"start","conversation":{...},"user_message":{...}|null,"assistant_message_id":"...","provider_id":"...","provider_name":"...","model":"...","regenerated_from":"..."|null}
    {"type":"delta","text":"增量文本"}
    {"type":"done","message":{...},"conversation":{...},"usage":{"prompt_tokens":0,"completion_tokens":0},"finish_reason":"stop"}
    {"type":"error","code":"...","message":"...","partial_message":{...}|null}

停止生成：前端中止请求（AbortController）→ 服务器感知断开 → 取消上游模型调用，并把已生成的部分保存为 assistant 消息。
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...models.adapters import stream_chat
from ...models.base import ChatTarget, ChatTurn, ModelError
from ...models.registry import resolve_target
from ...models.routing import verify_lock
from ...storage.db import get_sessionmaker
from ...orchestration.serialize import approval_dict, task_dict
from ...storage.models import Base, Approval, Conversation, Message, Task, new_id, now_ms
from ..sse import SSE_HEADERS, sse_event
from .accounts import project_guard

logger = logging.getLogger("aura.chat")

router = APIRouter(prefix="/conversations", tags=["conversations"])

DEFAULT_TITLE = "新对话"
HISTORY_LIMIT = 40
MAX_TURN_CHARS = 24000


# --------------------------------------------------------------------------- 序列化


def _conv_dict(c: Conversation) -> dict:
    return {
        "id": c.id,
        "title": c.title,
        "mode": c.mode,
        "model_provider_id": c.model_provider_id,
        "model_name": c.model_name,
        "pinned": bool(c.pinned),
        "workspace_dir": c.workspace_dir or "",
        "created_at": c.created_at,
        "updated_at": c.updated_at,
    }


def _msg_dict(m: Message) -> dict:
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


def _http_from_model_error(exc: ModelError) -> HTTPException:
    status = 404 if exc.code in {"provider_not_found"} else 400
    return HTTPException(status_code=status, detail=exc.message)


def _auto_title(content: str) -> str:
    one_line = re.sub(r"\s+", " ", content).strip()
    if not one_line:
        return DEFAULT_TITLE
    return one_line[:24] + ("…" if len(one_line) > 24 else "")


def _to_turns(messages: list[Message]) -> list[ChatTurn]:
    """把数据库消息转换为模型输入：仅 user / assistant，限制轮数与单条长度。"""
    turns: list[ChatTurn] = []
    for m in messages:
        if m.role not in {"user", "assistant"}:
            continue
        content = (m.content or "").strip()
        if not content:
            continue
        if len(content) > MAX_TURN_CHARS:
            content = content[-MAX_TURN_CHARS:]
        turns.append(ChatTurn(m.role, content))
    return turns[-HISTORY_LIMIT:]


async def _history(session: AsyncSession, conversation_id: str) -> list[Message]:
    rows = (
        await session.execute(
            select(Message)
            .where(Message.conversation_id == conversation_id)
            .order_by(Message.created_at.asc(), Message.id.asc())
        )
    ).scalars().all()
    return list(rows)


async def _persist_assistant(
    *,
    conversation_id: str,
    assistant_id: str,
    content: str,
    token_in: int,
    token_out: int,
    parent_id: str | None,
) -> tuple[dict, dict]:
    """写入 assistant 消息并刷新会话时间；独立会话，确保请求被取消时也能落库。"""
    created = now_ms()
    async with get_sessionmaker()() as session:
        msg = Message(
            id=assistant_id,
            conversation_id=conversation_id,
            parent_id=parent_id,
            role="assistant",
            content=content,
            content_type="markdown",
            token_in=max(0, int(token_in)),
            token_out=max(0, int(token_out)),
            created_at=created,
            updated_at=created,
        )
        session.add(msg)
        conv = await session.get(Conversation, conversation_id)
        if conv is None:
            raise RuntimeError("会话在生成过程中被删除")
        conv.updated_at = created
        await session.commit()
        await session.refresh(msg)
        await session.refresh(conv)
        return _msg_dict(msg), _conv_dict(conv)


async def _summary(session: AsyncSession, conv: Conversation) -> dict:
    count = (
        await session.execute(
            select(func.count()).select_from(Message).where(Message.conversation_id == conv.id)
        )
    ).scalar_one()
    last = (
        await session.execute(
            select(Message)
            .where(Message.conversation_id == conv.id)
            .order_by(Message.created_at.desc(), Message.updated_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    preview = ""
    if last is not None:
        preview = _preview_text(last.content or "")
    data = _conv_dict(conv)
    data.update(message_count=int(count), last_message_preview=preview, last_message_role=last.role if last else "")
    return data


def _preview_text(content: str) -> str:
    """会话列表预览：抹掉 Markdown 记号（讨论室发言大量使用粗体 / 标题 / 列表），只保留纯文本片段。"""
    text = re.sub(r"```[A-Za-z0-9_+-]*", " ", content)
    text = re.sub(r"!?\[([^\]]*)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)", " ", text, flags=re.MULTILINE)
    text = text.replace("**", "").replace("__", "").replace("`", "")
    return re.sub(r"\s+", " ", text).strip()[:140]


async def _load_conversation(session: AsyncSession, conversation_id: str, denied: set) -> Conversation:
    conv = await session.get(Conversation, conversation_id)
    if conv is None or conv.project_id in denied:
        raise HTTPException(status_code=404, detail="对话不存在或无权访问")
    return conv


# --------------------------------------------------------------------------- 请求体


class ConversationCreate(BaseModel):
    route_lock: str | None = Field(default=None, pattern="^[a-f0-9]{64}$")
    title: str | None = Field(default=None, max_length=200)
    provider_id: str | None = None
    model: str | None = Field(default=None, max_length=120)


class ConversationUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    pinned: bool | None = None
    provider_id: str | None = None
    model: str | None = Field(default=None, max_length=120)
    # 会话级工作区：绝对路径；传空字符串恢复全局默认工作区
    workspace_dir: str | None = Field(default=None, max_length=400)


class MessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=32000)


class RegenerateRequest(BaseModel):
    message_id: str | None = None


# --------------------------------------------------------------------------- 流式核心


async def _event_stream(
    *,
    conversation_id: str,
    target: ChatTarget,
    turns: list[ChatTurn],
    assistant_id: str,
    conversation_snapshot: dict,
    user_message: dict | None,
    parent_id: str | None,
    regenerated_from: str | None,
) -> AsyncIterator[str]:
    parts: list[str] = []
    prompt_tokens = 0
    completion_tokens = 0
    finish_reason = ""
    saved = False
    seq = 0

    def ev(payload: dict) -> str:
        nonlocal seq
        seq += 1
        return sse_event(payload, seq)

    yield ev(
        {
            "type": "start",
            "conversation": conversation_snapshot,
            "user_message": user_message,
            "assistant_message_id": assistant_id,
            "provider_id": target.provider_id,
            "provider_name": target.provider_name,
            "model": target.model,
            "regenerated_from": regenerated_from,
        }
    )

    async def save_partial() -> dict | None:
        nonlocal saved
        text = "".join(parts)
        if not text.strip() or saved:
            return None
        try:
            msg, _conv = await asyncio.shield(
                _persist_assistant(
                    conversation_id=conversation_id,
                    assistant_id=assistant_id,
                    content=text,
                    token_in=prompt_tokens,
                    token_out=completion_tokens,
                    parent_id=parent_id,
                )
            )
            saved = True
            return msg
        except BaseException:  # 清理路径不再抛出，避免掩盖原始错误
            logger.warning("保存部分回复失败 conversation=%s", conversation_id, exc_info=True)
            return None

    try:
        async for chunk in stream_chat(target, turns, trace=("chat",conversation_id,None,"chat")):
            if chunk.type == "delta":
                if chunk.text:
                    parts.append(chunk.text)
                    yield ev({"type": "delta", "text": chunk.text})
            elif chunk.type == "usage":
                prompt_tokens = chunk.prompt_tokens
                completion_tokens = chunk.completion_tokens
            elif chunk.type == "done":
                finish_reason = chunk.finish_reason or finish_reason

        text = "".join(parts)
        message, conv = await _persist_assistant(
            conversation_id=conversation_id,
            assistant_id=assistant_id,
            content=text,
            token_in=prompt_tokens,
            token_out=completion_tokens,
            parent_id=parent_id,
        )
        saved = True
        yield ev(
            {
                "type": "done",
                "message": message,
                "conversation": conv,
                "usage": {"prompt_tokens": prompt_tokens, "completion_tokens": completion_tokens},
                "finish_reason": finish_reason or "stop",
            }
        )
    except ModelError as exc:
        partial = await save_partial()
        yield ev({"type": "error", "code": exc.code, "message": exc.message, "partial_message": partial})
    except (asyncio.CancelledError, GeneratorExit):
        # 客户端停止生成 / 断开连接：取消上游调用并保存部分文本
        await save_partial()
        raise
    except Exception:  # noqa: BLE001 - 任何异常都要转成 SSE error，不向客户端泄漏堆栈
        logger.exception("对话生成失败 conversation=%s", conversation_id)
        partial = await save_partial()
        yield ev(
            {
                "type": "error",
                "code": "unknown_error",
                "message": "生成回复时发生未知错误，请稍后重试",
                "partial_message": partial,
            }
        )


def _stream_response(
    *,
    conversation_id: str,
    target: ChatTarget,
    turns: list[ChatTurn],
    assistant_id: str,
    conversation_snapshot: dict,
    user_message: dict | None,
    parent_id: str | None,
    regenerated_from: str | None,
) -> StreamingResponse:
    gen = _event_stream(
        conversation_id=conversation_id,
        target=target,
        turns=turns,
        assistant_id=assistant_id,
        conversation_snapshot=conversation_snapshot,
        user_message=user_message,
        parent_id=parent_id,
        regenerated_from=regenerated_from,
    )
    return StreamingResponse(
        gen,
        media_type="text/event-stream; charset=utf-8",
        headers=dict(SSE_HEADERS),
    )


# --------------------------------------------------------------------------- 路由


async def conversation_page(
    session: AsyncSession, *, query: str, limit: int, offset: int, denied: set,
    content: bool = False, mode: str = "", pinned: bool = False,
    day_range: tuple[int, int] | None = None, by_message: bool = False,
) -> dict:
    """一条统计、一条分页查询。只在用户主动查找时匹配消息正文。"""
    filters = []
    if denied:
        filters.append(Conversation.project_id.is_(None) | Conversation.project_id.not_in(denied))
    if mode:
        filters.append(Conversation.mode == mode)
    if pinned:
        filters.append(Conversation.pinned.is_(True))
    messages = select(Message.id).where(Message.conversation_id == Conversation.id).correlate(Conversation)
    if day_range:
        start, end = day_range
        if by_message:
            messages = messages.where(
                Message.role != "system", Message.created_at >= start, Message.created_at < end
            )
            filters.append(messages.exists())
        else:
            filters.extend([Conversation.created_at >= start, Conversation.created_at < end])
    latest = messages.order_by(Message.created_at.desc(), Message.updated_at.desc(), Message.id.desc())
    preview = latest
    if query:
        title = Conversation.title.icontains(query, autoescape=True)
        if content:
            preview = latest.where(Message.role != "system", Message.content.icontains(query, autoescape=True))
            filters.append(title | preview.order_by(None).exists())
        else:
            filters.append(title)
    total = await session.scalar(select(func.count()).select_from(Conversation).where(*filters))
    count = messages.with_only_columns(func.count()).select_from(Message).scalar_subquery()
    last_id = latest.limit(1).scalar_subquery()
    if preview is not latest:
        last_id = func.coalesce(preview.limit(1).scalar_subquery(), last_id)
    stmt = (
        select(Conversation, count, Message.content, Message.role)
        .select_from(Conversation).outerjoin(Message, Message.id == last_id)
        .where(*filters)
        .order_by(Conversation.pinned.desc(), Conversation.updated_at.desc(), Conversation.id.desc())
        .offset(offset).limit(limit)
    )
    items = []
    for conv, size, text, role in await session.execute(stmt):
        text = text or ""
        pos = text.lower().find(query.lower()) if query and content else -1
        if pos > 42:
            text = "…" + text[pos - 42:]
        items.append(dict(_conv_dict(conv), message_count=size, last_message_role=role or "",
                          last_message_preview=_preview_text(text)))
    return {"conversations": items, "total": int(total or 0)}


@router.get("")
async def list_conversations(
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    denied: set = Depends(project_guard),
) -> dict:
    async with get_sessionmaker()() as session:
        return await conversation_page(session, query=q.strip(), limit=limit, offset=offset, denied=denied)


@router.post("", status_code=201)
async def create_conversation(payload: ConversationCreate) -> dict:
    async with get_sessionmaker()() as session:
        try:
            target = await resolve_target(session, provider_id=payload.provider_id, model=payload.model)
            verify_lock(target, payload.route_lock)
        except ModelError as exc:
            raise _http_from_model_error(exc) from exc
        title = (payload.title or "").strip() or DEFAULT_TITLE
        conv = Conversation(
            id=new_id(),
            title=title[:200],
            mode="chat",
            route_lock=payload.route_lock,
            model_provider_id=target.provider_id,
            model_name=target.model,
        )
        session.add(conv)
        await session.commit()
        await session.refresh(conv)
        data = await _summary(session, conv)
        return {"conversation": data, "provider_name": target.provider_name, "model": target.model}


@router.get("/{conversation_id}")
async def get_conversation(conversation_id: str, denied: set = Depends(project_guard)) -> dict:
    async with get_sessionmaker()() as session:
        conv = await _load_conversation(session, conversation_id, denied)
        messages = await _history(session, conversation_id)
        task_row = (
            await session.execute(
                select(Task).where(Task.conversation_id == conversation_id).order_by(Task.created_at.desc()).limit(1)
            )
        ).scalar_one_or_none()
        task_data = task_dict(task_row) if task_row is not None else None
        approval_data = None
        if task_row is not None:
            approval_id = (task_row.result or {}).get("approval_id")
            if approval_id:
                row = await session.get(Approval, str(approval_id))
                approval_data = approval_dict(row) if row is not None else None
        links = Base.metadata.tables["chat_branches"]
        parent = (await session.execute(
            select(Conversation.id, Conversation.title, Conversation.project_id, links.c.anchor)
            .join(links, links.c.origin == Conversation.id)
            .where(links.c.id == conversation_id)
        )).first()
        source = None
        if parent and parent.project_id not in denied:
            source = {"id": parent.id, "title": parent.title, "message": parent.anchor}
        return {
            "conversation": await _summary(session, conv),
            "origin": source,
            "messages": [_msg_dict(m) for m in messages],
            "task": task_data,
            "approval": approval_data,
        }


@router.patch("/{conversation_id}")
async def update_conversation(conversation_id: str, payload: ConversationUpdate, denied: set = Depends(project_guard)) -> dict:
    async with get_sessionmaker()() as session:
        conv = await _load_conversation(session, conversation_id, denied)

        if payload.title is not None:
            title = payload.title.strip()
            if not title:
                raise HTTPException(status_code=400, detail="标题不能为空")
            conv.title = title[:200]

        if payload.pinned is not None:
            conv.pinned = bool(payload.pinned)

        if payload.workspace_dir is not None:
            raw = payload.workspace_dir.strip()
            if not raw:
                conv.workspace_dir = None
            else:
                from ...security.paths import PathSecurityError, validate_workspace_choice

                try:
                    conv.workspace_dir = validate_workspace_choice(raw)
                except PathSecurityError as exc:
                    raise HTTPException(status_code=400, detail=str(exc)) from exc

        if payload.provider_id is not None or payload.model is not None:
            pid = payload.provider_id if payload.provider_id is not None else conv.model_provider_id
            model_arg = payload.model if payload.model is not None else (None if payload.provider_id else conv.model_name)
            try:
                target = await resolve_target(session, provider_id=pid, model=model_arg)
            except ModelError as exc:
                raise _http_from_model_error(exc) from exc
            conv.model_provider_id = target.provider_id
            conv.model_name = target.model
            conv.route_lock = None

        conv.updated_at = now_ms()
        await session.commit()
        await session.refresh(conv)
        return {"conversation": await _summary(session, conv)}


@router.delete("/{conversation_id}")
async def delete_conversation(conversation_id: str, denied: set = Depends(project_guard)) -> dict:
    async with get_sessionmaker()() as session:
        conv = await _load_conversation(session, conversation_id, denied)
        await session.delete(conv)
        await session.commit()
        return {"ok": True}


@router.post("/{conversation_id}/messages")
async def send_message(conversation_id: str, payload: MessageCreate, denied: set = Depends(project_guard)) -> StreamingResponse:
    content = payload.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="消息内容不能为空")

    async with get_sessionmaker()() as session:
        conv = await _load_conversation(session, conversation_id, denied)
        try:
            target = await resolve_target(
                session, provider_id=conv.model_provider_id, model=conv.model_name
            )
            verify_lock(target, conv.route_lock)
        except ModelError as exc:
            raise _http_from_model_error(exc) from exc

        created = now_ms()
        user_msg = Message(
            id=new_id(),
            conversation_id=conversation_id,
            role="user",
            content=content,
            content_type="text",
            created_at=created,
            updated_at=created,
        )
        session.add(user_msg)
        if conv.title in {"", DEFAULT_TITLE}:
            conv.title = _auto_title(content)
        if not conv.model_name:
            conv.model_name = target.model
        conv.updated_at = created
        await session.commit()
        await session.refresh(user_msg)
        await session.refresh(conv)

        messages = await _history(session, conversation_id)
        turns = _to_turns(messages)
        user_payload = _msg_dict(user_msg)
        conv_snapshot = await _summary(session, conv)

    return _stream_response(
        conversation_id=conversation_id,
        target=target,
        turns=turns,
        assistant_id=new_id(),
        conversation_snapshot=conv_snapshot,
        user_message=user_payload,
        parent_id=user_payload["id"],
        regenerated_from=None,
    )


@router.post("/{conversation_id}/regenerate")
async def regenerate(conversation_id: str, payload: RegenerateRequest | None = None, denied: set = Depends(project_guard)) -> StreamingResponse:
    body = payload or RegenerateRequest()
    async with get_sessionmaker()() as session:
        conv = await _load_conversation(session, conversation_id, denied)
        messages = await _history(session, conversation_id)
        if not messages:
            raise HTTPException(status_code=400, detail="当前对话还没有消息，无法重新生成")

        target_idx: int | None = None
        if body.message_id:
            for i, m in enumerate(messages):
                if m.id == body.message_id:
                    if m.role != "assistant":
                        raise HTTPException(status_code=400, detail="只能重新生成助手回复")
                    target_idx = i
                    break
            if target_idx is None:
                raise HTTPException(status_code=404, detail="找不到要重新生成的消息")
        else:
            for i in range(len(messages) - 1, -1, -1):
                if messages[i].role == "assistant":
                    target_idx = i
                    break

        user_idx: int | None = None
        removed: list[Message] = []
        removed_id: str | None = None

        if target_idx is None:
            # 末尾只有一条用户消息（例如上一次请求在生成前就失败了）：直接为它重新生成
            if messages[-1].role != "user":
                raise HTTPException(status_code=400, detail="没有可重新生成的助手回复")
            user_idx = len(messages) - 1
            kept = list(messages)
        else:
            for i in range(target_idx - 1, -1, -1):
                if messages[i].role == "user":
                    user_idx = i
                    break
            if user_idx is None:
                raise HTTPException(status_code=400, detail="找不到对应的用户提问，无法重新生成")
            removed = messages[target_idx:]
            removed_id = messages[target_idx].id
            kept = messages[:target_idx]

        try:
            target = await resolve_target(
                session, provider_id=conv.model_provider_id, model=conv.model_name
            )
            verify_lock(target, conv.route_lock)
        except ModelError as exc:
            raise _http_from_model_error(exc) from exc

        if removed:
            await session.execute(delete(Message).where(Message.id.in_([m.id for m in removed])))
            conv.updated_at = now_ms()
            await session.commit()
            await session.refresh(conv)

        turns = _to_turns(kept)
        conv_snapshot = await _summary(session, conv)
        parent_id = messages[user_idx].id

    return _stream_response(
        conversation_id=conversation_id,
        target=target,
        turns=turns,
        assistant_id=new_id(),
        conversation_snapshot=conv_snapshot,
        user_message=None,
        parent_id=parent_id,
        regenerated_from=removed_id,
    )
