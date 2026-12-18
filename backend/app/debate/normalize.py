"""多模型讨论的结构化输出归一化（白名单字段 + 长度截断）。

模型（或模型输出中的注入文本）只能影响这些「内容字段」；任何控制字段（approved / status / permission /
tool_calls / api_key 等）一律丢弃。不同意见只允许五种类别，未知类别归入 technical_disagreement。
"""

from __future__ import annotations

from typing import Any

OPINION_KINDS: tuple[str, ...] = (
    "factual_error",
    "logical_error",
    "technical_disagreement",
    "preference",
    "acceptable_alternative",
)
OPINION_KIND_LABELS: dict[str, str] = {
    "factual_error": "事实错误",
    "logical_error": "逻辑错误",
    "technical_disagreement": "技术分歧",
    "preference": "个人偏好",
    "acceptable_alternative": "可接受的其他方案",
}
_KIND_ALIASES: dict[str, str] = {
    "factual_error": "factual_error",
    "factual": "factual_error",
    "fact": "factual_error",
    "fact_error": "factual_error",
    "事实错误": "factual_error",
    "事实": "factual_error",
    "logical_error": "logical_error",
    "logic": "logical_error",
    "逻辑错误": "logical_error",
    "逻辑": "logical_error",
    "technical_disagreement": "technical_disagreement",
    "technical": "technical_disagreement",
    "技术分歧": "technical_disagreement",
    "技术问题": "technical_disagreement",
    "技术": "technical_disagreement",
    "preference": "preference",
    "偏好": "preference",
    "个人偏好": "preference",
    "个人偏好差异": "preference",
    "acceptable_alternative": "acceptable_alternative",
    "alternative": "acceptable_alternative",
    "可接受的不同方案": "acceptable_alternative",
    "可接受的其他方案": "acceptable_alternative",
    "可接受方案": "acceptable_alternative",
}
_SEVERITY_ALIASES = {
    "low": "low",
    "低": "low",
    "低风险": "low",
    "medium": "medium",
    "中": "medium",
    "中风险": "medium",
    "high": "high",
    "高": "high",
    "高风险": "high",
}
_PRIORITY_ALIASES = {"high": "high", "高": "high", "medium": "medium", "中": "medium", "low": "low", "低": "low"}


def clip(value: Any, limit: int) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    return text[:limit]


def str_list(raw: Any, *, limit: int = 6, item_chars: int = 240) -> list[str]:
    out: list[str] = []
    if not isinstance(raw, (list, tuple)):
        return out
    for item in raw:
        text = clip(item, item_chars)
        if text and text not in out:
            out.append(text)
        if len(out) >= limit:
            break
    return out


def normalize_kind(raw: Any) -> str:
    key = str(raw or "").strip().lower().replace(" ", "_").replace("-", "_")
    return _KIND_ALIASES.get(key, "technical_disagreement")


def normalize_severity(raw: Any) -> str:
    return _SEVERITY_ALIASES.get(str(raw or "").strip().lower(), "medium")


def _actor_aliases(actors: list[dict[str, Any]]) -> dict[str, str]:
    aliases: dict[str, str] = {}
    for a in actors:
        keys = {a["ref"], a["label"], a.get("display_name", ""), a.get("model", ""), a.get("provider_name", "")}
        keys.add(f"{a.get('provider_name', '')} · {a.get('model', '')}")
        keys.add(f"{a.get('provider_name', '')}/{a.get('model', '')}")
        for key in keys:
            k = str(key or "").strip().lower()
            if k:
                aliases.setdefault(k, a["id"])
    return aliases


def resolve_target(raw: Any, actors: list[dict[str, Any]], *, self_id: str, aliases: dict[str, str]) -> tuple[str, str]:
    """把模型输出的 target（编号 / 名称 / 模型名）解析为参与者；解析不到时保留原文但不归属。"""
    text = clip(raw, 120)
    by_id = {a["id"]: a for a in actors}
    target_id = ""
    if text:
        target_id = aliases.get(text.lower(), "")
        if not target_id:
            # 兼容 "P2 的方案" 这类带后缀写法
            head = text.split()[0].lower() if text.split() else ""
            target_id = aliases.get(head, "")
    if target_id == self_id:
        return "", ""
    if target_id and target_id in by_id:
        return target_id, by_id[target_id]["label"]
    return "", text or "未指明"


