"""模型中心接口测试：CRUD、默认切换、凭据只存凭据库、连接测试。"""

from __future__ import annotations

import sqlite3

RAW_KEY = "sk-super-secret-value-1234567890"
API = "/api/v1/providers"


def create(client, auth_headers, **over):
    payload = {
        "name": "DeepSeek",
        "kind": "openai_compatible",
        "base_url": "https://api.deepseek.com/v1",
        "default_model": "deepseek-chat",
        "fallback_models": ["deepseek-reasoner"],
        "api_key": RAW_KEY,
    }
    payload.update(over)
    return client.post(API, json=payload, headers=auth_headers)


def test_requires_token(client):
    assert client.get(API).status_code == 401
    assert client.post(API, json={"name": "x"}).status_code == 401


def test_empty_list(client, auth_headers, memory_keyring):
    res = client.get(API, headers=auth_headers)
    assert res.status_code == 200
    assert res.json() == {"providers": []}


def test_create_stores_key_only_in_keyring(client, auth_headers, memory_keyring, app_env):
    res = create(client, auth_headers)
    assert res.status_code == 201, res.text
    body = res.json()
    assert body["name"] == "DeepSeek"
    assert body["kind"] == "openai_compatible"
    assert body["base_url"] == "https://api.deepseek.com/v1"
    assert body["default_model"] == "deepseek-chat"
    assert body["fallback_models"] == ["deepseek-reasoner"]
    assert body["has_key"] is True
    assert body["key_hint"] == "sk-…7890"
    assert body["is_default"] is True
    assert body["api_key_ref"] == f"provider:{body['id']}"
    # 原始密钥绝不出现在响应体
    assert RAW_KEY not in res.text
    assert "super-secret" not in res.text

    # 凭据库里存的是原始密钥
    assert memory_keyring.store[("AURA-AI", f"provider:{body['id']}")] == RAW_KEY

    # 数据库文件（含 WAL）里没有明文密钥，只有引用名
    data_dir = app_env / "data"
    for f in data_dir.glob("aura.db*"):
        assert RAW_KEY.encode() not in f.read_bytes(), f
    conn = sqlite3.connect(str(data_dir / "aura.db"))
    try:
        ref = conn.execute("SELECT api_key_ref FROM model_providers").fetchone()[0]
    finally:
        conn.close()
    assert ref == f"provider:{body['id']}"


def test_create_without_key_is_allowed(client, auth_headers, memory_keyring):
    res = create(client, auth_headers, api_key=None)
    assert res.status_code == 201
    assert res.json()["has_key"] is False
    assert res.json()["key_hint"] == ""


def test_create_validation_errors(client, auth_headers, memory_keyring):
    # 兼容服务缺 Base URL
    assert create(client, auth_headers, base_url="").status_code == 400
    # 非法协议
    res = create(client, auth_headers, base_url="ftp://api.example.com")
    assert res.status_code == 400 and "http" in res.json()["error"]["message"]
    # URL 内嵌凭据
    assert create(client, auth_headers, base_url="https://u:p@api.example.com/v1").status_code == 400
    # 缺失默认模型 / 空白名称
    assert create(client, auth_headers, default_model="  ").status_code == 400
    assert create(client, auth_headers, name="   ").status_code == 400
    # 重复名称
    assert create(client, auth_headers).status_code == 201
    dup = create(client, auth_headers)
    assert dup.status_code == 409
    # 失败后不应在凭据库残留条目：目前仅一条（属于首次成功的创建）
    assert len(memory_keyring.store) == 1


def test_default_and_enable_rules(client, auth_headers, memory_keyring):
    first = create(client, auth_headers, name="A").json()
    second = create(client, auth_headers, name="B").json()
    assert first["is_default"] is True
    assert second["is_default"] is False

    # 设为默认 → 取消原来的默认
    res = client.patch(f"{API}/{second['id']}", json={"is_default": True}, headers=auth_headers)
    assert res.status_code == 200 and res.json()["is_default"] is True
    assert client.get(f"{API}/{first['id']}", headers=auth_headers).json()["is_default"] is False

    # 停用默认服务 → 自动取消默认标记
    res = client.patch(f"{API}/{second['id']}", json={"enabled": False}, headers=auth_headers)
    assert res.status_code == 200
    assert res.json()["enabled"] is False and res.json()["is_default"] is False

    # 停用的服务不能设为默认
    res = client.patch(f"{API}/{second['id']}", json={"is_default": True}, headers=auth_headers)
    assert res.status_code == 400

    # 列表默认排前
    items = client.get(API, headers=auth_headers).json()["providers"]
    assert [p["name"] for p in items] == ["A", "B"]


