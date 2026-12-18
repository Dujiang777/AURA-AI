"""权限分级：低 / 中 / 高。网关与 UI 共用同一套判定。"""

from __future__ import annotations

from enum import StrEnum


class RiskLevel(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


_RANK = {RiskLevel.LOW: 0, RiskLevel.MEDIUM: 1, RiskLevel.HIGH: 2}


def max_risk(a: RiskLevel, b: RiskLevel) -> RiskLevel:
    return a if _RANK[a] >= _RANK[b] else b


def requires_human_approval(risk: RiskLevel, *, policy_allows_medium: bool = False) -> bool:
    """高风险一律人工审批；中风险仅在策略明确放行时才可自动执行。"""
    if risk is RiskLevel.HIGH:
        return True
    if risk is RiskLevel.MEDIUM:
        return not policy_allows_medium
    return False


def parse_risk(value: str) -> RiskLevel:
    try:
        return RiskLevel(value)
    except ValueError as exc:
        # 默认按最高风险处理：未知即最严
        raise ValueError(f"未知的风险等级 {value!r}（仅允许 low / medium / high）") from exc
