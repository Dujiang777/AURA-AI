"""统一模型适配层。

所有模型服务都通过 `stream_chat(target, turns)` 暴露同一套流式事件：
    StreamChunk(type="delta", text=...)
    StreamChunk(type="usage", prompt_tokens=..., completion_tokens=...)
    StreamChunk(type="done", finish_reason=...)

支持：OpenAI、OpenAI 兼容服务（DeepSeek 等）、Anthropic、本地 Ollama。
网络错误、鉴权失败、限流等统一映射为 ModelError（中文、面向用户、不含密钥）。
"""

from __future__ import annotations

import json
import time
from typing import Any, AsyncIterator

import httpx

from ..tower.meter import observe
from .base import (
    ChatTarget,
    ChatTurn,
    ModelError,
    StreamChunk,
    build_http_client,
    iter_sse,
    map_http_error,
    map_transport_error,
)


class _BaseAdapter:
    def __init__(self, *, base_url: str, api_key: str | None) -> None:
        self.base_url = (base_url or "").rstrip("/")
        self.api_key = (api_key or "").strip() or None

    def stream(
        self,
        turns: list[ChatTurn],
        *,
        model: str,
        temperature: float | None,
        max_tokens: int | None,
        client: httpx.AsyncClient,
    ) -> AsyncIterator[StreamChunk]:  # pragma: no cover - 抽象方法
        raise NotImplementedError


class OpenAICompatAdapter(_BaseAdapter):
    """OpenAI Chat Completions 流式协议（也适用于 DeepSeek 等兼容服务）。"""

    def __init__(self, *, base_url: str, api_key: str | None, kind: str) -> None:
        super().__init__(base_url=base_url, api_key=api_key)
        self.kind = kind

    def _normalize_temperature(self, model: str, temperature: float | None) -> float | None:
        """Moonshot / Kimi 的 K2.6+ 模型只接受 temperature=1（其他值上游直接 400）。

        按 Base URL 识别服务商，只对 Moonshot 端点覆写，不按模型名猜测第三方兼容服务。
        """
        if temperature is None:
            return None
        if "moonshot" in self.base_url.lower():
            return 1.0
        return temperature

    async def stream(
        self,
        turns: list[ChatTurn],
        *,
        model: str,
        temperature: float | None,
        max_tokens: int | None,
        client: httpx.AsyncClient,
    ) -> AsyncIterator[StreamChunk]:
        payload: dict[str, Any] = {
            "model": model,
            "messages": [{"role": t.role, "content": t.content} for t in turns],
            "stream": True,
        }
        if self.kind in {"openai", "openai_compatible"}:
            payload["stream_options"] = {"include_usage": True}
        temperature = self._normalize_temperature(model, temperature)
        if temperature is not None:
            payload["temperature"] = temperature
        if max_tokens:
            payload["max_tokens"] = max_tokens

        headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        prompt_tokens = 0
        completion_tokens = 0
        cached = billed = None
        finish_reason = ""
        try:
            async with client.stream(
                "POST", f"{self.base_url}/chat/completions", json=payload, headers=headers
            ) as resp:
                if resp.status_code >= 400:
                    body = (await resp.aread()).decode("utf-8", "replace")
                    raise map_http_error(resp.status_code, body)
                async for _event, data in iter_sse(resp):
                    if data.strip() == "[DONE]":
                        break
                    try:
                        chunk = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(chunk, dict):
                        continue
                    if chunk.get("error"):
                        err = chunk["error"]
                        msg = err.get("message") if isinstance(err, dict) else str(err)
                        raise ModelError("provider_error", f"模型服务返回错误：{str(msg)[:200]}")
                    usage = chunk.get("usage")
                    if isinstance(usage, dict):
                        details = usage.get("prompt_tokens_details") or {}
                        cached = details.get("cached_tokens", usage.get("prompt_cache_hit_tokens", cached))
                        amount, currency = usage.get("cost"), usage.get("currency")
                        if isinstance(amount, (int, float)) and isinstance(currency, str) and currency.isalpha() and len(currency)==3:
                            billed = (amount, currency.upper())
                        prompt_tokens = int(usage.get("prompt_tokens") or 0) or prompt_tokens
                        completion_tokens = int(usage.get("completion_tokens") or 0) or completion_tokens
                    for choice in chunk.get("choices") or []:
                        if not isinstance(choice, dict):
                            continue
                        delta = choice.get("delta") or {}
                        text = delta.get("content")
                        if isinstance(text, str) and text:
                            yield StreamChunk("delta", text=text)
                        if choice.get("finish_reason"):
                            finish_reason = str(choice["finish_reason"])
        except ModelError:
            raise
        except httpx.HTTPError as exc:
            raise map_transport_error(exc) from exc

        if prompt_tokens or completion_tokens:
            yield StreamChunk("usage", prompt_tokens=prompt_tokens, completion_tokens=completion_tokens,
                              cached_tokens=cached if isinstance(cached,int) else None, billed=billed)
        yield StreamChunk("done", finish_reason=finish_reason or "stop")


