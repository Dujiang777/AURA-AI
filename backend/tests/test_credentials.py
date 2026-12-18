"""凭据库封装测试：引用名、掩码、失败不降级。"""

from __future__ import annotations

import keyring
import pytest
from keyring.backend import KeyringBackend
from keyring.errors import KeyringError

from app.security import credentials as cred


class FailingKeyring(KeyringBackend):
    priority = 1

    def set_password(self, service, username, password):
        raise KeyringError("vault locked")

    def get_password(self, service, username):
        raise KeyringError("vault locked")

    def delete_password(self, service, username):
        raise KeyringError("vault locked")


def test_make_ref_is_not_a_secret():
    ref = cred.make_provider_ref("abc123")
    assert ref == "provider:abc123"
    assert "provider:" in ref


def test_set_get_delete_roundtrip(memory_keyring):
    ref = cred.make_provider_ref("p1")
    assert cred.get_secret(ref) is None
    cred.set_secret(ref, "  sk-test-1234567890  ")
    assert cred.get_secret(ref) == "sk-test-1234567890"
    assert cred.get_secret("") is None

    cred.delete_secret(ref)
    assert cred.get_secret(ref) is None
    # 幂等：重复删除不报错
    cred.delete_secret(ref)
    cred.delete_secret("")


def test_set_secret_rejects_empty(memory_keyring):
    with pytest.raises(ValueError):
        cred.set_secret("provider:x", "   ")
    with pytest.raises(ValueError):
        cred.set_secret("  ", "value")


def test_mask_secret():
    assert cred.mask_secret(None) == ""
    assert cred.mask_secret("") == ""
    assert cred.mask_secret("short") == "••••"
    assert cred.mask_secret("12345678") == "••••"
    masked = cred.mask_secret("sk-abcdefghijklmnop1234")
    assert masked == "sk-…1234"
    assert "abcdefg" not in masked


def test_backend_name_and_available(memory_keyring):
    assert cred.keyring_backend_name() == "MemoryKeyring"
    assert cred.keyring_available() is True


def test_vault_failure_raises_and_never_falls_back():
    previous = keyring.get_keyring()
    keyring.set_keyring(FailingKeyring())
    try:
        with pytest.raises(cred.CredentialError) as excinfo:
            cred.set_secret("provider:x", "sk-secret-value")
        assert "不会以明文" in str(excinfo.value)
        assert "sk-secret-value" not in str(excinfo.value)
        with pytest.raises(cred.CredentialError):
            cred.get_secret("provider:x")
        with pytest.raises(cred.CredentialError):
            cred.delete_secret("provider:x")
        assert cred.keyring_available() is True  # 有后端，只是调用失败
    finally:
        keyring.set_keyring(previous)
