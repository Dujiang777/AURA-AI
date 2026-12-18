"""数据管理 API：备份 / 导出 / 清除。

安全边界：
- 导出为本地 JSON 文件（默认落 data_dir/exports），内容含全部业务表，不含系统凭据库密钥。
- 备份复制 SQLite 主库到 backups 目录（带时间戳），只读操作，不动原库。
- 清除是破坏性操作：先 dry-run 统计数量，确认后按域删除；凭据库与设置表不动。
"""

from __future__ import annotations

import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select

from ...core.config import get_settings
from ...storage.db import get_sessionmaker
from ...storage.models import (
    Approval,
    Conversation,
    DebateConclusion,
    DebateEvent,
    DebateMessage,
    DebateOpinion,
    DebateParticipant,
    DebateRevision,
    DebateRound,
    DebateSession,
    Document,
    DocumentChunk,
    Memory,
    Message,
    Task,
    TaskEvent,
    ToolCall,
)

router = APIRouter(prefix="/data", tags=["data"])

# 可清除的业务域 → (表, 过滤器工厂)。顺序即删除顺序（先子后父）。
CLEAR_DOMAINS = {
    "messages": "对话消息",
    "conversations": "对话",
    "task_events": "任务事件",
    "tool_calls": "工具调用审计",
    "approvals": "审批单",
    "tasks": "任务",
    "debates": "多模型讨论（全部子表）",
    "documents": "知识库文档与切片",
    "memories": "记忆",
}

_EXPORT_TABLES: list[tuple[str, Any]] = [
    ("conversations", Conversation),
    ("messages", Message),
    ("tasks", Task),
    ("task_events", TaskEvent),
    ("approvals", Approval),
    ("tool_calls", ToolCall),
    ("memories", Memory),
    ("documents", Document),
    ("document_chunks", DocumentChunk),
    ("debate_sessions", DebateSession),
    ("debate_participants", DebateParticipant),
    ("debate_rounds", DebateRound),
    ("debate_messages", DebateMessage),
    ("debate_opinions", DebateOpinion),
    ("debate_revisions", DebateRevision),
    ("debate_conclusions", DebateConclusion),
    ("debate_events", DebateEvent),
]


class ClearRequest(BaseModel):
    model_config = {"extra": "ignore"}

    domains: list[str] = Field(default_factory=list)
    confirm: bool = False


def _row_dict(obj: Any) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for col in obj.__table__.columns.keys():
        v = getattr(obj, col)
        if isinstance(v, (str, int, float, bool)) or v is None:
            out[col] = v
        else:
            out[col] = str(v) if not isinstance(v, (list, dict)) else v
    return out


@router.get("/overview")
async def overview() -> dict:
    """数据总览：各域行数 + 磁盘占用。"""
    counts: dict[str, int] = {}
    async with get_sessionmaker()() as session:
        for name, model in _EXPORT_TABLES:
            counts[name] = int((await session.execute(select(func.count()).select_from(model))).scalar_one())
    settings = get_settings()
    db_size = settings.db_path.stat().st_size if settings.db_path.exists() else 0
    backups_dir = settings.backups_dir
    backups = []
    if backups_dir.exists():
        for f in sorted(backups_dir.glob("*.db"), reverse=True)[:20]:
            backups.append({"name": f.name, "size_bytes": f.stat().st_size, "mtime": int(f.stat().st_mtime)})
    return {
        "counts": counts,
        "db_bytes": db_size,
        "data_dir": str(settings.data_dir),
        "backups": backups,
        "clear_domains": [{"key": k, "label": v} for k, v in CLEAR_DOMAINS.items()],
    }


@router.post("/backup")
async def create_backup() -> dict:
    """把主库复制到 backups 目录（带时间戳）。只读，不影响运行中的连接。"""
    settings = get_settings()
    settings.ensure_dirs()
    if not settings.db_path.exists():
        raise HTTPException(status_code=404, detail="数据库文件不存在")
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = settings.backups_dir / f"aura-{stamp}.db"
    n = 1
    while dest.exists():
        dest = settings.backups_dir / f"aura-{stamp}-{n}.db"
        n += 1
    shutil.copy2(settings.db_path, dest)
    return {"backup": {"name": dest.name, "size_bytes": dest.stat().st_size, "path": str(dest)}}


