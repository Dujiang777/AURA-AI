"""服务器发送事件（SSE）编码工具，供对话流式接口使用。"""

from __future__ import annotations

import json
from typing import Any


def sse_event(payload: dict[str, Any], event_id: int | None = None) -> str:
    """编码为一条 SSE 消息：可选 id + 单行 JSON data + 空行结束。

    data 使用紧凑 JSON（不含裸换行），保证任何 JSON 内容都能安全传输。
    """
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), default=str)
    if event_id is None:
        return f"data: {body}\n\n"
    return f"id: {event_id}\ndata: {body}\n\n"


SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}
