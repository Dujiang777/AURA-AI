"""统一模型适配层测试（OpenAI 兼容 / Anthropic / Ollama 与错误归一化）。"""

from __future__ import annotations

import httpx
import pytest

from app.models import adapters
from app.models.base import (
    ChatTarget,
    ChatTurn,
    ModelError,
    build_http_client,
    normalize_base_url,
)


def target(kind: str = "openai_compatible", base_url: str = "https://llm.test/v1", model: str = "m1") -> ChatTarget:
    return ChatTarget(
        provider_id="p1",
        provider_name="Test",
        kind=kind,
        base_url=base_url,
        api_key="sk-test-secret-key",
        model=model,
    )


async def collect(t: ChatTarget, fake, turns: list[ChatTurn] | None = None) -> list:
    return [c async for c in adapters.stream_chat(t, turns or [ChatTurn("user", "hi")], client=fake.client())]


# --------------------------------------------------------------------------- 协议解析


async def test_openai_compatible_stream(fake_llm):
    fake_llm.push(["你", "好", "！"], usage=(10, 3))
    chunks = await collect(target(), fake_llm)
    assert "".join(c.text for c in chunks if c.type == "delta") == "你好！"
    usage = next(c for c in chunks if c.type == "usage")
    assert (usage.prompt_tokens, usage.completion_tokens) == (10, 3)
    done = chunks[-1]
    assert done.type == "done" and done.finish_reason == "stop"

    req = fake_llm.requests[0]
    assert req["url"] == "https://llm.test/v1/chat/completions"
    assert req["headers"]["authorization"] == "Bearer sk-test-secret-key"
    assert req["body"]["stream"] is True
    assert req["body"]["model"] == "m1"
    assert req["body"]["messages"] == [{"role": "user", "content": "hi"}]
    assert req["body"]["stream_options"] == {"include_usage": True}


async def test_openai_kind_default_style(fake_llm):
    fake_llm.push(["ok"], usage=(1, 1))
    await collect(target(kind="openai", base_url="https://api.openai.com/v1"), fake_llm)
    assert fake_llm.requests[0]["url"] == "https://api.openai.com/v1/chat/completions"


async def test_anthropic_stream(fake_llm):
    fake_llm.push(["A", "B"], usage=(5, 2))
    t = target(kind="anthropic", base_url="https://api.anthropic.com/v1")
    chunks = await collect(t, fake_llm, [ChatTurn("system", "你是助手"), ChatTurn("user", "hi")])
    assert "".join(c.text for c in chunks if c.type == "delta") == "AB"
    usage = next(c for c in chunks if c.type == "usage")
    assert (usage.prompt_tokens, usage.completion_tokens) == (5, 2)
    assert chunks[-1].type == "done"

    req = fake_llm.requests[0]
    assert req["path"] == "/v1/messages"
    assert req["headers"]["x-api-key"] == "sk-test-secret-key"
    assert req["headers"]["anthropic-version"] == "2023-06-01"
    assert req["body"]["system"] == "你是助手"
    assert req["body"]["messages"] == [{"role": "user", "content": "hi"}]
    assert req["body"]["max_tokens"] == 1024


async def test_gemini4_omits_temperature(fake_llm):
    """Gemini 4 / Helium 已移除 temperature 参数，请求体不得携带。"""
    fake_llm.push(["ok"], usage=(1, 1))
    t = target(kind="gemini", base_url="https://generativelanguage.googleapis.com/v1beta", model="gemini-4-carbon")
    chunks = [c async for c in adapters.stream_chat(t, [ChatTurn("user", "hi")], temperature=0.0, max_tokens=64, client=fake_llm.client())]
    assert "".join(c.text for c in chunks if c.type == "delta") == "ok"
    gen = fake_llm.requests[0]["body"]["generationConfig"]
    assert "temperature" not in gen and gen["maxOutputTokens"] == 64

    fake_llm.push(["ok"], usage=(1, 1))
    t2 = target(kind="gemini", base_url="https://generativelanguage.googleapis.com/v1beta", model="gemini-helium")
    _ = [c async for c in adapters.stream_chat(t2, [ChatTurn("user", "hi")], temperature=0.3, client=fake_llm.client())]
    assert "temperature" not in fake_llm.requests[1]["body"].get("generationConfig", {})


async def test_gemini3_keeps_temperature(fake_llm):
    fake_llm.push(["ok"], usage=(1, 1))
    t = target(kind="gemini", base_url="https://generativelanguage.googleapis.com/v1beta", model="gemini-3.8-flash")
    _ = [c async for c in adapters.stream_chat(t, [ChatTurn("user", "hi")], temperature=0.2, client=fake_llm.client())]
    assert fake_llm.requests[0]["body"]["generationConfig"]["temperature"] == 0.2


async def test_ollama_stream(fake_llm):
    fake_llm.push(["本", "地"], usage=(7, 4))
    t = target(kind="ollama", base_url="http://127.0.0.1:11434", model="qwen2.5")
    chunks = await collect(t, fake_llm)
    assert "".join(c.text for c in chunks if c.type == "delta") == "本地"
    usage = next(c for c in chunks if c.type == "usage")
    assert (usage.prompt_tokens, usage.completion_tokens) == (7, 4)
    assert chunks[-1].type == "done"

    req = fake_llm.requests[0]
    assert req["path"] == "/api/chat"
    assert req["body"]["model"] == "qwen2.5"
    assert req["body"]["stream"] is True


# --------------------------------------------------------------------------- 错误归一化


