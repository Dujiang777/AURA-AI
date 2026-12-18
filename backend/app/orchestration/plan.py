"""结构化方案（tasks.plan_json）的 Pydantic 模型与归一化。

Agent 的输出只是提案：无论模型返回什么字段（例如伪造的 `approved: true`），
都会被 `Plan` 的 extra="ignore" 丢弃，任务状态机只由后端代码推进。
"""

from __future__ import annotations

import json
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from ..agents.presets import AGENT_BY_KEY, PERMISSION_KINDS

MAX_STEPS = 10
RiskLevel = Literal["low", "medium", "high"]


class PlanStep(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = ""
    title: str = ""
    detail: str = ""
    owner: str = "executor"
    depends_on: list[str] = Field(default_factory=list)
    tools: list[str] = Field(default_factory=list)
    estimated_tokens: int = 0
    risk: RiskLevel = "low"


class RawPlan(BaseModel):
    """模型返回的方案草案：字段类型全部宽松接收，由 normalize_plan 逐项收紧（单个坏字段不影响其余内容）。"""

    model_config = ConfigDict(extra="ignore")

    goal: Any = ""
    summary: Any = ""
    steps: Any = None
    deliverables: Any = None
    risks: Any = None
    required_permissions: Any = None
    open_disagreements: Any = None


def _clip(text: str, limit: int) -> str:
    text = re.sub(r"\s+", " ", str(text or "")).strip()
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _clip_multi(text: str, limit: int) -> str:
    text = str(text or "").strip()
    if len(text) <= limit:
        return text
    return text[: limit - 1] + "…"


def _clean_list(items: Any, *, limit: int, item_chars: int) -> list[str]:
    out: list[str] = []
    if not isinstance(items, (list, tuple)):
        return out
    for raw in items:
        text = _clip(raw, item_chars)
        if text and text not in out:
            out.append(text)
        if len(out) >= limit:
            break
    return out


def extract_json_object(text: str) -> dict[str, Any] | None:
    """从模型回复中提取第一个 JSON 对象（容忍 ```json 围栏与前后解释文字）。"""
    raw = (text or "").strip()
    if not raw:
        return None
    candidates: list[str] = []
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw, flags=re.S)
    if fence:
        candidates.append(fence.group(1))
    start = raw.find("{")
    end = raw.rfind("}")
    if start != -1 and end > start:
        candidates.append(raw[start : end + 1])
    for cand in candidates:
        for attempt in (cand, re.sub(r",\s*([}\]])", r"\1", cand)):
            try:
                # strict=False：容忍字符串内未转义的换行 / 制表符（中文方案里很常见）
                data = json.loads(attempt, strict=False)
            except (json.JSONDecodeError, ValueError):
                continue
            if isinstance(data, dict):
                return data
    return None


def _as_plan_dict(raw: dict[str, Any]) -> dict[str, Any]:
    # 兼容 {"plan": {...}} 包装
    inner = raw.get("plan")
    if isinstance(inner, dict):
        return inner
    return raw


def synthesize_plan(
    *,
    goal: str,
    revision: int,
    contributions: list[dict[str, Any]],
    stop_reason: str,
    stop_message: str,
    error: str = "",
) -> dict[str, Any]:
    """不调用任何模型，根据已有讨论发言生成确定性的降级方案（预算 / 超时 / 解析失败时使用）。"""
    latest: dict[str, dict[str, Any]] = {}
    for item in contributions:
        key = str(item.get("agent_key") or "")
        if key:
            latest[key] = item
    lines: list[str] = []
    for key, item in latest.items():
        name = str(item.get("agent_name") or (AGENT_BY_KEY[key].name if key in AGENT_BY_KEY else key))
        lines.append(f"【{name}】{_clip_multi(str(item.get('content') or ''), 320)}")
    if lines:
        detail = "\n\n".join(lines)
    elif error:
        detail = error
    else:
        detail = stop_message or "在形成任何席位意见之前讨论已中止。"

    raw: dict[str, Any] = {
        "goal": goal,
        "summary": stop_message or "讨论提前结束，以下为截至目前的纪要，请人工判断后决定是否重新讨论。",
        "steps": [
            {
                "id": "s1",
                "title": "汇总当前讨论纪要并人工裁决",
                "detail": detail,
                "owner": "planner",
                "depends_on": [],
                "tools": [],
                "risk": "low",
            }
        ],
        "deliverables": ["讨论纪要（未完成完全收敛）"],
        "risks": ["方案未完成充分讨论，直接据此执行存在风险"],
        "required_permissions": [],
        "open_disagreements": [stop_message or "讨论未完成，需人工裁决"],
    }
    plan = normalize_plan(
        raw,
        goal=goal,
        revision=revision,
        stop_reason=stop_reason,
        degraded=True,
    )
    return plan


