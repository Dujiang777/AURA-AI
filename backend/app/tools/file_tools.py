"""文件工具：全部经 resolve_safe_path 沙箱，写前备份，删除为高风险。"""

from __future__ import annotations

import os
import shutil
import time
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from ..core.config import get_settings
from ..security.paths import PathSecurityError, resolve_safe_path
from ..security.risk import RiskLevel
from .base import (
    PERMISSION_READ,
    PERMISSION_WRITE,
    DeleteFileArgs,
    ListDirArgs,
    MakeDirArgs,
    ReadFileArgs,
    ToolContext,
    ToolError,
    WriteFileArgs,
)
from .sanitize import sanitize_output

_ALLOWED_EXT_READ = {
    ".txt", ".md", ".json", ".jsonl", ".csv", ".tsv", ".yml", ".yaml", ".toml", ".ini", ".cfg",
    ".py", ".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".css", ".html", ".htm", ".xml",
    ".rs", ".go", ".java", ".kt", ".c", ".h", ".cpp", ".hpp", ".cs", ".rb", ".php", ".sh",
    ".sql", ".log", ".env.example", ".gitignore", ".editorconfig", ".lock", ".map", ".svg",
}
_DENIED_EXT_WRITE = {
    ".exe", ".dll", ".sys", ".bat", ".cmd", ".com", ".scr", ".msi", ".ps1", ".psm1",
    ".vbs", ".js.jse", ".lnk", ".url",
}


def _safe(root: Path, rel: str) -> Path:
    try:
        return resolve_safe_path(root, rel)
    except PathSecurityError as exc:
        raise ToolError("path_denied", str(exc)) from exc


def _check_ext_for_read(path: Path) -> None:
    ext = path.suffix.lower()
    if ext in _DENIED_EXT_WRITE:
        raise ToolError("denied_extension", f"不允许读取可执行类文件：{path.name}")


def _check_ext_for_write(path: Path) -> None:
    ext = path.suffix.lower()
    if ext in _DENIED_EXT_WRITE:
        raise ToolError("denied_extension", f"不允许写入可执行类文件：{path.name}")
    if ext not in _ALLOWED_EXT_READ:
        raise ToolError("denied_extension", f"不允许写入该扩展名：{ext or '（无扩展名）'}")


def _backup_if_exists(target: Path) -> str:
    if not target.exists() or not target.is_file():
        return ""
    settings = get_settings()
    backups = settings.backups_dir
    backups.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    dest = backups / f"{target.name}.{stamp}.{os.getpid()}.bak"
    shutil.copy2(target, dest)
    return str(dest)


