"""讨论输出的容错仅用于公开评审内容，不用于工具参数或审批。"""

from __future__ import annotations

from typing import Any

from ..orchestration.plan import extract_json_object
from .normalize import normalize_opinions, normalize_reviews


def _escape_inline_quotes(text: str) -> str:
    """只转义字符串内部明显不可能结束键或值的引号，保留原有反斜杠转义。"""
    out: list[str] = []
    quoted = escaped = False
    for i, char in enumerate(text):
        if escaped:
            escaped = False
        elif quoted and char == "\\":
            escaped = True
        elif char == '"':
            if not quoted:
                quoted = True
            else:
                j = i + 1
                while j < len(text) and text[j].isspace():
                    j += 1
                if j < len(text) and text[j] not in ":,]}":
                    out.append("\\")
                else:
                    quoted = False
        out.append(char)
    return "".join(out)


def read_debate_object(text: str) -> tuple[dict[str, Any] | None, bool]:
    """优先沿用标准解析。只修复完整对象，截断或歧义输入不补写字段。"""
    try:
        data = extract_json_object(text)
        if data is not None:
            return data, False
        start, end = text.find("{"), text.rfind("}")
        if start < 0 or end <= start:
            return None, False
        repaired = _escape_inline_quotes(text[start : end + 1])
        data = extract_json_object(repaired)
        return data, data is not None
    except RecursionError:
        return None, False


def parse_cross_review(
    text: str, *, actors: list[dict[str, Any]], self_id: str
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    data, repaired = read_debate_object(text)
    if data is None or not any(isinstance(data.get(key), list) for key in ("reviews", "opinions")):
        return {"parsed": False, "reviews": []}, []
    reviews = normalize_reviews(data, actors=actors, self_id=self_id)
    opinions = normalize_opinions(data, actors=actors, self_id=self_id)
    return {"parsed": True, "repaired": repaired, "reviews": reviews}, opinions
