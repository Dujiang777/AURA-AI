"""对话接口测试：会话管理、SSE 流式、错误处理、部分保存、重生成、级联删除。"""

from __future__ import annotations

import json
import sqlite3

import pytest

API = "/api/v1/conversations"
PROVIDERS = "/api/v1/providers"
KEY = "sk-chat-test-key-123456"


def parse_sse(text: str) -> list[dict]:
    events: list[dict] = []
    for block in text.strip().split("\n\n"):
        data_lines = [ln[5:].strip() for ln in block.splitlines() if ln.startswith("data:")]
        if data_lines:
            events.append(json.loads("\n".join(data_lines)))
    return events


@pytest.fixture()
def provider(client, auth_headers, memory_keyring):
    res = client.post(
        PROVIDERS,
        json={
            "name": "DeepSeek",
            "kind": "openai_compatible",
            "base_url": "https://api.deepseek.com/v1",
            "default_model": "deepseek-chat",
            "fallback_models": ["deepseek-reasoner"],
            "api_key": KEY,
        },
        headers=auth_headers,
    )
    assert res.status_code == 201, res.text
    return res.json()


def new_conv(client, auth_headers, **over) -> dict:
    payload = over or {}
    res = client.post(API, json=payload, headers=auth_headers)
    assert res.status_code == 201, res.text
    return res.json()["conversation"]


def send(client, auth_headers, cid: str, content: str, **kw):
    return client.post(f"{API}/{cid}/messages", json={"content": content}, headers=auth_headers, **kw)


def get_conv(client, auth_headers, cid: str) -> dict:
    res = client.get(f"{API}/{cid}", headers=auth_headers)
    assert res.status_code == 200, res.text
    return res.json()


# --------------------------------------------------------------------------- 会话管理


def test_create_requires_available_provider(client, auth_headers, memory_keyring):
    res = client.post(API, json={}, headers=auth_headers)
    assert res.status_code == 400
    assert "模型服务" in res.json()["error"]["message"]


def test_create_requires_api_key(client, auth_headers, memory_keyring):
    p = client.post(
        PROVIDERS,
        json={
            "name": "NoKey",
            "kind": "openai_compatible",
            "base_url": "https://api.deepseek.com/v1",
            "default_model": "deepseek-chat",
        },
        headers=auth_headers,
    ).json()
    res = client.post(API, json={}, headers=auth_headers)
    assert res.status_code == 400
    assert "API Key" in res.json()["error"]["message"]
    res2 = client.post(API, json={"provider_id": p["id"]}, headers=auth_headers)
    assert res2.status_code == 400 and "API Key" in res2.json()["error"]["message"]


def test_create_list_search_pin(client, auth_headers, provider):
    a = new_conv(client, auth_headers, title="测试会话 Alpha")
    b = new_conv(client, auth_headers, model="deepseek-reasoner")
    assert a["title"] == "测试会话 Alpha"
    assert a["model_provider_id"] == provider["id"] and a["model_name"] == "deepseek-chat"
    assert b["model_name"] == "deepseek-reasoner"

    listing = client.get(API, headers=auth_headers).json()
    assert listing["total"] == 2
    assert [c["id"] for c in listing["conversations"]] == [b["id"], a["id"]]

    # 置顶后排在前面
    res = client.patch(f"{API}/{a['id']}", json={"pinned": True}, headers=auth_headers)
    assert res.status_code == 200 and res.json()["conversation"]["pinned"] is True
    listing = client.get(API, headers=auth_headers).json()
    assert [c["id"] for c in listing["conversations"]] == [a["id"], b["id"]]
    assert listing["conversations"][0]["message_count"] == 0

    # 标题搜索
    found = client.get(API, params={"q": "Alpha"}, headers=auth_headers).json()
    assert [c["id"] for c in found["conversations"]] == [a["id"]]
    assert found["total"] == 1
    assert client.get(API, params={"q": "不存在"}, headers=auth_headers).json()["total"] == 0
    # 通配符按字面处理
    assert client.get(API, params={"q": "%"}, headers=auth_headers).json()["total"] == 0