def test_rotation_and_clear_key(client, auth_headers, memory_keyring):
    p = create(client, auth_headers).json()
    ref = f"provider:{p['id']}"

    res = client.patch(f"{API}/{p['id']}", json={"api_key": "sk-rotated-key-00009999"}, headers=auth_headers)
    assert res.status_code == 200
    assert res.json()["key_hint"] == "sk-…9999"
    assert memory_keyring.store[("AURA-AI", ref)] == "sk-rotated-key-00009999"

    # 不传 api_key → 保持不变
    res = client.patch(f"{API}/{p['id']}", json={"name": "DeepSeek 改名"}, headers=auth_headers)
    assert res.json()["has_key"] is True
    assert memory_keyring.store[("AURA-AI", ref)] == "sk-rotated-key-00009999"

    # 传空字符串 → 删除凭据
    res = client.patch(f"{API}/{p['id']}", json={"api_key": ""}, headers=auth_headers)
    assert res.status_code == 200
    assert res.json()["has_key"] is False
    assert ("AURA-AI", ref) not in memory_keyring.store


def test_update_validation(client, auth_headers, memory_keyring):
    p = create(client, auth_headers).json()
    assert client.patch(f"{API}/{p['id']}", json={"base_url": "gopher://x"}, headers=auth_headers).status_code == 400
    assert client.patch(f"{API}/{p['id']}", json={"title": "x"}, headers=auth_headers).status_code == 200
    assert client.patch(f"{API}/missing", json={"name": "x"}, headers=auth_headers).status_code == 404
    # 备用模型去重且不含默认模型
    res = client.patch(
        f"{API}/{p['id']}",
        json={"fallback_models": ["deepseek-reasoner", "deepseek-chat", " deepseek-reasoner ", ""]},
        headers=auth_headers,
    )
    assert res.json()["fallback_models"] == ["deepseek-reasoner"]
    # 更新默认模型后，备用列表中同名项被移除
    res = client.patch(f"{API}/{p['id']}", json={"default_model": "deepseek-reasoner"}, headers=auth_headers)
    assert res.json()["default_model"] == "deepseek-reasoner"
    assert res.json()["fallback_models"] == []


def test_delete_removes_key_and_promotes_next(client, auth_headers, memory_keyring):
    a = create(client, auth_headers, name="A").json()
    b = create(client, auth_headers, name="B").json()
    assert a["is_default"] is True

    res = client.delete(f"{API}/{a['id']}", headers=auth_headers)
    assert res.status_code == 200 and res.json() == {"ok": True}
    assert ("AURA-AI", f"provider:{a['id']}") not in memory_keyring.store
    assert client.get(f"{API}/{a['id']}", headers=auth_headers).status_code == 404
    # 原默认被删除后，剩余可用服务自动成为默认
    assert client.get(f"{API}/{b['id']}", headers=auth_headers).json()["is_default"] is True
    assert client.delete(f"{API}/missing", headers=auth_headers).status_code == 404


def test_test_connection_success_and_failure(client, auth_headers, memory_keyring, fake_llm):
    p = create(client, auth_headers).json()
    fake_llm.push(["ok"], usage=(5, 1))
    res = client.post(f"{API}/{p['id']}/test", json={}, headers=auth_headers)
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True and body["reply"] == "ok" and body["model"] == "deepseek-chat"
    assert body["latency_ms"] >= 0
    # 请求确实带上了凭据库里的 Key 与默认地址
    req = fake_llm.requests[0]
    assert req["url"] == "https://api.deepseek.com/v1/chat/completions"
    assert req["headers"]["authorization"] == f"Bearer {RAW_KEY}"

    got = client.get(f"{API}/{p['id']}", headers=auth_headers).json()
    assert got["last_test_status"] == "ok" and got["last_test_at"]

    fake_llm.push(status=401)
    res = client.post(f"{API}/{p['id']}/test", headers=auth_headers)
    body = res.json()
    assert res.status_code == 200
    assert body["ok"] is False and body["code"] == "invalid_api_key"
    assert RAW_KEY not in res.text
    assert client.get(f"{API}/{p['id']}", headers=auth_headers).json()["last_test_status"] == "failed"