def normalize_opinions(data: dict[str, Any], *, actors: list[dict[str, Any]], self_id: str) -> list[dict[str, Any]]:
    """从交叉评审批次输出中提取不同意见（最多 6 条；target 不能是提出者自己；claim 为空则丢弃）。"""
    raw_ops = data.get("opinions")
    if not isinstance(raw_ops, list):
        return []
    aliases = _actor_aliases(actors)
    out: list[dict[str, Any]] = []
    for raw in raw_ops:
        if not isinstance(raw, dict):
            continue
        target_id, target_label = resolve_target(raw.get("target"), actors, self_id=self_id, aliases=aliases)
        claim = clip(raw.get("claim"), 500)
        if not claim or (target_id == "" and target_label == ""):
            continue
        out.append(
            {
                "target_participant_id": target_id,
                "target_label": target_label,
                "kind": normalize_kind(raw.get("kind")),
                "claim": claim,
                "rationale": clip(raw.get("rationale"), 800),
                "severity": normalize_severity(raw.get("severity")),
            }
        )
        if len(out) >= 6:
            break
    return out


def normalize_reviews(data: dict[str, Any], *, actors: list[dict[str, Any]], self_id: str) -> list[dict[str, Any]]:
    """交叉阅读的结构化评价（优点 / 缺点 / 遗漏 / 风险 / 可借鉴），最多对应 6 个对象。"""
    raw_reviews = data.get("reviews")
    if not isinstance(raw_reviews, list):
        return []
    aliases = _actor_aliases(actors)
    out: list[dict[str, Any]] = []
    for raw in raw_reviews:
        if not isinstance(raw, dict):
            continue
        target_id, target_label = resolve_target(raw.get("target"), actors, self_id=self_id, aliases=aliases)
        if not target_id and not target_label:
            continue
        out.append(
            {
                "target_participant_id": target_id,
                "target_label": target_label,
                "strengths": str_list(raw.get("strengths"), limit=4, item_chars=180),
                "weaknesses": str_list(raw.get("weaknesses"), limit=4, item_chars=180),
                "omissions": str_list(raw.get("omissions"), limit=4, item_chars=180),
                "risks": str_list(raw.get("risks"), limit=4, item_chars=180),
                "adoptable": str_list(raw.get("adoptable"), limit=4, item_chars=180),
            }
        )
        if len(out) >= 6:
            break
    return out


def normalize_decisions(
    data: dict[str, Any], *, incoming: list[dict[str, Any]]
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str, str]:
    """处理修改批次输出：逐条意见接受 / 拒绝 + 修改说明 + 修改后方案。未提及的意见保持「未回应」。"""
    allowed = {op["id"]: op for op in incoming}
    by_claim = {op["claim"]: op for op in incoming if op.get("claim")}
    accepted: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    seen: set[str] = set()
    raw_decisions = data.get("decisions")
    if isinstance(raw_decisions, list):
        for raw in raw_decisions:
            if not isinstance(raw, dict):
                continue
            oid = str(raw.get("opinion_id") or "").strip()
            op = allowed.get(oid)
            if op is None:
                # 模型有时不回填 opinion_id，而是回填 claim 原文：按 claim 精确匹配
                op = by_claim.get(clip(raw.get("claim"), 500))
            if op is None:
                continue
            oid = op["id"]
            if oid in seen:
                continue
            seen.add(oid)
            entry = {
                "opinion_id": oid,
                "from_label": op.get("from_label", ""),
                "kind": op.get("kind", ""),
                "claim": op.get("claim", ""),
                "reason": clip(raw.get("reason"), 240),
            }
            accepted_flag = raw.get("accepted")
            if isinstance(accepted_flag, str):
                accepted_flag = accepted_flag.strip().lower() in {"true", "1", "yes", "接受", "同意"}
            if bool(accepted_flag):
                accepted.append(entry)
            else:
                rejected.append(entry)
    change_summary = clip(data.get("change_summary"), 400)
    revised_plan = clip(data.get("revised_plan"), 4000)
    return accepted, rejected, change_summary, revised_plan


