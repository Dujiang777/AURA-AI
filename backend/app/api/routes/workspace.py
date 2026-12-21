"""工作空间：授权目录树、文件工具审计与写入前备份列表（阶段六补交付）。"""

from __future__ import annotations

import os
from pathlib import Path

from fastapi import APIRouter, HTTPException
from sqlalchemy import select

from ...core.config import get_settings
from ...storage.db import get_sessionmaker
from ...storage.models import ToolCall

router = APIRouter(prefix="/workspace", tags=["workspace"])

_FILE_TOOLS = ("read_file", "write_file", "delete_file", "list_dir", "make_dir")
_MAX_DEPTH = 2
_MAX_ENTRIES = 200


def _entry(p: Path, root: Path) -> dict:
    st = p.stat()
    return {
        "name": p.name,
        "path": str(p.relative_to(root)).replace("\\", "/"),
        "type": "dir" if p.is_dir() else "file",
        "size_bytes": st.st_size if p.is_file() else 0,
    }


def _walk(root: Path) -> list[dict]:
    """只读目录树：跳过符号链接/junction（防循环与越权），限制深度与条目数。"""
    out: list[dict] = []
    if not root.is_dir():
        return out

    def rec(d: Path, depth: int) -> None:
        if depth > _MAX_DEPTH or len(out) >= _MAX_ENTRIES:
            return
        try:
            children = sorted(d.iterdir(), key=lambda x: (x.is_file(), x.name.lower()))
        except OSError:
            return
        for c in children:
            if len(out) >= _MAX_ENTRIES:
                return
            try:
                if c.is_symlink() or (hasattr(c, "is_junction") and c.is_junction()):
                    continue
                node = _entry(c, root)
                out.append({**node, "depth": depth})
                if c.is_dir() and depth < _MAX_DEPTH:
                    rec(c, depth + 1)
            except OSError:
                continue

    rec(root, 1)
    return out


@router.get("")
async def workspace_overview() -> dict:
    settings = get_settings()
    root = Path(settings.workspace_root)
    backups_dir = Path(settings.backups_dir)

    entries = _walk(root)

    backups: list[dict] = []
    if backups_dir.is_dir():
        for f in sorted(backups_dir.glob("*.bak"), key=lambda x: x.stat().st_mtime, reverse=True)[:50]:
            st = f.stat()
            backups.append({"name": f.name, "size_bytes": st.st_size, "mtime": int(st.st_mtime * 1000)})

    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(
                select(ToolCall).where(ToolCall.tool_name.in_(_FILE_TOOLS)).order_by(ToolCall.created_at.desc()).limit(50)
            )
        ).scalars().all()

    audits = [
        {
            "id": t.id,
            "tool_name": t.tool_name,
            "status": t.status,
            "risk_level": t.risk_level,
            "duration_ms": t.duration_ms,
            "error": t.error or "",
            "created_at": t.created_at,
        }
        for t in rows
    ]

    return {
        "root": str(root),
        "exists": root.is_dir(),
        "writable": os.access(root, os.W_OK) if root.is_dir() else False,
        "entry_count": len(entries),
        "truncated": len(entries) >= _MAX_ENTRIES,
        "entries": entries,
        "backups": backups,
        "file_tool_calls": audits,
        "note": "文件工具只允许在该目录内工作；路径穿越 / 盘符 / UNC / 符号链接越权会被后端拒绝。写入前自动备份在 backups/。",
    }


# --------------------------------------------------------------------------- 工作区选择器（阶段七）


def _quick_locations() -> list[dict]:
    home = Path.home()
    settings = get_settings()
    candidates = [
        ("主目录", home),
        ("桌面", home / "Desktop"),
        ("文档", home / "Documents"),
        ("下载", home / "Downloads"),
        ("全局工作区", Path(settings.workspace_root)),
    ]
    out = []
    for label, p in candidates:
        try:
            if p.is_dir():
                out.append({"label": label, "path": str(p)})
        except OSError:
            continue
    return out


def _list_dirs(path: Path, limit: int = 120) -> list[str]:
    names: list[str] = []
    try:
        for c in sorted(path.iterdir(), key=lambda x: x.name.lower()):
            if len(names) >= limit:
                break
            try:
                if c.is_symlink() or (hasattr(c, "is_junction") and c.is_junction()):
                    continue
                if c.is_dir():
                    names.append(c.name)
            except OSError:
                continue
    except OSError:
        pass
    return names


@router.get("/browse")
async def browse_dirs(path: str = "") -> dict:
    """工作区选择器：列出某目录下的子目录 + 常用位置。只读，不做任何修改。"""
    from ...security.paths import PathSecurityError, validate_workspace_choice

    if not path.strip():
        home = Path.home()
        return {
            "path": str(home),
            "parent": "",
            "dirs": _list_dirs(home),
            "quick": _quick_locations(),
            "default_root": str(get_settings().workspace_root),
        }
    try:
        chosen = validate_workspace_choice(path)
    except PathSecurityError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    p = Path(chosen)
    parent = str(p.parent) if p.parent != p else ""
    return {
        "path": chosen,
        "parent": parent,
        "dirs": _list_dirs(p),
        "quick": _quick_locations(),
        "default_root": str(get_settings().workspace_root),
    }