class AnthropicAdapter(_BaseAdapter):
    """Anthropic Messages API 流式协议。"""

    ANTHROPIC_VERSION = "2023-06-01"

    async def stream(
        self,
        turns: list[ChatTurn],
        *,
        model: str,
        temperature: float | None,
        max_tokens: int | None,
        client: httpx.AsyncClient,
    ) -> AsyncIterator[StreamChunk]:
        system_parts = [t.content for t in turns if t.role == "system" and t.content]
        messages = [
            {"role": "assistant" if t.role == "assistant" else "user", "content": t.content}
            for t in turns
            if t.role != "system"
        ]
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "max_tokens": max_tokens or 1024,
            "stream": True,
        }
        if system_parts:
            payload["system"] = "\n\n".join(system_parts)
        if temperature is not None:
            payload["temperature"] = temperature

        headers = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "anthropic-version": self.ANTHROPIC_VERSION,
        }
        if self.api_key:
            headers["x-api-key"] = self.api_key

        prompt_tokens = 0
        completion_tokens = 0
        cached = billed = None
        finish_reason = ""
        try:
            async with client.stream(
                "POST", f"{self.base_url}/messages", json=payload, headers=headers
            ) as resp:
                if resp.status_code >= 400:
                    body = (await resp.aread()).decode("utf-8", "replace")
                    raise map_http_error(resp.status_code, body)
                async for event, data in iter_sse(resp):
                    if not data.strip():
                        continue
                    try:
                        obj = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(obj, dict):
                        continue
                    etype = str(obj.get("type") or event or "")
                    if etype == "message_start":
                        usage = (obj.get("message") or {}).get("usage") or {}
                        cached = usage.get("cache_read_input_tokens")
                        prompt_tokens = (int(usage.get("input_tokens") or 0) + int(cached or 0)
                                         + int(usage.get("cache_creation_input_tokens") or 0)) or prompt_tokens
                    elif etype == "content_block_delta":
                        delta = obj.get("delta") or {}
                        if delta.get("type") == "text_delta":
                            text = delta.get("text")
                            if isinstance(text, str) and text:
                                yield StreamChunk("delta", text=text)
                    elif etype == "message_delta":
                        usage = obj.get("usage") or {}
                        completion_tokens = int(usage.get("output_tokens") or 0) or completion_tokens
                        delta = obj.get("delta") or {}
                        if delta.get("stop_reason"):
                            finish_reason = str(delta["stop_reason"])
                    elif etype == "message_stop":
                        break
                    elif etype == "error":
                        err = obj.get("error") or {}
                        msg = err.get("message") if isinstance(err, dict) else str(err)
                        raise ModelError("provider_error", f"模型服务返回错误：{str(msg)[:200]}")
        except ModelError:
            raise
        except httpx.HTTPError as exc:
            raise map_transport_error(exc) from exc

        if prompt_tokens or completion_tokens:
            yield StreamChunk("usage", prompt_tokens=prompt_tokens, completion_tokens=completion_tokens,
                              cached_tokens=cached if isinstance(cached,int) else None, billed=billed)
        yield StreamChunk("done", finish_reason=finish_reason or "stop")