def test_test_connection_requires_key_for_non_ollama(client, auth_headers, memory_keyring, fake_llm):
    p = create(client, auth_headers, api_key=None).json()
    res = client.post(f"{API}/{p['id']}/test", headers=auth_headers)
    body = res.json()
    assert body["ok"] is False and body["code"] == "missing_api_key"
    # 未配置 Key 时不会发起任何网络请求
    assert fake_llm.requests == []


def test_test_connection_allows_transient_overrides(client, auth_headers, memory_keyring, fake_llm):
    p = create(client, auth_headers).json()
    fake_llm.push(["ok"])
    res = client.post(
        f"{API}/{p['id']}/test",
        json={"api_key": "sk-override-key-7777777", "model": "deepseek-reasoner"},
        headers=auth_headers,
    )
    assert res.json()["ok"] is True and res.json()["model"] == "deepseek-reasoner"
    req = fake_llm.requests[0]
    assert req["headers"]["authorization"] == "Bearer sk-override-key-7777777"
    assert req["body"]["model"] == "deepseek-reasoner"
    # 覆盖值不落库
    assert memory_keyring.store[("AURA-AI", f"provider:{p['id']}")] == RAW_KEY
    assert client.get(f"{API}/{p['id']}", headers=auth_headers).json()["default_model"] == "deepseek-chat"


def test_transient_test_endpoint_does_not_persist(client, auth_headers, memory_keyring, fake_llm):
    fake_llm.push(["ok"])
    res = client.post(
        f"{API}/test",
        json={
            "kind": "openai_compatible",
            "base_url": "https://api.deepseek.com/v1",
            "default_model": "deepseek-chat",
            "api_key": "sk-transient-key-5555555",
        },
        headers=auth_headers,
    )
    assert res.status_code == 200 and res.json()["ok"] is True
    assert client.get(API, headers=auth_headers).json()["providers"] == []
    assert memory_keyring.store == {}

    res = client.post(
        f"{API}/test",
        json={"kind": "openai_compatible", "base_url": "", "default_model": "m", "api_key": "k"},
        headers=auth_headers,
    )
    assert res.json()["ok"] is False and res.json()["code"] == "invalid_base_url"

    res = client.post(
        f"{API}/test",
        json={"kind": "openai", "base_url": "", "default_model": "m"},
        headers=auth_headers,
    )
    assert res.json()["ok"] is False and res.json()["code"] == "missing_api_key"


def test_ollama_provider_needs_no_key(client, auth_headers, memory_keyring, fake_llm):
    res = create(client, auth_headers, name="本地 Ollama", kind="ollama", base_url="", default_model="qwen2.5", api_key=None)
    assert res.status_code == 201, res.text
    p = res.json()
    assert p["base_url"] == "http://127.0.0.1:11434" and p["has_key"] is False
    fake_llm.push(["ok"])
    body = client.post(f"{API}/{p['id']}/test", headers=auth_headers).json()
    assert body["ok"] is True
    assert fake_llm.requests[0]["path"] == "/api/chat"


def test_credential_vault_failure_returns_503(client, auth_headers, app_env, monkeypatch):
    from keyring.backend import KeyringBackend
    from keyring.errors import KeyringError
    import keyring

    class Failing(KeyringBackend):
        priority = 1

        def set_password(self, s, u, p):
            raise KeyringError("locked")

        def get_password(self, s, u):
            raise KeyringError("locked")

        def delete_password(self, s, u):
            raise KeyringError("locked")

    previous = keyring.get_keyring()
    keyring.set_keyring(Failing())
    try:
        res = create(client, auth_headers)
        assert res.status_code == 503
        assert "不会以明文" in res.json()["error"]["message"]
        assert RAW_KEY not in res.text
        # 未创建任何服务记录
        assert client.get(API, headers=auth_headers).json()["providers"] == []
    finally:
        keyring.set_keyring(previous)