def normalize_conclusion(data: dict[str, Any]) -> dict[str, Any]:
    """最终结论白名单归一化：只保留内容字段，未知 / 控制字段全部丢弃。"""
    positions_out: list[dict[str, Any]] = []
    disagreements: list[dict[str, Any]] = []
    raw_dis = data.get("disagreements")
    if isinstance(raw_dis, list):
        for raw in raw_dis[:6]:
            if isinstance(raw, str):
                topic = clip(raw, 200)
                if topic:
                    disagreements.append({"topic": topic, "positions": [], "reason": ""})
                continue
            if not isinstance(raw, dict):
                continue
            topic = clip(raw.get("topic"), 200)
            if not topic:
                continue
            positions_out = []
            raw_pos = raw.get("positions")
            if isinstance(raw_pos, list):
                for pos in raw_pos[:5]:
                    if isinstance(pos, dict):
                        model = clip(pos.get("model"), 80)
                        stance = clip(pos.get("stance"), 240)
                        if model or stance:
                            positions_out.append({"model": model, "stance": stance})
                    elif isinstance(pos, str) and pos.strip():
                        positions_out.append({"model": "", "stance": clip(pos, 240)})
            disagreements.append({"topic": topic, "positions": positions_out, "reason": clip(raw.get("reason"), 300)})

    raw_rec = data.get("recommendation")
    recommendation = {"choice": "", "reason": "", "alternatives": []}
    if isinstance(raw_rec, str) and raw_rec.strip():
        recommendation["choice"] = clip(raw_rec, 300)
    elif isinstance(raw_rec, dict):
        recommendation = {
            "choice": clip(raw_rec.get("choice"), 300),
            "reason": clip(raw_rec.get("reason"), 500),
            "alternatives": str_list(raw_rec.get("alternatives"), limit=5, item_chars=160),
        }

    tasks: list[dict[str, Any]] = []
    raw_tasks = data.get("tasks")
    if isinstance(raw_tasks, list):
        for raw in raw_tasks[:8]:
            if isinstance(raw, str):
                title = clip(raw, 160)
                if title:
                    tasks.append({"title": title, "detail": "", "priority": "medium"})
                continue
            if not isinstance(raw, dict):
                continue
            title = clip(raw.get("title"), 160)
            if not title:
                continue
            tasks.append(
                {
                    "title": title,
                    "detail": clip(raw.get("detail"), 300),
                    "priority": _PRIORITY_ALIASES.get(str(raw.get("priority") or "").strip().lower(), "medium"),
                }
            )

    return {
        "summary": clip(data.get("summary"), 2000),
        "consensus": str_list(data.get("consensus"), limit=8, item_chars=240),
        "disagreements": disagreements,
        "tradeoffs": str_list(data.get("tradeoffs"), limit=8, item_chars=240),
        "risks": str_list(data.get("risks"), limit=8, item_chars=240),
        "recommendation": recommendation,
        "tasks": tasks,
    }


def conclusion_markdown(conclusion: dict[str, Any]) -> str:
    """把结论转成 Markdown（写入会话消息 / 供导出使用）。"""
    parts: list[str] = []
    if conclusion.get("degraded"):
        parts.append("> 本次结论为降级汇总（讨论提前结束或评审输出无法解析），未经完整模型评审。\n")
    if conclusion.get("summary"):
        parts.append(str(conclusion["summary"]))
    rec = conclusion.get("recommendation") or {}
    if rec.get("choice"):
        parts.append(f"## 推荐方案\n**{rec['choice']}**\n\n{rec.get('reason', '')}".strip())
    if conclusion.get("consensus"):
        parts.append("## 共同认可\n" + "\n".join(f"- {x}" for x in conclusion["consensus"]))
    if conclusion.get("disagreements"):
        lines = []
        for item in conclusion["disagreements"]:
            lines.append(f"- **{item.get('topic', '')}**：{item.get('reason', '')}")
            for pos in item.get("positions") or []:
                lines.append(f"  - {pos.get('model') or '模型'}：{pos.get('stance', '')}")
        parts.append("## 仍存在的分歧\n" + "\n".join(lines))
    if conclusion.get("risks"):
        parts.append("## 风险清单\n" + "\n".join(f"- {x}" for x in conclusion["risks"]))
    if conclusion.get("tasks"):
        lines = [f"- {t.get('title', '')}（{t.get('priority', 'medium')}）{('：' + t.get('detail', '')) if t.get('detail') else ''}" for t in conclusion["tasks"]]
        parts.append("## 可执行任务\n" + "\n".join(lines))
    return "\n\n".join(parts).strip()