@router.post("/export")
async def export_data(filename: str | None = Query(default=None, max_length=120)) -> dict:
    """全量导出为 JSON（数据落 data_dir/exports，返回路径与条数）。"""
    settings = get_settings()
    settings.ensure_dirs()
    payload: dict[str, Any] = {"exported_at": datetime.now().isoformat(timespec="seconds"), "version": settings.version}
    total = 0
    async with get_sessionmaker()() as session:
        for name, model in _EXPORT_TABLES:
            rows = (await session.execute(select(model))).scalars().all()
            payload[name] = [_row_dict(r) for r in rows]
            total += len(rows)
    exports_dir = settings.data_dir / "exports"
    exports_dir.mkdir(parents=True, exist_ok=True)
    safe = (filename or f"aura-export-{datetime.now().strftime('%Y%m%d-%H%M%S')}.json").strip()
    safe = safe.replace("/", "_").replace("\\", "_")
    if not safe.endswith(".json"):
        safe += ".json"
    dest = exports_dir / safe
    dest.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return {"path": str(dest), "tables": {k: len(v) for k, v in payload.items() if isinstance(v, list)}, "total_rows": total}


@router.post("/clear")
async def clear_data(payload: ClearRequest) -> dict:
    """按域清除。confirm=false 只返回 dry-run 统计；confirm=true 才真正删除。"""
    unknown = [d for d in payload.domains if d not in CLEAR_DOMAINS]
    if unknown:
        raise HTTPException(status_code=400, detail=f"未知的清除域：{unknown}")
    if not payload.domains:
        raise HTTPException(status_code=400, detail="请至少选择一个清除域")

    async with get_sessionmaker()() as session:
        # dry-run 统计
        stats: dict[str, int] = {}
        if "messages" in payload.domains:
            stats["messages"] = int((await session.execute(select(func.count()).select_from(Message))).scalar_one())
        if "conversations" in payload.domains:
            stats["conversations"] = int((await session.execute(select(func.count()).select_from(Conversation))).scalar_one())
        if "task_events" in payload.domains:
            stats["task_events"] = int((await session.execute(select(func.count()).select_from(TaskEvent))).scalar_one())
        if "tool_calls" in payload.domains:
            stats["tool_calls"] = int((await session.execute(select(func.count()).select_from(ToolCall))).scalar_one())
        if "approvals" in payload.domains:
            stats["approvals"] = int((await session.execute(select(func.count()).select_from(Approval))).scalar_one())
        if "tasks" in payload.domains:
            stats["tasks"] = int((await session.execute(select(func.count()).select_from(Task))).scalar_one())
        if "debates" in payload.domains:
            stats["debates"] = int((await session.execute(select(func.count()).select_from(DebateSession))).scalar_one())
        if "documents" in payload.domains:
            stats["documents"] = int((await session.execute(select(func.count()).select_from(Document))).scalar_one())
            stats["document_chunks"] = int((await session.execute(select(func.count()).select_from(DocumentChunk))).scalar_one())
        if "memories" in payload.domains:
            stats["memories"] = int((await session.execute(select(func.count()).select_from(Memory))).scalar_one())

        if not payload.confirm:
            return {"confirmed": False, "dry_run": stats, "domains": payload.domains}

        # 真正删除：先子表后父表
        order: list[Any] = [
            DocumentChunk, Document,
            DebateEvent, DebateConclusion, DebateRevision, DebateOpinion,
            DebateMessage, DebateRound, DebateParticipant, DebateSession,
            ToolCall, Approval, TaskEvent, Task,
            Message, Conversation, Memory,
        ]
        # 按用户选择的域裁剪
        domain_tables: dict[str, set[str]] = {
            "messages": {"Message"},
            "conversations": {"Conversation"},
            "task_events": {"TaskEvent"},
            "tool_calls": {"ToolCall"},
            "approvals": {"Approval"},
            "tasks": {"Task"},
            "debates": {
                "DebateEvent", "DebateConclusion", "DebateRevision", "DebateOpinion",
                "DebateMessage", "DebateRound", "DebateParticipant", "DebateSession",
            },
            "documents": {"DocumentChunk", "Document"},
            "memories": {"Memory"},
        }
        allowed: set[str] = set()
        for d in payload.domains:
            allowed |= domain_tables[d]
        for model in order:
            if model.__name__ in allowed:
                await session.execute(delete(model))
        await session.commit()

    return {"confirmed": True, "cleared": stats, "domains": payload.domains}
