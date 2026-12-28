"""统一模型适配层的基础类型与工具。"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import AsyncIterator

import httpx

# 各类型服务的默认 Base URL（openai_compatible 必须由用户填写）
DEFAULT_BASE_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
    "openai_compatible": "",
    "ollama": "http://127.0.0.1:11434",
}
SUPPORTED_KINDS = tuple(DEFAULT_BASE_URLS)
KIND_LABELS: dict[str, str] = {
    "openai": "OpenAI",
    "anthropic": "Anthropic",
    "gemini": "Google Gemini",
    "openai_compatible": "OpenAI 兼容",
    "ollama": "Ollama（本地）",
}

# 统一适配层的能力标记：不支持的能力必须如实标 false，不假装支持
ADAPTER_CAPABILITIES: dict[str, dict[str, bool]] = {
    "openai": {"chat": True, "stream": True, "usage": True, "tools": False, "structured_output": False},
    "anthropic": {"chat": True, "stream": True, "usage": True, "tools": False, "structured_output": False},
    "gemini": {"chat": True, "stream": True, "usage": True, "tools": False, "structured_output": False},
    "openai_compatible": {"chat": True, "stream": True, "usage": True, "tools": False, "structured_output": False},
    "ollama": {"chat": True, "stream": True, "usage": True, "tools": False, "structured_output": False},
}

# 模型供应商预置：厂商 → 协议类型 / 默认 Base URL / 常见模型（供界面快速填入，不限制用户手填）
VENDOR_PRESETS: dict[str, dict] = {
    # 2026-12 核对：旗舰 Astra / 日常 Sol / 快速 Terra / 高吞吐 Luna（GPT-4o 系列已下架）
    "openai": {
        "label": "OpenAI",
        "kind": "openai",
        "base_url": "https://api.openai.com/v1",
        "models": ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna", "gpt-6.3-astra"],
    },
    # 2026-12 核对：Claude Fable 5.2 / Opus 5.5 / Sonnet 5.5 / Haiku 5.5
    "anthropic": {
        "label": "Anthropic",
        "kind": "anthropic",
        "base_url": "https://api.anthropic.com/v1",
        "models": ["claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-fable-5-2"],
    },
    # 2026-12 核对：Gemini 4 Carbon / 3.8 Flash / 3.5 Flash-Lite（2.5 系列已弃用）
    "google": {
        "label": "Google Gemini",
        "kind": "gemini",
        "base_url": "https://generativelanguage.googleapis.com/v1beta",
        "models": ["gemini-3.8-flash", "gemini-4-carbon", "gemini-3.5-flash-lite"],
    },
    # 2026-12 核对：官方 API 仅 deepseek-flash 与 deepseek-v4-pro
    "deepseek": {
        "label": "DeepSeek",
        "kind": "openai_compatible",
        "base_url": "https://api.deepseek.com/v1",
        "models": ["deepseek-flash", "deepseek-v4-pro"],
    },
    # 2026-12 实测：GLM-5.4 旗舰 / GLM-5 / GLM-5.2 均可用（GLM-4.7-Flash 免费档实测 429 高并发限流，不列入预置）
    "zhipu": {
        "label": "智谱 AI",
        "kind": "openai_compatible",
        "base_url": "https://open.bigmodel.cn/api/paas/v4",
        "models": ["glm-5.4", "glm-5", "glm-5.2"],
    },
    # 2026-12 核对：Qwen4-Max / Qwen3.8-Flash / Qwen3.8-Max
    "qwen": {
        "label": "通义千问",
        "kind": "openai_compatible",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "models": ["qwen4-max", "qwen3.8-flash", "qwen3.8-max"],
    },
    "moonshot": {
        "label": "月之暗面",
        "kind": "openai_compatible",
        "base_url": "https://api.moonshot.cn/v1",
        "models": ["kimi-k3.1-pro", "kimi-k3"],
    },
    "xiaomi": {
        "label": "小米 MiMo",
        "kind": "openai_compatible",
        "base_url": "https://api.xiaomimimo.com/v1",
        "models": ["mimo-v2.6-flash", "mimo-v2.6-pro", "mimo-v2.6-pro-ultraspeed"],
    },
    # 2026-12 核对：Ollama 当前库内可拉取的热门开源模型
    "ollama": {
        "label": "Ollama（本地）",
        "kind": "ollama",
        "base_url": "http://127.0.0.1:11434",
        "models": ["qwen3.8", "gpt-oss:20b", "qwen4"],
    },
    "openai_compatible": {
        "label": "OpenAI 兼容",
        "kind": "openai_compatible",
        "base_url": "",
        "models": [],
    },
    "custom": {
        "label": "自定义服务",
        "kind": "openai_compatible",
        "base_url": "",
        "models": [],
    },
}


@dataclass(slots=True)
class ChatTurn:
    role: str  # user | assistant | system
    content: str


@dataclass(slots=True)
class StreamChunk:
    """适配器向上层输出的统一事件：delta 文本增量 / usage 用量 / done 结束。"""

    type: str
    text: str = ""
    prompt_tokens: int = 0
    completion_tokens: int = 0
    finish_reason: str = ""
    cached_tokens: int | None = None
    billed: tuple[float, str] | None = None


class ModelError(Exception):
    """模型调用的统一错误类型；message 面向用户，不包含任何密钥。"""

    def __init__(self, code: str, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status

    def to_dict(self) -> dict:
        return {"code": self.code, "message": self.message}


@dataclass(slots=True)
class ChatTarget:
    """一次对话请求所需的模型服务解析结果。"""

    provider_id: str
    provider_name: str
    kind: str
    base_url: str
    api_key: str | None
    model: str


def normalize_base_url(kind: str, raw: str | None) -> str:
    """校验并规范化 Base URL：仅 http/https、不得内嵌账号密码、不得含空白。"""
    url = (raw or "").strip() or DEFAULT_BASE_URLS.get(kind, "")
    if kind not in DEFAULT_BASE_URLS:
        raise ModelError("unsupported_kind", f"不支持的模型服务类型：{kind}")
    if not url:
        raise ModelError("invalid_base_url", "该类型的服务需要填写 Base URL，例如 https://api.example.com/v1")
    if any(ch in url for ch in ("\n", "\r", "\t", " ", "\x00")):
        raise ModelError("invalid_base_url", "Base URL 不能包含空白或控制字符")
    if "://" not in url:
        raise ModelError("invalid_base_url", "Base URL 必须以 http:// 或 https:// 开头")
    scheme, rest = url.split("://", 1)
    scheme = scheme.lower()
    if scheme not in {"http", "https"}:
        raise ModelError("invalid_base_url", "Base URL 只支持 http 或 https 协议")
    authority = rest.split("/", 1)[0]
    if not authority or authority.startswith(":"):
        raise ModelError("invalid_base_url", "Base URL 缺少主机名")
    if "@" in authority:
        raise ModelError("invalid_base_url", "Base URL 不能内嵌账号或密码，请把 API Key 单独填写")
    if len(url) > 300:
        raise ModelError("invalid_base_url", "Base URL 过长（上限 300 字符）")
    return url.rstrip("/")


def build_http_client(timeout: httpx.Timeout | None = None, *, trust_env: bool = True) -> httpx.AsyncClient:
    """模型调用专用 HTTP 客户端：独立超时、不跟随重定向（避免被引向任意地址）。"""
    return httpx.AsyncClient(
        timeout=timeout
        or httpx.Timeout(connect=10.0, read=120.0, write=20.0, pool=10.0),
        follow_redirects=False,
        trust_env=trust_env,
    )


async def iter_sse(response: httpx.Response) -> AsyncIterator[tuple[str | None, str]]:
    """解析 SSE 流，产出 (event, data)。多行 data 以换行拼接，注释行忽略。"""
    event_name: str | None = None
    data_lines: list[str] = []
    async for raw in response.aiter_lines():
        line = raw.rstrip("\r")
        if line == "":
            if data_lines:
                yield event_name, "\n".join(data_lines)
            event_name, data_lines = None, []
            continue
        if line.startswith(":"):
            continue
        if line.startswith("event:"):
            event_name = line[6:].strip()
        elif line.startswith("data:"):
            value = line[5:]
            if value.startswith(" "):
                value = value[1:]
            data_lines.append(value)
    if data_lines:
        yield event_name, "\n".join(data_lines)


def extract_error_snippet(body: str, limit: int = 240) -> str:
    """从错误响应体中尽量提取可读信息，去掉潜在的长文本。"""
    text = (body or "").strip()
    if not text:
        return "（无响应体）"
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            err = data.get("error")
            if isinstance(err, dict):
                msg = err.get("message") or err.get("type") or ""
                if msg:
                    return str(msg)[:limit]
            if isinstance(err, str):
                return err[:limit]
            msg = data.get("message") or data.get("detail") or ""
            if msg:
                return str(msg)[:limit]
    except (json.JSONDecodeError, ValueError):
        pass
    return text[:limit].replace("\n", " ")


def map_http_error(status: int, body: str) -> ModelError:
    snippet = extract_error_snippet(body)
    if status in (401, 403):
        return ModelError("invalid_api_key", "API Key 无效或没有该模型的访问权限（HTTP 401/403）", status)
    if status == 404:
        return ModelError("not_found", "接口或模型不存在，请检查 Base URL 与模型名称（HTTP 404）", status)
    if status == 429:
        return ModelError("rate_limited", "模型服务限流或额度不足，请稍后重试（HTTP 429）", status)
    if status == 400 or status == 422:
        return ModelError("bad_request", f"模型服务拒绝了请求：{snippet}", status)
    if status in (301, 302, 303, 307, 308):
        return ModelError("unexpected_redirect", "模型服务返回了重定向，已拒绝跟随；请直接填写最终 Base URL", status)
    if status >= 500:
        return ModelError("provider_unavailable", f"模型服务暂时不可用（HTTP {status}）", status)
    return ModelError("provider_error", f"模型服务返回 HTTP {status}：{snippet}", status)


def map_transport_error(exc: BaseException) -> ModelError:
    if isinstance(exc, httpx.TimeoutException):
        return ModelError("timeout", "模型服务响应超时，请稍后重试或检查网络")
    if isinstance(exc, httpx.ConnectError):
        return ModelError("unreachable", "无法连接模型服务，请检查网络、代理与 Base URL")
    if isinstance(exc, httpx.HTTPError):
        return ModelError("network_error", "调用模型服务时发生网络异常")
    return ModelError("unknown_error", "调用模型服务时发生未知错误")
