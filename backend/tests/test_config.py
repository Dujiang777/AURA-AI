from __future__ import annotations

import os

import pytest
from pydantic import ValidationError

from app.core.config import DEFAULT_CORS_ORIGINS, Settings
from app.core.security import ensure_auth_token, token_matches


def test_defaults_bind_loopback_only(tmp_path):
    s = Settings(data_dir=tmp_path)
    assert s.host == "127.0.0.1"
    assert s.port == 8765
    assert "*" not in s.cors_origins
    assert s.cors_origins == DEFAULT_CORS_ORIGINS


@pytest.mark.parametrize("host", ["0.0.0.0", "::", "192.168.1.10"])
def test_rejects_non_loopback_bind(tmp_path, host):
    with pytest.raises(ValidationError):
        Settings(data_dir=tmp_path, host=host)


def test_external_bind_requires_explicit_flag(tmp_path):
    s = Settings(data_dir=tmp_path, host="0.0.0.0", allow_external_bind=True)
    assert s.allow_external_bind is True


def test_rejects_wildcard_cors(tmp_path):
    with pytest.raises(ValidationError):
        Settings(data_dir=tmp_path, cors_origins=["*"])


def test_token_generated_once_and_persisted(tmp_path):
    s = Settings(data_dir=tmp_path / "data")
    s.ensure_dirs()
    t1 = ensure_auth_token(s)
    assert len(t1) == 64  # 32 字节 hex
    token_file = s.runtime_dir / "auth_token"
    assert token_file.exists()
    assert token_file.read_text(encoding="utf-8").strip() == t1
    # 再次获取复用同一个令牌（重启后前端仍可读回）
    s2 = Settings(data_dir=tmp_path / "data")
    assert ensure_auth_token(s2) == t1
    if os.name != "nt":
        assert (token_file.stat().st_mode & 0o777) == 0o600


def test_token_compare_is_strict():
    assert token_matches("abc", "abc") is True
    assert token_matches("abc", "abd") is False
    assert token_matches(None, "abc") is False
    assert token_matches("", "abc") is False


def test_env_token_wins_over_file(tmp_path, monkeypatch):
    s = Settings(data_dir=tmp_path / "data", auth_token="injected-by-tauri-" + "b" * 40)
    s.ensure_dirs()
    assert ensure_auth_token(s) == "injected-by-tauri-" + "b" * 40
    assert not (s.runtime_dir / "auth_token").exists()