class GeminiAdapter(_BaseAdapter):
    """Google Gemini generateContent 流式协议（`models/{model}:streamGenerateContent?alt=sse`）。"""

    @staticmethod
    def _accepts_temperature(model: str) -> bool:
        """Gemini 4 / Helium 已移除 temperature 参数，传入可能被上游按未知字段拒绝。"""
        name = (model or "").strip().lower()
        return not (name.startswith("gemini-4") or name.startswith("gemini-helium"))

    async def stream(
        self,
        turns: list[ChatTurn],
        *,
        model: str,
        temperature: float | None,
        max_tokens: int | None,
        client: httpx.AsyncClient,
    ) -> AsyncIterator[StreamChunk]:
        system_parts = [t.content for t in turns if t.role == "system" and t.content]
        contents: list[dict[str, Any]] = []
        for t in turns:
            if t.role == "system":
                continue
            role = "model" if t.role == "assistant" else "user"
            contents.append({"role": role, "parts": [{"text": t.content}]})
        payload: dict[str, Any] = {"contents": contents}
        if system_parts:
            payload["systemInstruction"] = {"parts": [{"text": "\n\n".join(system_parts)}]}
        generation: dict[str, Any] = {}
        if temperature is not None and self._accepts_temperature(model):
            generation["temperature"] = temperature
        if max_tokens:
            generation["maxOutputTokens"] = max_tokens
        if generation:
            payload["generationConfig"] = generation

        headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
        if self.api_key:
            headers["x-goog-api-key"] = self.api_key
        url = f"{self.base_url}/models/{model}:streamGenerateContent?alt=sse"

        prompt_tokens = 0
        completion_tokens = 0
        cached = billed = None
        finish_reason = ""
        try:
            async with client.stream("POST", url, json=payload, headers=headers) as resp:
                if resp.status_code >= 400:
                    body = (await resp.aread()).decode("utf-8", "replace")
                    if resp.status_code == 400 and "API_KEY_INVALID" in body:
                        raise ModelError("invalid_api_key", "API Key 无效（Gemini 返回 API_KEY_INVALID）", 400)
                    raise map_http_error(resp.status_code, body)
                async for _event, data in iter_sse(resp):
                    if not data.strip():
                        continue
                    try:
                        obj = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(obj, dict):
                        continue
                    if obj.get("error"):
                        err = obj["error"]
                        msg = err.get("message") if isinstance(err, dict) else str(err)
                        raise ModelError("provider_error", f"模型服务返回错误：{str(msg)[:200]}")
                    usage = obj.get("usageMetadata")
                    if isinstance(usage, dict):
                        cached = usage.get("cachedContentTokenCount",cached)
                        prompt_tokens = int(usage.get("promptTokenCount") or 0) or prompt_tokens
                        completion_tokens = int(usage.get("candidatesTokenCount") or 0) + int(usage.get("thoughtsTokenCount") or 0) or completion_tokens
                    for cand in obj.get("candidates") or []:
                        if not isinstance(cand, dict):
                            continue
                        content = cand.get("content") or {}
                        for part in content.get("parts") or []:
                            text = part.get("text") if isinstance(part, dict) else None
                            if isinstance(text, str) and text:
                                yield StreamChunk("delta", text=text)
                        if cand.get("finishReason"):
                            finish_reason = str(cand["finishReason"])
        except ModelError:
            raise
        except httpx.HTTPError as exc:
            raise map_transport_error(exc) from exc

        if prompt_tokens or completion_tokens:
            yield StreamChunk("usage", prompt_tokens=prompt_tokens, completion_tokens=completion_tokens,
                              cached_tokens=cached if isinstance(cached,int) else None, billed=billed)
        yield StreamChunk("done", finish_reason=finish_reason or "stop")