def normalize_plan(
    raw: dict[str, Any],
    *,
    goal: str,
    revision: int,
    cost: dict[str, Any] | None = None,
    stop_reason: str = "",
    degraded: bool = False,
) -> dict[str, Any]:
    """把模型草案收紧为合法的方案 JSON：限制长度 / 枚举、修复 owner 与依赖、保证至少一步。"""
    data = _as_plan_dict(raw if isinstance(raw, dict) else {})
    try:
        parsed = RawPlan.model_validate(data)
    except Exception:  # noqa: BLE001 - 任何字段类型错误都退回空草案，由下方兜底生成步骤
        parsed = RawPlan()

    # 步骤：限制数量、重建 id、映射依赖（逐字段容错：未知 owner → executor，非法 risk → low）
    raw_steps = [st for st in (parsed.steps if isinstance(parsed.steps, list) else []) if isinstance(st, dict)][:MAX_STEPS]
    id_map: dict[str, str] = {}
    for idx, step in enumerate(raw_steps, start=1):
        old_id = str(step.get("id") or "").strip()
        if old_id and old_id not in id_map:
            id_map[old_id] = f"s{idx}"

    valid_ids = {f"s{i}" for i in range(1, len(raw_steps) + 1)}
    steps: list[dict[str, Any]] = []
    for idx, step in enumerate(raw_steps, start=1):
        sid = f"s{idx}"
        owner = str(step.get("owner") or "").strip()
        if owner not in AGENT_BY_KEY:
            owner = "executor"
        raw_deps = step.get("depends_on")
        deps: list[str] = []
        if isinstance(raw_deps, (list, tuple)):
            for dep in raw_deps:
                key = str(dep or "").strip()
                mapped = id_map.get(key, key if key.startswith("s") else "")
                if mapped and mapped != sid and mapped not in deps and mapped in valid_ids:
                    deps.append(mapped)
        risk = str(step.get("risk") or "low").strip().lower()
        if risk not in {"low", "medium", "high"}:
            risk = "low"
        try:
            tokens = int(step.get("estimated_tokens") or 0)
        except (TypeError, ValueError):
            tokens = 0
        tokens = max(0, min(tokens, 200000))
        raw_tools = step.get("tools")
        tools = _clean_list(raw_tools if isinstance(raw_tools, (list, tuple)) else [], limit=6, item_chars=40)
        steps.append(
            {
                "id": sid,
                "title": _clip(step.get("title"), 140) or f"步骤 {idx}",
                "detail": _clip_multi(str(step.get("detail") or ""), 900),
                "owner": owner,
                "depends_on": deps,
                "tools": tools,
                "estimated_tokens": tokens,
                "risk": risk,
            }
        )

    summary = _clip_multi(parsed.summary, 2000)
    if not steps:
        steps = [
            {
                "id": "s1",
                "title": "按方案摘要推进",
                "detail": summary or "模型未给出可执行的步骤，请重新讨论或补充要求。",
                "owner": "planner",
                "depends_on": [],
                "tools": [],
                "estimated_tokens": 0,
                "risk": "low",
            }
        ]

    perms: list[str] = []
    for p in parsed.required_permissions:
        key = _clip(p, 40).lower().replace(" ", "_")
        if key in PERMISSION_KINDS and key not in perms:
            perms.append(key)
        if len(perms) >= 8:
            break

    plan: dict[str, Any] = {
        "goal": _clip(goal, 4000),
        "summary": summary or "总指挥未返回摘要。",
        "steps": steps,
        "deliverables": _clean_list(parsed.deliverables, limit=10, item_chars=160),
        "risks": _clean_list(parsed.risks, limit=10, item_chars=240),
        "required_permissions": perms,
        "open_disagreements": _clean_list(parsed.open_disagreements, limit=8, item_chars=240),
        "revision": int(revision),
        "degraded": bool(degraded),
        "stop_reason": str(stop_reason or ""),
        "cost": dict(cost or {}),
    }
    return plan


def plan_risk_level(plan: dict[str, Any]) -> str:
    levels = {str(s.get("risk") or "low") for s in plan.get("steps", []) if isinstance(s, dict)}
    if "high" in levels:
        return "high"
    if "medium" in levels:
        return "medium"
    return "low"
