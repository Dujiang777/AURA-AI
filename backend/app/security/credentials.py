"""系统凭据库封装。

规则（安全最高优先级）：
- API Key 只写入操作系统凭据库（Windows Credential Manager / macOS Keychain / Linux Secret Service）；
- 数据库只保存 `api_key_ref`（引用名），绝不保存密钥本身；
- 日志、接口响应、异常信息中只允许出现掩码（前 3 + 后 4）；
- 凭据库不可用时直接报错，**绝不降级为明文文件或数据库存储**。
"""

from __future__ import annotations

import logging

import keyring
from keyring.errors import KeyringError, PasswordDeleteError

logger = logging.getLogger("aura.credentials")

SERVICE_NAME = "AURA-AI"
REF_PREFIX = "provider:"


class CredentialError(RuntimeError):
    """系统凭据库不可用。"""


def make_provider_ref(provider_id: str) -> str:
    """模型服务在凭据库中的条目名（非密钥）。"""
    return f"{REF_PREFIX}{provider_id}"


def _check_ref(ref: str) -> str:
    ref = (ref or "").strip()
    if not ref:
        raise ValueError("凭据引用名不能为空")
    return ref


def set_secret(ref: str, value: str) -> None:
    ref = _check_ref(ref)
    value = (value or "").strip()
    if not value:
        raise ValueError("凭据内容不能为空")
    try:
        keyring.set_password(SERVICE_NAME, ref, value)
    except KeyringError as exc:
        logger.error("凭据库写入失败 ref=%s err=%s", ref, type(exc).__name__)
        raise CredentialError("系统凭据库不可用，API Key 无法安全保存（不会以明文写入数据库或文件）") from exc


def get_secret(ref: str) -> str | None:
    if not (ref or "").strip():
        return None
    try:
        return keyring.get_password(SERVICE_NAME, ref)
    except KeyringError as exc:
        logger.error("凭据库读取失败 ref=%s err=%s", ref, type(exc).__name__)
        raise CredentialError("系统凭据库不可用，无法读取 API Key") from exc


def delete_secret(ref: str) -> None:
    if not (ref or "").strip():
        return
    try:
        keyring.delete_password(SERVICE_NAME, ref)
    except PasswordDeleteError:
        return  # 条目本就不存在，幂等
    except KeyringError as exc:
        logger.error("凭据库删除失败 ref=%s err=%s", ref, type(exc).__name__)
        raise CredentialError("系统凭据库不可用，无法删除 API Key") from exc


def mask_secret(value: str | None) -> str:
    """仅用于界面展示的掩码；短密钥全部隐藏。"""
    if not value:
        return ""
    if len(value) <= 8:
        return "••••"
    return f"{value[:3]}…{value[-4:]}"


def keyring_backend_name() -> str:
    try:
        return type(keyring.get_keyring()).__name__
    except Exception:  # pragma: no cover - 极端环境
        return "unavailable"


def keyring_available() -> bool:
    try:
        backend = keyring.get_keyring()
        return backend is not None and getattr(backend, "priority", 0) > 0
    except Exception:
        return False
