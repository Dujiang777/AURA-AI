"""运行环境探测：WebView2 运行时、数据目录、打包形态（阶段六）。

WebView2 检测只读注册表与常见安装路径，不发起网络请求、不写注册表。
探测失败一律返回 `unknown`，绝不假装「已安装」。
"""

from __future__ import annotations

import os
import platform
import sys
from pathlib import Path

# WebView2 Runtime 的固定 CLSID（Evergreen 固定版本引导程序同款）
_WEBVIEW2_CLIENTS = r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
_WEBVIEW2_CLIENTS_64 = r"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
_WEBVIEW2_EXE_REL = Path(r"Microsoft\EdgeWebView\Application")


def _webview2_from_registry() -> tuple[str, str | None]:
    """读注册表 pv 值。返回 (状态, 版本号|None)。非 Windows 或读不到 → unknown。"""
    if platform.system() != "Windows":
        return "not_applicable", None
    try:
        import winreg  # 仅 Windows 可用
    except ImportError:
        return "unknown", None

    for hive, path in (
        (winreg.HKEY_LOCAL_MACHINE, _WEBVIEW2_CLIENTS),
        (winreg.HKEY_LOCAL_MACHINE, _WEBVIEW2_CLIENTS_64),
        (winreg.HKEY_CURRENT_USER, _WEBVIEW2_CLIENTS),
    ):
        try:
            with winreg.OpenKey(hive, path) as key:
                value, _ = winreg.QueryValueEx(key, "pv")
                if value and value not in ("0.0.0.0", ""):
                    return "installed", str(value)
        except OSError:
            continue
    return "missing", None


def _webview2_from_files() -> tuple[str, str | None]:
    """兜底：扫常见安装目录下是否有 msedgewebview2.exe。"""
    if platform.system() != "Windows":
        return "unknown", None
    roots = []
    for env in ("PROGRAMFILES(X86)", "PROGRAMFILES", "LOCALAPPDATA"):
        base = os.environ.get(env)
        if base:
            roots.append(Path(base) / _WEBVIEW2_EXE_REL)
    for root in roots:
        try:
            if root.is_dir():
                for version_dir in root.iterdir():
                    if (version_dir / "msedgewebview2.exe").is_file():
                        return "installed", version_dir.name
        except OSError:
            continue
    return "unknown", None


def detect_webview2() -> dict:
    """WebView2 运行时状态：installed / missing / unknown / not_applicable。"""
    status, version = _webview2_from_registry()
    source = "registry"
    if status in ("missing", "unknown"):
        file_status, file_version = _webview2_from_files()
        if file_status == "installed":
            status, version, source = file_status, file_version, "files"
        elif status == "unknown" and file_status == "unknown":
            source = "none"
    return {
        "status": status,
        "version": version,
        "source": source,
        "hint": (
            "已检测到 WebView2 Runtime"
            if status == "installed"
            else "未检测到 WebView2 Runtime，桌面壳无法启动；可安装官方 Evergreen 运行时"
            if status == "missing"
            else "无法确定 WebView2 状态（非 Windows 或注册表不可读）"
            if status == "unknown"
            else "当前非 Windows 平台"
        ),
    }


def _packaged() -> bool:
    """PyInstaller / 冻结运行时判定：sidecar 打包后为 True。"""
    return bool(getattr(sys, "frozen", False))


def environment_snapshot(settings) -> dict:
    """给首次启动向导与设置页的环境体检清单。"""
    import os as _os

    from ..security.credentials import keyring_available, keyring_backend_name
    from ..storage.db import db_stats

    data_dir = Path(settings.data_dir)
    return {
        "webview2": detect_webview2(),
        "runtime": {
            "packaged": _packaged(),
            "python": sys.version.split()[0],
            "executable": sys.executable,
            "os": f"{platform.system()} {platform.release()}",
        },
        "paths": {
            "data_dir": str(data_dir),
            "data_dir_writable": _os.access(data_dir, _os.W_OK) if data_dir.exists() else False,
            "db": str(settings.db_path),
            "db_exists": Path(settings.db_path).exists(),
            "workspace": str(settings.workspace_root),
            "artifacts": str(settings.artifacts_dir),
        },
        "network": {
            "host": settings.host,
            "port": settings.port,
            "loopback_only": settings.host in ("127.0.0.1", "localhost", "::1"),
        },
        "credentials": {
            "backend": keyring_backend_name(),
            "available": keyring_available(),
            "service": "AURA-AI",
        },
        "database": db_stats(settings),
    }
