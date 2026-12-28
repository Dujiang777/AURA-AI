from __future__ import annotations

import sys
from pathlib import Path

import keyring
import pytest
from fastapi.testclient import TestClient
from keyring.backend import KeyringBackend
from keyring.errors import PasswordDeleteError

sys.path.insert(0, str(Path(__file__).resolve().parent))

TEST_TOKEN = "test-token-" + "a" * 40


class MemoryKeyring(KeyringBackend):
    """进程内凭据库，测试不接触真实的系统凭据库。"""

    priority = 1

    def __init__(self) -> None:
        super().__init__()
        self.store: dict[tuple[str, str], str] = {}

    def set_password(self, service: str, username: str, password: str) -> None:
        self.store[(service, username)] = password

    def get_password(self, service: str, username: str) -> str | None:
        return self.store.get((service, username))

    def delete_password(self, service: str, username: str) -> None:
        if (service, username) not in self.store:
            raise PasswordDeleteError("not found")
        self.store.pop((service, username), None)


@pytest.fixture()
def app_env(tmp_path, monkeypatch):
    """每个测试独立的用户数据目录 + 固定测试令牌。"""
    monkeypatch.setenv("AURA_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("AURA_AUTH_TOKEN", TEST_TOKEN)
    monkeypatch.delenv("AURA_HOST", raising=False)
    monkeypatch.delenv("AURA_CORS_ORIGINS", raising=False)

    from app.core.config import get_settings

    get_settings.cache_clear()
    yield tmp_path
    get_settings.cache_clear()


@pytest.fixture()
def client(app_env):
    from app.main import create_app

    app = create_app()
    with TestClient(app) as c:
        yield c


@pytest.fixture()
def auth_headers():
    return {"Authorization": f"Bearer {TEST_TOKEN}"}


@pytest.fixture()
def memory_keyring():
    """把系统凭据库替换为进程内实现；测试结束后恢复。"""
    mem = MemoryKeyring()
    previous = keyring.get_keyring()
    keyring.set_keyring(mem)
    try:
        yield mem
    finally:
        keyring.set_keyring(previous)


@pytest.fixture()
def fake_llm(monkeypatch):
    """替换适配层的 HTTP 客户端工厂为假模型服务。"""
    from tests.fake_llm import FakeLLM

    fake = FakeLLM()
    from app.models import adapters

    monkeypatch.setattr(adapters, "build_http_client", lambda timeout=None, **kwargs: fake.client(timeout))
    return fake