async def test_http_401_maps_to_invalid_api_key_without_leaking_key(fake_llm):
    fake_llm.push(status=401, error_body="Incorrect API key provided: sk-test-secret-key")
    with pytest.raises(ModelError) as excinfo:
        await collect(target(), fake_llm)
    assert excinfo.value.code == "invalid_api_key"
    assert excinfo.value.status == 401
    assert "sk-test-secret-key" not in excinfo.value.message


@pytest.mark.parametrize(
    ("status", "code"),
    [(404, "not_found"), (429, "rate_limited"), (400, "bad_request"), (500, "provider_unavailable"), (503, "provider_unavailable")],
)
async def test_http_status_mapping(fake_llm, status, code):
    fake_llm.push(status=status, error_body="upstream said no")
    with pytest.raises(ModelError) as excinfo:
        await collect(target(), fake_llm)
    assert excinfo.value.code == code


async def test_mid_stream_error_after_partial_deltas(fake_llm):
    fake_llm.push(["部分", "后续"], error_at=1, error_message="stream broke")
    got: list[str] = []
    with pytest.raises(ModelError) as excinfo:
        async for chunk in adapters.stream_chat(target(), [ChatTurn("user", "hi")], client=fake_llm.client()):
            if chunk.type == "delta":
                got.append(chunk.text)
    assert got == ["部分"]
    assert excinfo.value.code == "provider_error"


async def test_transport_timeout_and_connect_error():
    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    client = httpx.AsyncClient(transport=httpx.MockTransport(timeout_handler))
    with pytest.raises(ModelError) as excinfo:
        async for _ in adapters.stream_chat(target(), [ChatTurn("user", "hi")], client=client):
            pass
    assert excinfo.value.code == "timeout"

    def connect_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    client2 = httpx.AsyncClient(transport=httpx.MockTransport(connect_handler))
    with pytest.raises(ModelError) as excinfo2:
        async for _ in adapters.stream_chat(target(), [ChatTurn("user", "hi")], client=client2):
            pass
    assert excinfo2.value.code == "unreachable"


async def test_unknown_kind(fake_llm):
    with pytest.raises(ModelError) as excinfo:
        await collect(target(kind="martian"), fake_llm)
    assert excinfo.value.code == "unsupported_kind"


# --------------------------------------------------------------------------- Base URL 校验与连通性测试


def test_normalize_base_url():
    assert normalize_base_url("openai", "") == "https://api.openai.com/v1"
    assert normalize_base_url("anthropic", None) == "https://api.anthropic.com/v1"
    assert normalize_base_url("ollama", "") == "http://127.0.0.1:11434"
    assert normalize_base_url("openai_compatible", "https://api.deepseek.com/v1/") == "https://api.deepseek.com/v1"

    bad_cases = [
        ("openai_compatible", ""),
        ("openai", "ftp://example.com"),
        ("openai", "api.example.com/v1"),
        ("openai", "https://user:pass@example.com/v1"),
        ("openai", "https://example.com/v1 bad"),
        ("openai", "javascript:alert(1)"),
        ("openai", "https:///nohost"),
    ]
    for kind, url in bad_cases:
        with pytest.raises(ModelError) as excinfo:
            normalize_base_url(kind, url)
        assert excinfo.value.code in {"invalid_base_url", "unsupported_kind"}, (kind, url)


async def test_test_connection_ok(fake_llm):
    fake_llm.push(["ok"], usage=(4, 1))
    result = await adapters.test_connection(target(), client=fake_llm.client())
    assert result["reply"] == "ok"
    assert result["latency_ms"] >= 0
    assert result["prompt_tokens"] == 4
    assert result["completion_tokens"] == 1
    assert fake_llm.requests[0]["body"]["max_tokens"] == 256


async def test_test_connection_empty_response(fake_llm):
    fake_llm.push([])
    with pytest.raises(ModelError) as excinfo:
        await adapters.test_connection(target(), client=fake_llm.client())
    assert excinfo.value.code == "empty_response"


def test_build_http_client_no_redirects():
    client = build_http_client()
    assert client.follow_redirects is False
    import asyncio

    asyncio.run(client.aclose())


# --------------------------------------------------------------------------- Moonshot / Kimi 温度兼容


async def test_moonshot_temperature_forced_to_one(fake_llm):
    """Kimi K2.6+ 只接受 temperature=1：Moonshot 端点的非 1 温度须归一成 1。"""
    fake_llm.push(["ok"], usage=(1, 1))
    t = target(base_url="https://api.moonshot.cn/v1", model="kimi-k3.1-pro")
    chunks = [c async for c in adapters.stream_chat(t, [ChatTurn("user", "hi")], temperature=0.0, client=fake_llm.client())]
    assert "".join(c.text for c in chunks if c.type == "delta") == "ok"
    assert fake_llm.requests[0]["body"]["temperature"] == 1.0

    fake_llm.push(["ok"], usage=(1, 1))
    chunks = [c async for c in adapters.stream_chat(t, [ChatTurn("user", "hi")], temperature=0.35, client=fake_llm.client())]
    assert fake_llm.requests[1]["body"]["temperature"] == 1.0


async def test_non_moonshot_keeps_requested_temperature(fake_llm):
    fake_llm.push(["ok"], usage=(1, 1))
    t = target(base_url="https://llm.test/v1", model="deepseek-chat")
    _ = [c async for c in adapters.stream_chat(t, [ChatTurn("user", "hi")], temperature=0.2, client=fake_llm.client())]
    assert fake_llm.requests[0]["body"]["temperature"] == 0.2
