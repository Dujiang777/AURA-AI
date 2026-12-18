"""可编程的假模型服务（httpx.MockTransport），用于确定性测试适配层、对话与多模型讨论。

按请求路径自动模拟：
    POST /chat/completions                       → OpenAI 兼容 SSE
    POST /messages                               → Anthropic SSE
    POST /api/chat                               → Ollama NDJSON
    POST /models/{model}:streamGenerateContent   → Gemini SSE
    GET  /models  /api/tags                      → 远端模型列表

脚本通过 `fake.push({...})` 逐次入队；支持：
- `match_model="模型名"`：按请求里的模型选择脚本（多模型并发时保证确定性；Gemini 从 URL 取模型名）；
- `delay=s`：返回前等待（用于暂停 / 取消 / 失败后重试的时序测试）；
- `status=500` / `error_at=i`：模拟调用失败。
`fake.requests` 记录收到的所有请求。
"""

from __future__ import annotations

import asyncio
import json

import httpx


class FakeLLM:
    def __init__(self) -> None:
        self.script: list[dict] = []
        self.requests: list[dict] = []
        self.models_payload: dict | None = None
        self.models_status: int = 200
        self.tags_payload: dict | None = None

    # ---------- 脚本构造 ----------
    def push(self, texts: list[str] | None = None, **extra) -> None:
        step: dict = {"texts": texts if texts is not None else ["好的"]}
        step.update(extra)
        self.script.append(step)

    # ---------- 协议编码 ----------
    @staticmethod
    def _openai(step: dict) -> str:
        texts: list[str] = step.get("texts", ["好的"])
        prompt, completion = step.get("usage", (12, 8))
        error_at = step.get("error_at")
        out: list[str] = []
        for i, text in enumerate(texts):
            if error_at is not None and i == error_at:
                err = {"error": {"message": step.get("error_message", "mock stream failure")}}
                out.append(f"data: {json.dumps(err, ensure_ascii=False)}\n\n")
                out.append("data: [DONE]\n\n")
                return "".join(out)
            chunk = {"choices": [{"delta": {"content": text}, "finish_reason": None}]}
            out.append(f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n")
        out.append(f"data: {json.dumps({'choices': [{'delta': {}, 'finish_reason': 'stop'}]})}\n\n")
        usage = {"choices": [], "usage": {"prompt_tokens": prompt, "completion_tokens": completion}}
        out.append(f"data: {json.dumps(usage)}\n\n")
        out.append("data: [DONE]\n\n")
        return "".join(out)

    @staticmethod
    def _anthropic(step: dict) -> str:
        texts: list[str] = step.get("texts", ["好的"])
        prompt, completion = step.get("usage", (12, 8))
        out: list[str] = []
        out.append("event: message_start\n")
        out.append(
            "data: "
            + json.dumps({"type": "message_start", "message": {"id": "msg_1", "usage": {"input_tokens": prompt}}})
            + "\n\n"
        )
        for text in texts:
            out.append("event: content_block_delta\n")
            out.append(
                "data: "
                + json.dumps(
                    {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}},
                    ensure_ascii=False,
                )
                + "\n\n"
            )
        out.append("event: message_delta\n")
        out.append(
            "data: "
            + json.dumps(
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn"},
                    "usage": {"output_tokens": completion},
                }
            )
            + "\n\n"
        )
        out.append("event: message_stop\n")
        out.append("data: " + json.dumps({"type": "message_stop"}) + "\n\n")
        return "".join(out)

    @staticmethod
    def _ollama(step: dict) -> str:
        texts: list[str] = step.get("texts", ["好的"])
        prompt, completion = step.get("usage", (12, 8))
        lines: list[str] = []
        for text in texts:
            lines.append(json.dumps({"message": {"role": "assistant", "content": text}, "done": False}, ensure_ascii=False))
        lines.append(
            json.dumps(
                {
                    "message": {"role": "assistant", "content": ""},
                    "done": True,
                    "done_reason": "stop",
                    "prompt_eval_count": prompt,
                    "eval_count": completion,
                }
            )
        )
        return "\n".join(lines) + "\n"

    @staticmethod
    def _gemini(step: dict) -> str:
        texts: list[str] = step.get("texts", ["好的"])
        prompt, completion = step.get("usage", (12, 8))
        out: list[str] = []
        for text in texts:
            chunk = {"candidates": [{"content": {"parts": [{"text": text}]}}]}
            out.append(f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n")
        final = {
            "candidates": [{"content": {"parts": []}, "finishReason": "STOP"}],
            "usageMetadata": {"promptTokenCount": prompt, "candidatesTokenCount": completion},
        }
        out.append(f"data: {json.dumps(final, ensure_ascii=False)}\n\n")
        return "".join(out)

    # ---------- 传输层 ----------
    def _pick_step(self, model: str) -> dict | None:
        if not self.script:
            return None
        for i, step in enumerate(self.script):
            if step.get("match_model") and step["match_model"] == model:
                return self.script.pop(i)
        if not any(step.get("match_model") for step in self.script):
            return self.script.pop(0)
        return None

    async def handler(self, request: httpx.Request) -> httpx.Response:
        try:
            body = json.loads(request.content.decode("utf-8")) if request.content else {}
        except (json.JSONDecodeError, UnicodeDecodeError):
            body = {}
        path = request.url.path
        self.requests.append(
            {"method": request.method, "url": str(request.url), "path": path, "headers": dict(request.headers), "body": body}
        )

        # GET：远端模型列表（不消耗脚本）
        if request.method == "GET":
            if path.endswith("/models"):
                if self.models_status >= 400:
                    return httpx.Response(self.models_status, json={"error": {"message": "mock list error"}})
                payload = self.models_payload or {"data": [{"id": "model-a"}, {"id": "model-b"}]}
                return httpx.Response(200, json=payload)
            if path.endswith("/api/tags"):
                return httpx.Response(200, json=self.tags_payload or {"models": [{"name": "qwen2.5"}, {"name": "llama3.1"}]})
            return httpx.Response(404, json={"error": {"message": f"unexpected GET {path}"}})

        model = str(body.get("model") or "")
        if ":streamGenerateContent" in path:
            # /models/<model>:streamGenerateContent
            segment = path.split("/models/", 1)[-1].split(":streamGenerateContent", 1)[0]
            model = segment
        step = self._pick_step(model) or {"texts": ["好的"]}

        delay = float(step.get("delay", 0) or 0)
        if delay > 0:
            await asyncio.sleep(delay)

        status = int(step.get("status", 200))
        if status >= 400:
            return httpx.Response(status, json={"error": {"message": step.get("error_body", "mock error")}})

        if path.endswith("/chat/completions"):
            return httpx.Response(
                200, headers={"content-type": "text/event-stream"}, content=self._openai(step).encode("utf-8")
            )
        if path.endswith("/messages"):
            return httpx.Response(
                200, headers={"content-type": "text/event-stream"}, content=self._anthropic(step).encode("utf-8")
            )
        if path.endswith("/api/chat"):
            return httpx.Response(
                200, headers={"content-type": "application/x-ndjson"}, content=self._ollama(step).encode("utf-8")
            )
        if ":streamGenerateContent" in path:
            return httpx.Response(
                200, headers={"content-type": "text/event-stream"}, content=self._gemini(step).encode("utf-8")
            )
        return httpx.Response(404, json={"error": {"message": f"unexpected path {path}"}})

    def client(self, timeout: httpx.Timeout | None = None) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(self.handler), timeout=timeout or 30.0)