class OllamaAdapter(_BaseAdapter):
    """本地 Ollama /api/chat NDJSON 流式协议。"""

    async def stream(
        self,
        turns: list[ChatTurn],
        *,
        model: str,
        temperature: float | None,
        max_tokens: int | None,
        client: httpx.AsyncClient,
    ) -> AsyncIterator[StreamChunk]:
        payload: dict[str, Any] = {
            "model": model,
            "messages": [{"role": t.role, "content": t.content} for t in turns],
            "stream": True,
        }
        options: dict[str, Any] = {}
        if temperature is not None:
            options["temperature"] = temperature
        if max_tokens:
            options["num_predict"] = max_tokens
        if options:
            payload["options"] = options

        headers = {"Content-Type": "application/json", "Accept": "application/x-ndjson"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        prompt_tokens = 0
        completion_tokens = 0
        cached = billed = None
        finish_reason = ""
        try:
            async with client.stream(
                "POST", f"{self.base_url}/api/chat", json=payload, headers=headers
            ) as resp:
                if resp.status_code >= 400:
                    body = (await resp.aread()).decode("utf-8", "replace")
                    raise map_http_error(resp.status_code, body)
                async for line in resp.aiter_lines():
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if not isinstance(obj, dict):
                        continue
                    if obj.get("error"):
                        raise ModelError("provider_error", f"模型服务返回错误：{str(obj['error'])[:200]}")
                    message = obj.get("message") or {}
                    text = message.get("content")
                    if isinstance(text, str) and text:
                        yield StreamChunk("delta", text=text)
                    if obj.get("done"):
                        prompt_tokens = int(obj.get("prompt_eval_count") or 0)
                        completion_tokens = int(obj.get("eval_count") or 0)
                        finish_reason = str(obj.get("done_reason") or "stop")
                        break
        except ModelError:
            raise
        except httpx.HTTPError as exc:
            raise map_transport_error(exc) from exc

        if prompt_tokens or completion_tokens:
            yield StreamChunk("usage", prompt_tokens=prompt_tokens, completion_tokens=completion_tokens,
                              cached_tokens=cached if isinstance(cached,int) else None, billed=billed)
        yield StreamChunk("done", finish_reason=finish_reason or "stop")


def create_adapter(kind: str, *, base_url: str, api_key: str | None) -> _BaseAdapter:
    if kind in {"openai", "openai_compatible"}:
        return OpenAICompatAdapter(base_url=base_url, api_key=api_key, kind=kind)
    if kind == "anthropic":
        return AnthropicAdapter(base_url=base_url, api_key=api_key)
    if kind == "gemini":
        return GeminiAdapter(base_url=base_url, api_key=api_key)
    if kind == "ollama":
        return OllamaAdapter(base_url=base_url, api_key=api_key)
    raise ModelError("unsupported_kind", f"不支持的模型服务类型：{kind}")


async def stream_chat(
    target: ChatTarget,
    turns: list[ChatTurn],
    *,
    temperature: float | None = None,
    max_tokens: int | None = None,
    client: httpx.AsyncClient | None = None,
    trace: tuple = ("probe", None, None, "probe"),
) -> AsyncIterator[StreamChunk]:
    """按目标配置选择适配器并流式产出统一事件；调用方负责消费与取消。"""
    if not target.base_url:
        raise ModelError("invalid_base_url", "模型服务的 Base URL 为空")
    owned = client is None
    if client is None:
        client = build_http_client(trust_env=False) if httpx.URL(target.base_url).host in {"127.0.0.1", "::1"} else build_http_client()
    try:
        adapter = create_adapter(target.kind, base_url=target.base_url, api_key=target.api_key)
        from ..skills.runtime import assist
        async with assist(turns, trace, target) as active_turns:
            stream = adapter.stream(
                active_turns, model=target.model, temperature=temperature, max_tokens=max_tokens, client=client
            )
            async for chunk in observe(stream, target, active_turns, trace):
                yield chunk
    finally:
        if owned:
            await client.aclose()


async def test_connection(target: ChatTarget, *, client: httpx.AsyncClient | None = None) -> dict:
    """最小化连通性测试：发送一个极短请求并累计回复，返回耗时与用量。"""
    started = time.perf_counter()
    owned = client is None
    if client is None:
        client = build_http_client(httpx.Timeout(connect=8.0, read=25.0, write=10.0, pool=8.0))
    parts: list[str] = []
    prompt_tokens = 0
    completion_tokens = 0
    try:
        async for chunk in stream_chat(
            target,
            [ChatTurn("user", "请只回复：ok")],
            temperature=0.0,
            # 推理型模型（Kimi K2.6+ / K3 等）会先输出 reasoning_content 再给 content，
            # 16 token 会被推理过程全部吃掉导致误报「空回复」；留足预算。
            max_tokens=256,
            client=client,
        ):
            if chunk.type == "delta":
                parts.append(chunk.text)
            elif chunk.type == "usage":
                prompt_tokens = chunk.prompt_tokens
                completion_tokens = chunk.completion_tokens
    finally:
        if owned:
            await client.aclose()
    reply = "".join(parts).strip()
    if not reply:
        raise ModelError("empty_response", "模型服务已连接，但没有返回任何内容，请检查模型名称是否正确")
    return {
        "reply": reply[:200],
        "latency_ms": int((time.perf_counter() - started) * 1000),
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
    }


async def list_remote_models(target: ChatTarget, *, client: httpx.AsyncClient | None = None) -> list[str]:
    """从供应商官方接口拉取模型 ID 列表；失败抛出 ModelError（中文、可直接展示）。"""
    if not target.base_url:
        raise ModelError("invalid_base_url", "模型服务的 Base URL 为空")
    kind = target.kind
    if kind != "ollama" and not target.api_key:
        raise ModelError("missing_api_key", "尚未配置 API Key，无法获取模型列表")
    owned = client is None
    if client is None:
        client = build_http_client(httpx.Timeout(connect=8.0, read=20.0, write=10.0, pool=8.0))
    try:
        if kind in {"openai", "openai_compatible"}:
            headers = {"Accept": "application/json"}
            if target.api_key:
                headers["Authorization"] = f"Bearer {target.api_key}"
            resp = await client.get(f"{target.base_url}/models", headers=headers)
            ids = _extract_model_ids(resp, lambda data: [m.get("id") for m in data.get("data", []) if isinstance(m, dict)])
        elif kind == "anthropic":
            headers = {"Accept": "application/json", "anthropic-version": "2023-06-01"}
            if target.api_key:
                headers["x-api-key"] = target.api_key
            resp = await client.get(f"{target.base_url}/models?limit=100", headers=headers)
            ids = _extract_model_ids(resp, lambda data: [m.get("id") for m in data.get("data", []) if isinstance(m, dict)])
        elif kind == "gemini":
            headers = {"Accept": "application/json"}
            if target.api_key:
                headers["x-goog-api-key"] = target.api_key
            resp = await client.get(f"{target.base_url}/models?pageSize=100", headers=headers)
            ids = _extract_model_ids(
                resp,
                lambda data: [str(m.get("name", "")).split("/")[-1] for m in data.get("models", []) if isinstance(m, dict)],
            )
        elif kind == "ollama":
            resp = await client.get(f"{target.base_url}/api/tags", headers={"Accept": "application/json"})
            ids = _extract_model_ids(resp, lambda data: [m.get("name") for m in data.get("models", []) if isinstance(m, dict)])
        else:
            raise ModelError("unsupported_kind", f"不支持从该类型服务获取模型列表：{kind}")
    except ModelError:
        raise
    except httpx.HTTPError as exc:
        raise map_transport_error(exc) from exc
    finally:
        if owned:
            await client.aclose()

    out: list[str] = []
    for raw in ids:
        name = str(raw or "").strip()
        if name and name not in out:
            out.append(name[:120])
    if not out:
        raise ModelError("empty_model_list", "供应商接口没有返回可用模型，请手动填写模型 ID")
    return out[:100]


def _extract_model_ids(resp: httpx.Response, pick) -> list[str]:  # noqa: ANN001
    if resp.status_code >= 400:
        raise map_http_error(resp.status_code, resp.text)
    try:
        data = resp.json()
    except (json.JSONDecodeError, ValueError) as exc:
        raise ModelError("bad_response", "供应商返回的模型列表不是合法 JSON") from exc
    if not isinstance(data, dict):
        raise ModelError("bad_response", "供应商返回的模型列表格式无法识别")
    return [str(x) for x in (pick(data) or []) if x]
