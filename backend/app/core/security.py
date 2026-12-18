"""本地服务鉴权：一次性启动令牌 + 恒定时间比较。"""

from __future__ import annotations

import hmac
import os
import secrets
from pathlib import Path

from .config import Settings

TOKEN_BYTES = 32


def ensure_auth_token(settings: Settings) -> str:
    """返回本次运行的令牌。

    优先级：环境变量 AURA_AUTH_TOKEN（Tauri 壳注入）> runtime/auth_token 文件 > 新生成。
    令牌文件仅当前用户可读写（POSIX 0600；Windows 依赖用户目录 ACL）。
    """
    if settings.auth_token:
        return settings.auth_token
    token_file = settings.runtime_dir / "auth_token"
    if token_file.exists():
        token = token_file.read_text(encoding="utf-8").strip()
        if len(token) >= 32:
            return token
    settings.runtime_dir.mkdir(parents=True, exist_ok=True)
    token = secrets.token_hex(TOKEN_BYTES)
    token_file.write_text(token, encoding="utf-8")
    try:
        os.chmod(token_file, 0o600)
    except OSError:  # Windows 上 chmod 语义有限，忽略
        pass
    return token


def extract_token(headers) -> str | None:
    auth = headers.get("authorization") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip() or None
    alt = headers.get("x-aura-token")
    return alt.strip() if alt else None


def token_matches(candidate: str | None, expected: str) -> bool:
    if not candidate:
        return False
    return hmac.compare_digest(candidate.encode("utf-8"), expected.encode("utf-8"))


def token_file_for(settings: Settings) -> Path:
    return settings.runtime_dir / "auth_token"