async def list_dir(args: ListDirArgs, ctx: ToolContext) -> dict[str, Any]:
    ctx.ensure_active()
    root = ctx.workspace_root
    rel = args.path.strip() or "."
    if rel in {".", "./"}:
        target = root
    else:
        target = _safe(root, rel)
    if not target.exists():
        raise ToolError("not_found", f"路径不存在：{rel}")
    if not target.is_dir():
        raise ToolError("not_a_directory", f"不是目录：{rel}")
    entries = []
    for child in sorted(target.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        try:
            is_dir = child.is_dir()
            size = 0 if is_dir else child.stat().st_size
        except OSError:
            is_dir = False
            size = -1
        entries.append({"name": child.name, "type": "dir" if is_dir else "file", "size": size})
        if len(entries) >= 500:
            break
    return {"path": rel, "entries": entries, "count": len(entries)}


async def read_file(args: ReadFileArgs, ctx: ToolContext) -> dict[str, Any]:
    ctx.ensure_active()
    settings = get_settings()
    max_bytes = min(int(args.max_bytes), settings.max_file_size_mb * 1024 * 1024)
    target = _safe(ctx.workspace_root, args.path)
    if not target.exists() or not target.is_file():
        raise ToolError("not_found", f"文件不存在：{args.path}")
    size = target.stat().st_size
    if size > settings.max_file_size_mb * 1024 * 1024:
        raise ToolError("too_large", f"文件超过 {settings.max_file_size_mb} MB 上限")
    _check_ext_for_read(target)
    raw = target.read_bytes()[:max_bytes]
    if b"\x00" in raw[:8000]:
        raise ToolError("binary_file", "二进制文件不支持文本读取")
    try:
        text = raw.decode(args.encoding, errors="replace")
    except LookupError as exc:
        raise ToolError("bad_encoding", f"未知编码：{args.encoding}") from exc
    return {
        "path": args.path,
        "content": sanitize_output(text, limit=max_bytes),
        "size": size,
        "truncated": size > len(raw),
    }


async def write_file(args: WriteFileArgs, ctx: ToolContext) -> dict[str, Any]:
    ctx.ensure_active()
    settings = get_settings()
    content = args.content or ""
    encoded = content.encode(args.encoding, errors="replace")
    if len(encoded) > settings.max_file_size_mb * 1024 * 1024:
        raise ToolError("too_large", f"写入内容超过 {settings.max_file_size_mb} MB 上限")
    target = _safe(ctx.workspace_root, args.path)
    _check_ext_for_write(target)
    if target.exists() and target.is_dir():
        raise ToolError("is_directory", f"目标是目录：{args.path}")
    if args.create_dirs:
        target.parent.mkdir(parents=True, exist_ok=True)
    elif not target.parent.exists():
        raise ToolError("parent_missing", "父目录不存在（create_dirs=false）")
    backup = _backup_if_exists(target)
    try:
        target.write_bytes(encoded)
    except OSError as exc:
        raise ToolError("write_failed", f"写入失败：{exc}") from exc
    return {"path": args.path, "bytes": len(encoded), "backup": backup, "created": not bool(backup)}


async def make_dir(args: MakeDirArgs, ctx: ToolContext) -> dict[str, Any]:
    ctx.ensure_active()
    target = _safe(ctx.workspace_root, args.path)
    if target.exists():
        if target.is_dir():
            return {"path": args.path, "created": False}
        raise ToolError("exists_not_dir", f"同名文件已存在：{args.path}")
    target.mkdir(parents=True, exist_ok=True)
    return {"path": args.path, "created": True}


async def delete_file(args: DeleteFileArgs, ctx: ToolContext) -> dict[str, Any]:
    ctx.ensure_active()
    target = _safe(ctx.workspace_root, args.path)
    if not target.exists():
        raise ToolError("not_found", f"路径不存在：{args.path}")
    backup = ""
    if target.is_file():
        backup = _backup_if_exists(target)
        target.unlink()
        return {"path": args.path, "deleted": "file", "backup": backup}
    if target.is_dir():
        if not args.recursive:
            raise ToolError("is_directory", "目录删除必须显式 recursive=true")
        settings = get_settings()
        settings.backups_dir.mkdir(parents=True, exist_ok=True)
        stamp = time.strftime("%Y%m%d-%H%M%S")
        archive = settings.backups_dir / f"{target.name}.{stamp}.dirbak"
        shutil.copytree(target, archive, dirs_exist_ok=True)
        shutil.rmtree(target)
        return {"path": args.path, "deleted": "dir", "backup": str(archive)}
    raise ToolError("unsupported", "不支持删除该类型路径")


class ListDirTool:
    name = "list_dir"
    description = "列出工作区内某目录的子项（只读）"
    risk = RiskLevel.LOW
    permission = PERMISSION_READ
    parameters: type[BaseModel] = ListDirArgs

    async def execute(self, args: ListDirArgs, ctx: ToolContext) -> dict[str, Any]:
        return await list_dir(args, ctx)


class ReadFileTool:
    name = "read_file"
    description = "读取工作区内文本文件（只读）"
    risk = RiskLevel.LOW
    permission = PERMISSION_READ
    parameters: type[BaseModel] = ReadFileArgs

    async def execute(self, args: ReadFileArgs, ctx: ToolContext) -> dict[str, Any]:
        return await read_file(args, ctx)


class WriteFileTool:
    name = "write_file"
    description = "写入工作区文本文件（覆盖前自动备份）"
    risk = RiskLevel.MEDIUM
    permission = PERMISSION_WRITE
    parameters: type[BaseModel] = WriteFileArgs

    async def execute(self, args: WriteFileArgs, ctx: ToolContext) -> dict[str, Any]:
        return await write_file(args, ctx)


class MakeDirTool:
    name = "make_dir"
    description = "在工作区内创建目录"
    risk = RiskLevel.MEDIUM
    permission = PERMISSION_WRITE
    parameters: type[BaseModel] = MakeDirArgs

    async def execute(self, args: MakeDirArgs, ctx: ToolContext) -> dict[str, Any]:
        return await make_dir(args, ctx)


class DeleteFileTool:
    name = "delete_file"
    description = "删除工作区文件或目录（高风险，需人工审批）"
    risk = RiskLevel.HIGH
    permission = PERMISSION_WRITE
    parameters: type[BaseModel] = DeleteFileArgs

    async def execute(self, args: DeleteFileArgs, ctx: ToolContext) -> dict[str, Any]:
        return await delete_file(args, ctx)