def test_patch_and_model_switch(client, auth_headers, provider):
    c = new_conv(client, auth_headers)
    res = client.patch(
        f"{API}/{c['id']}", json={"title": "改名的会话", "model": "deepseek-reasoner"}, headers=auth_headers
    )
    assert res.status_code == 200
    body = res.json()["conversation"]
    assert body["title"] == "改名的会话" and body["model_name"] == "deepseek-reasoner"

    res = client.patch(f"{API}/{c['id']}", json={"model": "deepseek-chat"}, headers=auth_headers)
    assert res.json()["conversation"]["model_name"] == "deepseek-chat"

    res = client.patch(f"{API}/{c['id']}", json={"title": "   "}, headers=auth_headers)
    assert res.status_code == 400
    res = client.patch(f"{API}/{c['id']}", json={"provider_id": "missing"}, headers=auth_headers)
    assert res.status_code == 404
    assert client.patch(f"{API}/missing", json={"title": "x"}, headers=auth_headers).status_code == 404


def test_get_and_delete_conversation(client, auth_headers, provider, fake_llm, app_env):
    c = new_conv(client, auth_headers)
    fake_llm.push(["要保存的回复"])
    send(client, auth_headers, c["id"], "要保存的提问")
    data = get_conv(client, auth_headers, c["id"])
    assert len(data["messages"]) == 2

    res = client.delete(f"{API}/{c['id']}", headers=auth_headers)
    assert res.status_code == 200 and res.json() == {"ok": True}
    assert client.get(f"{API}/{c['id']}", headers=auth_headers).status_code == 404
    assert client.delete(f"{API}/{c['id']}", headers=auth_headers).status_code == 404

    conn = sqlite3.connect(str(app_env / "data" / "aura.db"))
    try:
        left = conn.execute("SELECT COUNT(*) FROM messages WHERE conversation_id = ?", (c["id"],)).fetchone()[0]
    finally:
        conn.close()
    assert left == 0


# --------------------------------------------------------------------------- 流式对话


