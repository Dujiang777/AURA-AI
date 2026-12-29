"""文件路径沙箱：规范化、防路径穿越、防符号链接 / junction 越权。

所有文件类工具都必须先经过 resolve_safe_path(root, target)，不允许自行拼接路径。
"""

from __future__ import annotations

import os
from pathlib import Path


class PathSecurityError(ValueError):
    """路径越权或非法。调用方必须拒绝该操作（不能降级为「提示用户」）。"""


def _is_reparse(entry: Path) -> bool:
    """符号链接或 Windows junction（两者都可能把路径引出沙箱）。"""
    try:
        if entry.is_symlink():
            return True
    except OSError:
        return True
    is_junction = getattr(entry, "is_junction", None)
    if callable(is_junction):
        try:
            return bool(is_junction())
        except OSError:
            return True
    return False


def _root_real(root: Path) -> Path:
    resolved = Path(os.path.realpath(root))
    if not resolved.exists() or not resolved.is_dir():
        raise PathSecurityError(f"工作区目录不存在或不是目录：{root}")
    if _is_reparse(resolved):
        raise PathSecurityError("工作区根目录不允许是符号链接或 junction")
    return resolved


def normalize_root(root: Path) -> Path:
    """注册授权工作区时使用：返回真实路径，拒绝链接型根目录。"""
    return _root_real(root)


def resolve_safe_path(root: Path, target: str | Path) -> Path:
    """把相对路径解析为 root 内的真实路径；任何越界企图都抛 PathSecurityError。"""
    root_real = _root_real(root)
    raw = str(target).strip()
    if not raw or raw in {".", "./"}:
        raise PathSecurityError("目标路径不能为空，也不能直接指向工作区根目录")
    candidate = Path(raw)

    # 1) 绝对路径（含 Windows 盘符 / UNC / POSIX 根）直接拒绝
    if candidate.is_absolute() or candidate.drive or candidate.root:
        raise PathSecurityError("不允许使用绝对路径，只能使用工作区内的相对路径")

    # 2) 逐级检查：拒绝 ..、符号链接、junction；同时拒绝 NTFS 备用数据流
    current = root_real
    parts = candidate.parts
    if not parts:
        raise PathSecurityError("非法路径")
    for part in parts:
        if part in {"..", ""} or part == ".":
            if part == ".":
                continue
            raise PathSecurityError("路径中不允许出现 '..'（防止路径穿越）")
        if ":" in part:
            raise PathSecurityError("路径片段中不允许出现 ':'")
        if any(ch in part for ch in ("\x00",)):
            raise PathSecurityError("路径中包含非法字符")
        current = current / part
        # exists() follows junctions and can fail on Windows before the safety check.
        if _is_reparse(current):
            raise PathSecurityError("路径经过符号链接或 junction，已拒绝")

    # 3) 规范化后再做一次包含性校验（兜底）
    resolved = Path(os.path.realpath(current))
    try:
        common = Path(os.path.commonpath([str(root_real), str(resolved)]))
    except ValueError as exc:  # 不同盘符等
        raise PathSecurityError("目标路径不在授权工作区内") from exc
    if common != root_real:
        raise PathSecurityError("目标路径不在授权工作区内")
    if resolved == root_real:
        raise PathSecurityError("目标路径不能是工作区根目录本身")
    if _is_reparse(resolved):
        raise PathSecurityError("目标路径是符号链接或 junction，已拒绝")
    return resolved


def is_within(root: Path, path: Path) -> bool:
    try:
        root_real = Path(os.path.realpath(root))
        p = Path(os.path.realpath(path))
        return Path(os.path.commonpath([str(root_real), str(p)])) == root_real
    except ValueError:
        return False


def ensure_allowed_extension(path: Path, allowed: set[str]) -> None:
    ext = path.suffix.lower()
    if ext not in allowed:
        raise PathSecurityError(f"不允许的文件类型：{ext or '(无扩展名)'}；允许：{', '.join(sorted(allowed))}")


# --------------------------------------------------------------------------- 工作区选择（阶段七：会话级工作区）

# 不允许作为工作区的系统位置（统一为正斜杠小写，按前缀匹配）
_WORKSPACE_DENY_PREFIXES = (
    "c:/windows",
    "c:/program files",
    "c:/program files (x86)",
    "c:/programdata",
    "c:/$recycle.bin",
    "c:/recovery",
    "c:/system volume information",
)


def validate_workspace_choice(raw: str) -> str:
    """校验用户选择的工作区目录。返回规范化绝对路径字符串（失败抛 PathSecurityError，中文信息）。"""
    text = (raw or "").strip().strip('"')
    if not text:
        raise PathSecurityError("工作区路径不能为空")
    if len(text) > 320:
        raise PathSecurityError("工作区路径过长")
    p = Path(text)
    if not p.is_absolute():
        raise PathSecurityError("工作区必须是绝对路径，例如 D:/projects/demo")
    # 盘符根目录过宽，拒绝
    if len(p.parts) == 1 or (len(p.parts) == 2 and str(p).endswith(("\\", "/"))):
        raise PathSecurityError("不能选择盘符根目录作为工作区，请选择具体文件夹")
    real = Path(os.path.realpath(p))
    low = str(real).replace("\\", "/").lower()
    for deny in _WORKSPACE_DENY_PREFIXES:
        if low == deny or low.startswith(deny + "/"):
            raise PathSecurityError("系统目录不允许作为工作区")
    if not real.exists():
        raise PathSecurityError(f"目录不存在：{real}")
    if not real.is_dir():
        raise PathSecurityError(f"不是目录：{real}")
    if _is_reparse(real):
        raise PathSecurityError("工作区不允许是符号链接或 junction")
    return str(real)
