"""附件文本提取 API：前端把本地文件（PDF / DOCX / 文本）以 Base64 送进来，返回纯文本。

安全边界：只解析提取，不执行、不落库；内容按不可信数据处理，仅随消息交给模型作为上下文。
"""

from __future__ import annotations

import base64
import binascii

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from ...projects.extract import ExtractError, extract_text

router = APIRouter(prefix="/extract", tags=["extract"])

MAX_B64 = 12_000_000
MAX_RETURN_CHARS = 60_000


class ExtractRequest(BaseModel):
    model_config = {"extra": "ignore"}

    filename: str = Field(min_length=1, max_length=260)
    content_b64: str = Field(min_length=1, max_length=MAX_B64)


@router.post("")
async def extract_file(payload: ExtractRequest) -> dict:
    try:
        raw = base64.b64decode(payload.content_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="文件内容不是合法的 Base64") from exc
    try:
        result = extract_text(payload.filename, raw)
    except ExtractError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    content = result["content"]
    truncated = len(content) > MAX_RETURN_CHARS
    return {
        "title": result["title"],
        "mime": result["mime"],
        "content": content[:MAX_RETURN_CHARS],
        "chars": len(content),
        "truncated": truncated,
    }
