"""数据管理 API：备份 / 导出 / 导入恢复 / 清除。

安全边界：
- 导出为本地 JSON 文件（默认落 data_dir/exports），内容含全部业务表，不含系统凭据库密钥。
- 导入恢复只接受导出格式的 JSON：先 dry-run 报告新增 / 冲突，确认后按表写入；已存在 id 一律跳过，不覆盖。
- 备份复制 SQLite 主库到 backups 目录（带时间戳），只读操作，不动原库。
- 清除是破坏性操作：先 dry-run 统计数量，确认后按域删除；凭据库与设置表不动。
"""

from __future__ import annotations

import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from .accounts import data_guard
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
    McpServer,
    Memory,
    Message,
    Task,
    TaskEvent,
    ToolCall,
)

router = APIRouter(prefix="/data", tags=["data"], dependencies=[Depends(data_guard)])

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
    "mcp_servers": "MCP 服务器配置",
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
    ("mcp_servers", McpServer),
]


class ImportRequest(BaseModel):
    model_config = {"extra": "ignore"}

    payload: dict[str, Any] | None = None
    filename: str | None = Field(default=None, max_length=200)  # exports 目录内的文件名（不接受任意路径）
    confirm: bool = False


MAX_IMPORT_ROWS = 200_000


def _load_import_payload(payload: dict[str, Any] | None, filename: str | None) -> dict[str, Any]:
    if payload is not None:
        return payload
    if not filename:
        raise HTTPException(status_code=400, detail="请提供 payload 或 exports 目录内的 filename")
    safe = filename.replace("/", "_").replace("\\", "_").strip()
    if not safe or safe != Path(safe).name:
        raise HTTPException(status_code=400, detail="文件名不合法")
    if not safe.endswith(".json"):
        safe += ".json"
    settings = get_settings()
    path = settings.data_dir / "exports" / safe
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"导出文件不存在：exports/{safe}")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail=f"导出文件解析失败：{exc}") from exc


async def _plan_import(session, payload: dict[str, Any]) -> dict[str, Any]:
    """dry-run：逐表统计新增 / 冲突 / 非法行；严格拒绝未知表。"""
    tables: dict[str, list[dict[str, Any]]] = {}
    unknown: list[str] = []
    for key, val in payload.items():
        if key in {"exported_at", "version"}:
            continue
        if not isinstance(val, list):
            continue
        if key not in dict(_EXPORT_TABLES):
            unknown.append(key)
            continue
        tables[key] = val
    if unknown:
        raise HTTPException(status_code=400, detail=f"导出文件包含未知的表：{unknown}")
    if not tables:
        raise HTTPException(status_code=400, detail="导出文件里没有可导入的表")

    total_rows = sum(len(v) for v in tables.values())
    if total_rows > MAX_IMPORT_ROWS:
        raise HTTPException(status_code=400, detail=f"导入行数超过上限 {MAX_IMPORT_ROWS}")

    plan: dict[str, Any] = {}
    for name, model in _EXPORT_TABLES:
        if name not in tables:
            continue
        rows = tables[name]
        cols = set(model.__table__.columns.keys())
        insert = 0
        skip_existing = 0
        invalid = 0
        existing_ids: set[str] = set()
        id_rows = [r for r in rows if isinstance(r, dict) and r.get("id")]
        if id_rows:
            ids = [str(r["id"]) for r in id_rows]
            found = (
                await session.execute(select(model.id).where(model.id.in_(ids)))
            ).scalars().all()
            existing_ids = set(found)
        prepared: list[dict[str, Any]] = []
        for r in rows:
            if not isinstance(r, dict) or not r.get("id"):
                invalid += 1
                continue
            if str(r["id"]) in existing_ids:
                skip_existing += 1
                continue
            prepared.append({k: v for k, v in r.items() if k in cols})
            insert += 1
        plan[name] = {
            "total": len(rows),
            "insert": insert,
            "skip_existing": skip_existing,
            "invalid": invalid,
            "_prepared": prepared,
        }
    return plan


@router.post("/import")
async def import_data(payload: ImportRequest) -> dict:
    """导入导出 JSON 恢复数据。confirm=false 只返回 dry-run；confirm=true 才写库。已存在 id 跳过，不覆盖。"""
    raw = _load_import_payload(payload.payload, payload.filename)
    async with get_sessionmaker()() as session:
        plan = await _plan_import(session, raw)
        stats = {k: {kk: vv for kk, vv in v.items() if kk != "_prepared"} for k, v in plan.items()}

        if not payload.confirm:
            return {"confirmed": False, "dry_run": stats, "tables": list(stats.keys())}

        # 写入顺序即 _EXPORT_TABLES 顺序（父表在前，满足外键）
        written: dict[str, int] = {}
        for name, model in _EXPORT_TABLES:
            entry = plan.get(name)
            if entry is None:
                continue
            n = 0
            for row in entry["_prepared"]:
                session.add(model(**row))
                n += 1
            written[name] = n
        await session.commit()

    return {"confirmed": True, "imported": written, "dry_run": stats}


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
        if "mcp_servers" in payload.domains:
            stats["mcp_servers"] = int((await session.execute(select(func.count()).select_from(McpServer))).scalar_one())

        if not payload.confirm:
            return {"confirmed": False, "dry_run": stats, "domains": payload.domains}

        # 真正删除：先子表后父表
        order: list[Any] = [
            DocumentChunk, Document,
            DebateEvent, DebateConclusion, DebateRevision, DebateOpinion,
            DebateMessage, DebateRound, DebateParticipant, DebateSession,
            ToolCall, Approval, TaskEvent, Task,
            Message, Conversation, Memory, McpServer,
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
            "mcp_servers": {"McpServer"},
        }
        allowed: set[str] = set()
        for d in payload.domains:
            allowed |= domain_tables[d]
        if "mcp_servers" in payload.domains:
            # 先清理系统凭据库中这些服务器的环境变量，再删除数据库行（不留孤儿密钥）
            from ...mcp.service import drop_env_secrets

            rows = (await session.execute(select(McpServer))).scalars().all()
            for row in rows:
                try:
                    drop_env_secrets(row.id, list(row.env_keys or []))
                except Exception:  # noqa: BLE001 - 凭据库异常不阻断数据清除（数据库行仍删除）
                    pass
        for model in order:
            if model.__name__ in allowed:
                await session.execute(delete(model))
        await session.commit()

    return {"confirmed": True, "cleared": stats, "domains": payload.domains}