def test_send_message_stream_and_persist(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    fake_llm.push(["你好", "，我是 ", "AURA"], usage=(21, 9))

    res = send(client, auth_headers, c["id"], "介绍一下你自己")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    assert res.headers["cache-control"].startswith("no-cache")

    events = parse_sse(res.text)
    types = [e["type"] for e in events]
    assert types[0] == "start" and types[-1] == "done"
    start = events[0]
    assert start["user_message"]["role"] == "user" and start["user_message"]["content"] == "介绍一下你自己"
    assert start["provider_id"] == provider["id"] and start["provider_name"] == "DeepSeek"
    assert start["model"] == "deepseek-chat" and start["regenerated_from"] is None
    assert len(start["assistant_message_id"]) == 32

    deltas = "".join(e["text"] for e in events if e["type"] == "delta")
    assert deltas == "你好，我是 AURA"

    done = events[-1]
    assert done["message"]["content"] == "你好，我是 AURA"
    assert done["message"]["role"] == "assistant"
    assert done["message"]["id"] == start["assistant_message_id"]
    assert done["message"]["token_in"] == 21 and done["message"]["token_out"] == 9
    assert done["usage"] == {"prompt_tokens": 21, "completion_tokens": 9}
    assert done["conversation"]["title"] == "介绍一下你自己"

    # 上游请求：默认模型、单条用户消息、凭据来自凭据库
    req = fake_llm.requests[0]
    assert req["url"] == "https://api.deepseek.com/v1/chat/completions"
    assert req["headers"]["authorization"] == f"Bearer {KEY}"
    assert req["body"]["model"] == "deepseek-chat"
    assert req["body"]["messages"] == [{"role": "user", "content": "介绍一下你自己"}]

    # 落库检查
    data = get_conv(client, auth_headers, c["id"])
    msgs = data["messages"]
    assert [m["role"] for m in msgs] == ["user", "assistant"]
    assert msgs[1]["id"] == start["assistant_message_id"]
    assert msgs[1]["parent_id"] == msgs[0]["id"]
    assert msgs[1]["content"] == "你好，我是 AURA"
    assert data["conversation"]["title"] == "介绍一下你自己"

    summary = client.get(API, headers=auth_headers).json()["conversations"][0]
    assert summary["message_count"] == 2
    assert "AURA" in summary["last_message_preview"]


def test_multi_turn_history_and_title_stable(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    fake_llm.push(["第一答"])
    send(client, auth_headers, c["id"], "第一问")
    fake_llm.push(["第二答"])
    send(client, auth_headers, c["id"], "第二问")

    second = fake_llm.requests[1]["body"]["messages"]
    assert second == [
        {"role": "user", "content": "第一问"},
        {"role": "assistant", "content": "第一答"},
        {"role": "user", "content": "第二问"},
    ]
    data = get_conv(client, auth_headers, c["id"])
    assert [m["role"] for m in data["messages"]] == ["user", "assistant", "user", "assistant"]
    assert data["conversation"]["title"] == "第一问"


def test_long_title_auto_truncated(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    fake_llm.push(["答"])
    send(client, auth_headers, c["id"], "第一行内容\n第二行内容以及后面还有非常多的文字用来测试标题截断")
    data = get_conv(client, auth_headers, c["id"])
    title = data["conversation"]["title"]
    assert "\n" not in title and title.endswith("…") and len(title) <= 25


def test_empty_message_rejected(client, auth_headers, provider):
    c = new_conv(client, auth_headers)
    res = send(client, auth_headers, c["id"], "   ")
    assert res.status_code == 400
    res = client.post(f"{API}/{c['id']}/messages", json={"content": ""}, headers=auth_headers)
    assert res.status_code == 422


def test_provider_auth_error_before_text_saves_only_user(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    fake_llm.push(status=401, error_body=f"Incorrect API key: {KEY}")
    res = send(client, auth_headers, c["id"], "你好")
    assert res.status_code == 200
    events = parse_sse(res.text)
    assert [e["type"] for e in events] == ["start", "error"]
    err = events[1]
    assert err["code"] == "invalid_api_key"
    assert err["partial_message"] is None
    assert KEY not in res.text

    data = get_conv(client, auth_headers, c["id"])
    assert [m["role"] for m in data["messages"]] == ["user"]


def test_mid_stream_error_saves_partial(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    fake_llm.push(["部分内容", "不会到达"], error_at=1, error_message="upstream broke")
    res = send(client, auth_headers, c["id"], "写点什么")
    events = parse_sse(res.text)
    assert [e["type"] for e in events] == ["start", "delta", "error"]
    assert events[1]["text"] == "部分内容"
    err = events[2]
    assert err["code"] == "provider_error"
    assert err["partial_message"]["content"] == "部分内容"
    assert err["partial_message"]["id"] == events[0]["assistant_message_id"]

    data = get_conv(client, auth_headers, c["id"])
    msgs = data["messages"]
    assert [m["role"] for m in msgs] == ["user", "assistant"]
    assert msgs[1]["content"] == "部分内容"


def test_regenerate_replaces_last_answer(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    fake_llm.push(["旧的回答"])
    first = parse_sse(send(client, auth_headers, c["id"], "问一个问题").text)
    old_id = first[-1]["message"]["id"]

    fake_llm.push(["新的回答"])
    res = client.post(f"{API}/{c['id']}/regenerate", json={}, headers=auth_headers)
    assert res.status_code == 200
    events = parse_sse(res.text)
    assert [e["type"] for e in events] == ["start", "delta", "done"]
    start = events[0]
    assert start["regenerated_from"] == old_id
    assert start["user_message"] is None
    assert "".join(e["text"] for e in events if e["type"] == "delta") == "新的回答"
    new_msg = events[-1]["message"]
    assert new_msg["id"] != old_id and new_msg["content"] == "新的回答"

    # 第二次请求只带用户提问（旧回答已删除）
    second_req = fake_llm.requests[1]["body"]["messages"]
    assert second_req == [{"role": "user", "content": "问一个问题"}]

    data = get_conv(client, auth_headers, c["id"])
    ids = [m["id"] for m in data["messages"]]
    assert old_id not in ids
    assert [m["role"] for m in data["messages"]] == ["user", "assistant"]
    assert data["messages"][1]["content"] == "新的回答"


def test_regenerate_errors(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    res = client.post(f"{API}/{c['id']}/regenerate", json={}, headers=auth_headers)
    assert res.status_code == 400 and "还没有消息" in res.json()["error"]["message"]

    fake_llm.push(["答"])
    events = parse_sse(send(client, auth_headers, c["id"], "问").text)
    user_id = events[0]["user_message"]["id"]

    res = client.post(f"{API}/{c['id']}/regenerate", json={"message_id": user_id}, headers=auth_headers)
    assert res.status_code == 400 and "助手回复" in res.json()["error"]["message"]
    res = client.post(f"{API}/{c['id']}/regenerate", json={"message_id": "nope"}, headers=auth_headers)
    assert res.status_code == 404
    assert client.post(f"{API}/missing/regenerate", json={}, headers=auth_headers).status_code == 404


def test_retry_after_failed_stream_with_only_user_message(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    fake_llm.push(status=503, error_body="overloaded")
    failed = parse_sse(send(client, auth_headers, c["id"], "会失败的问题").text)
    assert failed[-1]["type"] == "error" and failed[-1]["code"] == "provider_unavailable"

    fake_llm.push(["重试成功"])
    res = client.post(f"{API}/{c['id']}/regenerate", json={}, headers=auth_headers)
    assert res.status_code == 200
    events = parse_sse(res.text)
    assert [e["type"] for e in events] == ["start", "delta", "done"]
    assert events[0]["regenerated_from"] is None and events[0]["user_message"] is None
    assert fake_llm.requests[1]["body"]["messages"] == [{"role": "user", "content": "会失败的问题"}]
    data = get_conv(client, auth_headers, c["id"])
    assert [(m["role"], m["content"]) for m in data["messages"]] == [
        ("user", "会失败的问题"),
        ("assistant", "重试成功"),
    ]


def test_missing_key_and_disabled_provider_block_stream(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)

    # 清空 Key 后发起对话：在流开始前就被拒绝，不产生用户消息
    client.patch(f"{PROVIDERS}/{provider['id']}", json={"api_key": ""}, headers=auth_headers)
    res = send(client, auth_headers, c["id"], "你好")
    assert res.status_code == 400
    assert "API Key" in res.json()["error"]["message"]
    assert get_conv(client, auth_headers, c["id"])["messages"] == []

    # 停用服务后同样被拒绝
    client.patch(f"{PROVIDERS}/{provider['id']}", json={"api_key": KEY, "enabled": False}, headers=auth_headers)
    res = send(client, auth_headers, c["id"], "你好")
    assert res.status_code == 400
    assert "已停用" in res.json()["error"]["message"]
    assert fake_llm.requests == []


def test_conversation_uses_switched_model(client, auth_headers, provider, fake_llm):
    c = new_conv(client, auth_headers)
    client.patch(f"{API}/{c['id']}", json={"model": "deepseek-reasoner"}, headers=auth_headers)
    fake_llm.push(["ok"])
    send(client, auth_headers, c["id"], "hi")
    assert fake_llm.requests[0]["body"]["model"] == "deepseek-reasoner"
