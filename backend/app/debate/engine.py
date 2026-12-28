"""多模型讨论引擎（独立于智能体协作的 LangGraph 编排）。

流程（rounds 默认 1、上限 3）：
    round 1: independent（独立分析）→ cross_review（交叉阅读 + 结构化意见）→ revise（逐条接受/拒绝并修改）
    round 2..N: cross_review → revise
    → review（评审模型产出综合结论：共识 / 分歧 / 权衡 / 风险 / 推荐 / 任务）
单模型：跳过 cross_review / revise，直接独立分析 → 自行评审。
护栏：rounds / token_budget / timeout_seconds / cost_budget；触顶停止新调用并产出确定性降级结论。
故障隔离：单个参与者调用失败只标记该参与者 failed，其余继续；全部失败才 failed。
所有公开状态变化都会写入 debate_events（seq 单调递增），前端经 SSE 实时订阅。
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select

from ..core.config import get_settings
from ..models.adapters import stream_chat
from ..models.base import ChatTarget, ChatTurn, ModelError
from ..models.registry import resolve_target
from ..storage.db import get_sessionmaker
from ..storage.models import (
    Conversation,
    DebateConclusion,
    DebateMessage,
    DebateOpinion,
    DebateParticipant,
    DebateRevision,
    DebateRound,
    DebateSession,
    Message,
    ModelCatalog,
    ModelProvider,
    new_id,
    now_ms,
)
from .control import (
    DebateCancelled,
    DebateControl,
    DebateStopped,
    active_session_ids,
    get_control,
    pop_runner,
    register_control,
    runner_of,
    set_runner,
    unregister_control,
)
from .events import emit_debate_event, exclusive
from .normalize import (
    clip,
    conclusion_markdown,
    normalize_conclusion,
    normalize_decisions,
)
from .output import parse_cross_review, read_debate_object
from .prompts import (
    STRATEGIES,
    stage_guidance,
    STAGE_LABELS,
    STAGE_WORK_STATUS,
    cross_review_system,
    cross_review_user,
    independent_system,
    independent_user,
    review_system,
    review_user,
    revise_system,
    revise_user,
)
from .serialize import (
    conclusion_dict,
    message_dict,
    opinion_dict,
    participant_dict,
    revision_dict,
    session_dict,
)

logger = logging.getLogger("aura.debate")

ACTIVE_DEBATE_STATUSES: frozenset[str] = frozenset({"queued", "running", "paused"})
TERMINAL_DEBATE_STATUSES: frozenset[str] = frozenset({"completed", "failed", "cancelled"})

# 各阶段单次调用的输出上限；推理型模型（如 deepseek-reasoner）的思考 token 也计入 completion，
# 上限过低会把结构化 JSON 截断，导致交叉评审无法解析或最终评审降级。
MAX_STAGE_TOKENS: dict[str, int] = {
    "independent": 3500,
    "cross_review": 5200,
    "revise": 4500,
    "review": 6000,
}
MAX_CALL_TIMEOUT_SECONDS = 120.0
DELTA_THROTTLE_SECONDS = 0.35
_FALLBACK_PLAN_SNIPPET = 80


# --------------------------------------------------------------------------- 选项


def default_debate_options() -> dict[str, Any]:
    s = get_settings()
    return {
        "strategy": "general",
        "rounds": int(s.debate_default_rounds),
        "token_budget": int(s.debate_token_budget),
        "timeout_seconds": int(s.debate_timeout_seconds),
        "cost_budget": float(s.debate_cost_budget),
        "reviewer_participant_id": "",
    }


def normalize_debate_options(opts: dict[str, Any] | None) -> dict[str, Any]:
    s = get_settings()
    base = default_debate_options()
    if not opts:
        return base
    rounds = opts.get("rounds")
    rounds = base["rounds"] if rounds is None else max(1, min(int(rounds), int(s.debate_max_rounds)))
    token_budget = opts.get("token_budget")
    token_budget = base["token_budget"] if token_budget is None else max(400, min(int(token_budget), 400_000))
    timeout_seconds = opts.get("timeout_seconds")
    timeout_seconds = base["timeout_seconds"] if timeout_seconds is None else max(10, min(int(timeout_seconds), 1800))
    cost_budget = opts.get("cost_budget")
    cost_budget = base["cost_budget"] if cost_budget is None else max(0.0, min(float(cost_budget), 100_000.0))
    reviewer = str(opts.get("reviewer_participant_id") or "").strip()[:32]
    return {
        "rounds": rounds,
        "token_budget": token_budget,
        "timeout_seconds": timeout_seconds,
        "cost_budget": float(cost_budget),
        "strategy": opts["strategy"] if opts.get("strategy") in STRATEGIES else "general",
        "reviewer_participant_id": reviewer,
    }


# --------------------------------------------------------------------------- 运行时结构


@dataclass(slots=True)
class Actor:
    id: str
    position: int
    provider_id: str
    provider_name: str
    vendor: str
    model: str
    display_name: str
    ref: str
    pricing: dict[str, Any]

    def snapshot(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "ref": self.ref,
            "label": self.display_name,
            "display_name": self.display_name,
            "model": self.model,
            "provider_name": self.provider_name,
        }

    @property
    def call_label(self) -> str:
        return f"{self.ref} · {self.display_name}"


def _resolve_pricing(provider: ModelProvider | None, model_row: ModelCatalog | None) -> dict[str, Any]:
    provider_pricing = (provider.pricing if provider is not None else None) or {}
    currency = (provider_pricing.get("currency") or "CNY") if provider_pricing else "CNY"
    if model_row is not None and (model_row.input_price or model_row.output_price):
        return {
            "input_per_mtok": float(model_row.input_price or 0),
            "output_per_mtok": float(model_row.output_price or 0),
            "currency": model_row.currency or currency,
        }
    return {
        "input_per_mtok": float(provider_pricing.get("input_per_mtok") or 0),
        "output_per_mtok": float(provider_pricing.get("output_per_mtok") or 0),
        "currency": currency,
    }


# --------------------------------------------------------------------------- 运行实例


class DebateRun:
    def __init__(self, session_id: str, control: DebateControl, opts: dict[str, Any]) -> None:
        self.session_id = session_id
        self.control = control
        self.opts = opts
        self.goal = ""
        self.rounds = int(opts["rounds"])
        self.token_budget = int(opts["token_budget"])
        self.timeout_seconds = int(opts["timeout_seconds"])
        self.cost_budget = float(opts["cost_budget"])
        self.deadline_ms = 0
        self.tokens_used = 0
        self.prompt_tokens = 0
        self.completion_tokens = 0
        self.model_calls = 0
        self.cost = 0.0
        self.pricing_configured = False
        self.currencies: set[str] = set()
        self.actors: list[Actor] = []
        self.latest_plans: dict[str, str] = {}
        self.excluded: set[str] = set()
        self.ballots: dict[str, str] = {}
        self.tallies: list[dict[str, Any]] = []
        self.notes: list[dict[str, Any]] = []
        self.stop_reason = ""
        self.reviewer_id = ""

    # ------------------------------------------------------------------ 基础读写

    async def _emit(self, type_: str, payload: dict[str, Any] | None = None) -> None:
        await emit_debate_event(self.session_id, type_, payload)

    def _cost_summary(self) -> dict[str, Any]:
        if len(self.currencies) == 1:
            currency = next(iter(self.currencies))
        else:
            currency = "MIXED" if self.currencies else ""
        return {
            "tokens_used": self.tokens_used,
            "prompt_tokens": self.prompt_tokens,
            "completion_tokens": self.completion_tokens,
            "model_calls": self.model_calls,
            "cost": round(self.cost, 6),
            "cost_budget": self.cost_budget,
            "currency": currency,
            "pricing_configured": self.pricing_configured,
            "budget": self.token_budget,
            "rounds": self.rounds,
        }

    async def _update_session(self, **fields: Any) -> None:
        async with exclusive(), get_sessionmaker()() as session:
            row = await session.get(DebateSession, self.session_id)
            if row is None:
                return
            for key, value in fields.items():
                setattr(row, key, value)
            if "stage" in fields:
                self.notes = list((row.options or {}).get("notes", []))
            row.updated_at = now_ms()
            await session.commit()

    async def _load_actors(self) -> list[Actor]:
        async with get_sessionmaker()() as session:
            rows = (
                await session.execute(
                    select(DebateParticipant)
                    .where(DebateParticipant.session_id == self.session_id)
                    .order_by(DebateParticipant.position.asc(), DebateParticipant.created_at.asc())
                )
            ).scalars().all()
            provider_ids = list({r.provider_id for r in rows if r.provider_id})
            providers = list(
                (await session.execute(select(ModelProvider).where(ModelProvider.id.in_(provider_ids)))).scalars().all()
            ) if provider_ids else []
            models = list(
                (
                    await session.execute(
                        select(ModelCatalog).where(ModelCatalog.provider_id.in_(provider_ids))
                    )
                ).scalars().all()
            ) if provider_ids else []
        provider_map = {p.id: p for p in providers}
        model_map = {(m.provider_id, m.model_id): m for m in models}
        actors: list[Actor] = []
        for row in rows:
            provider = provider_map.get(row.provider_id)
            model_row = model_map.get((row.provider_id, row.model))
            actors.append(
                Actor(
                    id=row.id,
                    position=int(row.position or 0),
                    provider_id=row.provider_id,
                    provider_name=row.provider_name,
                    vendor=row.vendor,
                    model=row.model,
                    display_name=row.display_name or row.model,
                    ref=f"P{int(row.position or 0) + 1}",
                    pricing=_resolve_pricing(provider, model_row),
                )
            )
        return actors

    async def _status_map(self) -> dict[str, str]:
        async with get_sessionmaker()() as session:
            rows = (
                await session.execute(
                    select(DebateParticipant.id, DebateParticipant.status).where(
                        DebateParticipant.session_id == self.session_id
                    )
                )
            ).all()
        return {row[0]: row[1] for row in rows}

    async def _active_actors(self) -> list[Actor]:
        statuses = await self._status_map()
        return [a for a in self.actors if a.id not in self.excluded and statuses.get(a.id) not in {"removed", "cancelled", "failed"}]

    def _label(self, actor: Actor) -> str:
        return actor.ref if self.opts.get("strategy") == "blind" else actor.call_label

    async def _count_votes(self, round_no: int) -> None:
        active = await self._active_actors()
        refs = {a.ref for a in active if a.id in self.latest_plans}
        votes = {k:v for k,v in self.ballots.items() if k in refs and v in refs and k != v}
        totals = {ref: list(votes.values()).count(ref) for ref in sorted(refs)}
        out: list[str] = []
        if self.opts["strategy"] == "tournament" and votes and len(votes)*2 > len(refs):
            low = min(totals.values())
            if low < max(totals.values()):
                out = [ref for ref, n in totals.items() if n == low]
                self.excluded.update(a.id for a in active if a.ref in out)
        self.tallies.append({"round": round_no, "totals": totals, "votes": votes, "out": out})
        async with exclusive(), get_sessionmaker()() as session:
            row = await session.get(DebateSession, self.session_id)
            if row:
                row.options = {**row.options, "tallies": list(self.tallies)}
                await session.commit()
        await self._emit("debate.votes", self.tallies[-1])

    async def _get_participant(self, participant_id: str) -> DebateParticipant | None:
        async with get_sessionmaker()() as session:
            return await session.get(DebateParticipant, participant_id)

    async def _set_status(
        self,
        participant_id: str,
        status: str,
        *,
        stage: str | None = None,
        round_no: int | None = None,
        error: str | None = None,
    ) -> None:
        emitted = False
        async with exclusive(), get_sessionmaker()() as session:
            row = await session.get(DebateParticipant, participant_id)
            if row is None:
                return
            if row.status == "removed" and status != "removed":
                return
            row.status = status
            if stage is not None:
                row.stage = stage
            if round_no is not None:
                row.round_no = round_no
            if error is not None:
                row.error = error[:500]
            row.updated_at = now_ms()
            stage_val = row.stage
            round_val = int(row.round_no or 0)
            await session.commit()
            emitted = True
        if emitted:
            await self._emit(
                "participant.status",
                {"participant_id": participant_id, "status": status, "stage": stage_val, "round": round_val},
            )

    async def _mark_failed(self, actor: Actor, code: str, message: str) -> None:
        async with exclusive(), get_sessionmaker()() as session:
            row = await session.get(DebateParticipant, actor.id)
            if row is None or row.status in {"removed", "cancelled"}:
                return
            row.status = "failed"
            row.error = message[:500]
            row.last_stage = row.stage
            row.updated_at = now_ms()
            await session.commit()
        await self._emit(
            "participant.failed", {"participant_id": actor.id, "code": code, "message": message[:500]}
        )

    async def _record_usage(self, actor: Actor, pt: int, ct: int, duration_ms: int) -> None:
        tokens = pt + ct
        self.tokens_used += tokens
        self.prompt_tokens += pt
        self.completion_tokens += ct
        self.model_calls += 1
        price = actor.pricing or {}
        inp = float(price.get("input_per_mtok") or 0)
        outp = float(price.get("output_per_mtok") or 0)
        cost = 0.0
        if inp > 0 or outp > 0:
            cost = round(pt / 1_000_000 * inp + ct / 1_000_000 * outp, 6)
            self.cost = round(self.cost + cost, 6)
            self.pricing_configured = True
            currency = str(price.get("currency") or "").strip()
            if currency:
                self.currencies.add(currency)

        participant_payload: dict[str, Any] = {}
        async with exclusive(), get_sessionmaker()() as session:
            row = await session.get(DebateParticipant, actor.id)
            if row is not None:
                row.tokens_used = int(row.tokens_used or 0) + tokens
                row.prompt_tokens = int(row.prompt_tokens or 0) + pt
                row.completion_tokens = int(row.completion_tokens or 0) + ct
                row.calls = int(row.calls or 0) + 1
                row.cost = round(float(row.cost or 0) + cost, 6)
                row.last_latency_ms = duration_ms
                row.updated_at = now_ms()
                participant_payload = {
                    "participant_id": actor.id,
                    "tokens_used": row.tokens_used,
                    "cost": row.cost,
                    "calls": row.calls,
                    "last_latency_ms": duration_ms,
                }
            sess = await session.get(DebateSession, self.session_id)
            if sess is not None:
                sess.cost = self._cost_summary()
                sess.updated_at = now_ms()
            await session.commit()
        await self._emit("usage.updated", {"session": self._cost_summary(), "participant": participant_payload})

    async def _create_message(
        self,
        actor: Actor,
        round_no: int,
        stage: str,
        kind: str,
        content: str,
        structured: dict[str, Any] | None,
        token_in: int,
        token_out: int,
        duration_ms: int,
    ) -> dict[str, Any]:
        async with exclusive(), get_sessionmaker()() as session:
            current = (
                await session.execute(
                    select(func.coalesce(func.max(DebateMessage.seq), 0)).where(
                        DebateMessage.session_id == self.session_id
                    )
                )
            ).scalar_one()
            created = now_ms()
            row = DebateMessage(
                id=new_id(),
                session_id=self.session_id,
                participant_id=actor.id,
                participant_label=actor.display_name,
                round_no=round_no,
                stage=stage,
                kind=kind,
                content=content,
                structured=structured,
                token_in=token_in,
                token_out=token_out,
                duration_ms=duration_ms,
                seq=int(current) + 1,
                created_at=created,
                updated_at=created,
            )
            session.add(row)
            await session.commit()
            await session.refresh(row)
            data = message_dict(row)
        await self._emit("message.created", {"participant_id": actor.id, "message": data})
        return data

    async def _create_opinion(self, actor: Actor, round_no: int, op: dict[str, Any]) -> dict[str, Any]:
        created = now_ms()
        async with exclusive(), get_sessionmaker()() as session:
            row = DebateOpinion(
                id=new_id(),
                session_id=self.session_id,
                round_no=round_no,
                from_participant_id=actor.id,
                from_label=actor.display_name,
                target_participant_id=op.get("target_participant_id", ""),
                target_label=op.get("target_label", ""),
                kind=op.get("kind", "technical_disagreement"),
                claim=op.get("claim", ""),
                rationale=op.get("rationale", ""),
                severity=op.get("severity", "medium"),
                accepted=None,
                response="",
                created_at=created,
                updated_at=created,
            )
            session.add(row)
            await session.commit()
            await session.refresh(row)
            data = opinion_dict(row)
        await self._emit("opinion.created", {"opinion": data})
        return data

    async def _resolve_opinions(
        self, accepted: list[dict[str, Any]], rejected: list[dict[str, Any]]
    ) -> None:
        updated: list[dict[str, Any]] = []
        async with exclusive(), get_sessionmaker()() as session:
            for entries, flag in ((accepted, True), (rejected, False)):
                for entry in entries:
                    row = await session.get(DebateOpinion, entry["opinion_id"])
                    if row is None or row.session_id != self.session_id:
                        continue
                    row.accepted = flag
                    row.response = (entry.get("reason") or ("已接受" if flag else "已拒绝"))[:300]
                    row.updated_at = now_ms()
                    updated.append(opinion_dict(row))
            await session.commit()
        for data in updated:
            await self._emit("opinion.updated", {"opinion": data})

    async def _create_revision(
        self,
        actor: Actor,
        round_no: int,
        original: str,
        revised: str,
        accepted: list[dict[str, Any]],
        rejected: list[dict[str, Any]],
        change_summary: str,
    ) -> dict[str, Any]:
        created = now_ms()
        async with exclusive(), get_sessionmaker()() as session:
            row = DebateRevision(
                id=new_id(),
                session_id=self.session_id,
                participant_id=actor.id,
                participant_label=actor.display_name,
                round_no=round_no,
                original_content=original,
                revised_content=revised,
                accepted=accepted,
                rejected=rejected,
                change_summary=change_summary,
                created_at=created,
                updated_at=created,
            )
            session.add(row)
            await session.commit()
            await session.refresh(row)
            data = revision_dict(row)
        await self._emit("revision.created", {"revision": data})
        return data

    async def _open_round(self, round_no: int, stage: str) -> None:
        async with exclusive(), get_sessionmaker()() as session:
            row = (
                await session.execute(
                    select(DebateRound).where(
                        DebateRound.session_id == self.session_id,
                        DebateRound.round_no == round_no,
                        DebateRound.stage == stage,
                    )
                )
            ).scalar_one_or_none()
            if row is None:
                row = DebateRound(
                    id=new_id(),
                    session_id=self.session_id,
                    round_no=round_no,
                    stage=stage,
                    status="running",
                    summary="",
                    started_at=now_ms(),
                )
                session.add(row)
            else:
                row.status = "running"
                row.started_at = now_ms()
                row.completed_at = None
            await session.commit()

    async def _close_round(self, round_no: int, stage: str, summary: str, status: str = "completed") -> None:
        async with exclusive(), get_sessionmaker()() as session:
            row = (
                await session.execute(
                    select(DebateRound).where(
                        DebateRound.session_id == self.session_id,
                        DebateRound.round_no == round_no,
                        DebateRound.stage == stage,
                    )
                )
            ).scalar_one_or_none()
            if row is not None:
                row.status = status
                row.summary = summary[:500]
                row.completed_at = now_ms()
                await session.commit()

    async def _incoming_opinions(self, round_no: int) -> list[dict[str, Any]]:
        """本轮全部公开意见：修改阶段对所有仍在场的模型开放，可回应任意一条（含别家被质疑的）。"""
        async with get_sessionmaker()() as session:
            rows = (
                await session.execute(
                    select(DebateOpinion)
                    .where(
                        DebateOpinion.session_id == self.session_id,
                        DebateOpinion.round_no == round_no,
                    )
                    .order_by(DebateOpinion.created_at.asc())
                )
            ).scalars().all()
        return [
            {
                "id": r.id,
                "from_label": self._peer_name(r.from_participant_id, r.from_label),
                "target_label": self._peer_name(r.target_participant_id, r.target_label),
                "kind": r.kind,
                "claim": r.claim,
                "rationale": r.rationale,
                "severity": r.severity,
            }
            for r in rows
        ]

    def _peer_name(self, ident: str, label: str) -> str:
        if self.opts.get("strategy") == "blind":
            return next((a.ref for a in self.actors if a.id == ident), "未指定")
        return label

    async def _all_opinions(self) -> list[dict[str, Any]]:
        async with get_sessionmaker()() as session:
            rows = (
                await session.execute(
                    select(DebateOpinion)
                    .where(DebateOpinion.session_id == self.session_id)
                    .order_by(DebateOpinion.created_at.asc())
                )
            ).scalars().all()
        return [opinion_dict(r) for r in rows]

    async def _latest_plan_from_db(self, participant_id: str) -> str:
        async with get_sessionmaker()() as session:
            row = (
                await session.execute(
                    select(DebateMessage)
                    .where(
                        DebateMessage.session_id == self.session_id,
                        DebateMessage.participant_id == participant_id,
                        DebateMessage.kind.in_(("revision", "analysis")),
                    )
                    .order_by(DebateMessage.seq.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
        return row.content if row is not None else ""

    # ------------------------------------------------------------------ 护栏

    async def _check_guard(self) -> None:
        self.control.ensure_not_cancelled()
        if self.token_budget - self.tokens_used <= 32:
            raise DebateStopped("token_budget", "已达到 Token 预算上限，讨论提前结束")
        if now_ms() >= self.deadline_ms:
            raise DebateStopped("timeout", "已达到讨论时长上限，讨论提前结束")
        if self.cost_budget > 0 and self.cost >= self.cost_budget:
            raise DebateStopped("cost_budget", "已达到费用预算上限，讨论提前结束")

    # ------------------------------------------------------------------ 模型调用

    async def _call_model(
        self, actor: Actor, system: str, user: str, max_tokens: int, stage: str
    ) -> tuple[str, int, int, int]:
        await self.control.checkpoint()
        await self._check_guard()

        remaining_tokens = self.token_budget - self.tokens_used
        if remaining_tokens <= 32:
            raise DebateStopped("token_budget", "已达到 Token 预算上限，讨论提前结束")
        call_max = min(max_tokens, remaining_tokens)
        remaining_s = (self.deadline_ms - now_ms()) / 1000.0
        if remaining_s <= 1.0:
            raise DebateStopped("timeout", "已达到讨论时长上限，讨论提前结束")
        call_timeout = min(remaining_s, MAX_CALL_TIMEOUT_SECONDS)

        async with get_sessionmaker()() as session:
            provider = await session.get(ModelProvider, actor.provider_id)
            if provider is None:
                raise ModelError("provider_not_found", f"供应商「{actor.provider_name}」已被删除，无法继续调用")
            target: ChatTarget = await resolve_target(session, provider_id=actor.provider_id, model=actor.model)

        system += stage_guidance(self.opts.get("strategy", "general"), actor.position, stage, len(self.actors))
        if self.notes:
            user += "\n【用户补充，按时间顺序】\n" + "\n".join(n["text"] for n in self.notes)
        if stage == "review" and self.tallies:
            user += "\n【实际票数，仅作偏好参考，不代表事实正确】\n" + str(self.tallies)
        turns = [ChatTurn("system", system), ChatTurn("user", user)]
        started = time.perf_counter()
        delta_state = {"marked": False, "last": 0.0, "chars": 0}

        async def run() -> tuple[str, int, int]:
            parts: list[str] = []
            pt = 0
            ct = 0
            loop = asyncio.get_running_loop()
            async for chunk in stream_chat(target, turns, temperature=0.4 if stage == "independent" else 0.15, max_tokens=call_max, trace=("debate", self.session_id, actor.id, stage)):
                if chunk.type == "delta" and chunk.text:
                    parts.append(chunk.text)
                    if not delta_state["marked"]:
                        delta_state["marked"] = True
                        await self._set_status(actor.id, "streaming", stage=stage)
                    now = loop.time()
                    if now - float(delta_state["last"]) >= DELTA_THROTTLE_SECONDS:
                        delta_state["last"] = now
                        text_so_far = "".join(parts)
                        delta_state["chars"] = len(text_so_far)
                        await self._emit(
                            "participant.delta",
                            {
                                "participant_id": actor.id,
                                "stage": stage,
                                "chars": len(text_so_far),
                                "preview": text_so_far[-240:] if stage == "independent" else "",
                            },
                        )
                elif chunk.type == "usage":
                    pt = int(chunk.prompt_tokens or 0) or pt
                    ct = int(chunk.completion_tokens or 0) or ct
            text = "".join(parts).strip()
            if pt <= 0:
                pt = max(1, (len(system) + len(user)) // 2)
            if ct <= 0:
                ct = max(1, len(text) // 2)
            return text, pt, ct

        request_task = asyncio.create_task(run())
        self.control.actor_calls[actor.id] = request_task
        try:
            text, pt, ct = await asyncio.wait_for(request_task, timeout=call_timeout)
        except asyncio.CancelledError as exc:
            if actor.id in self.control.terminated and not self.control.cancelled:
                raise ModelError("participant_removed","参与者已终止") from exc
            raise
        except asyncio.TimeoutError as exc:
            if self.deadline_ms - now_ms() <= 800:
                raise DebateStopped("timeout", "已达到讨论时长上限，讨论提前结束") from exc
            raise ModelError("timeout", "模型响应超时") from exc
        finally:
            self.control.actor_calls.pop(actor.id, None)

        duration_ms = int((time.perf_counter() - started) * 1000)
        await self._record_usage(actor, pt, ct, duration_ms)
        return text, pt, ct, duration_ms

    # ------------------------------------------------------------------ 阶段执行

    async def _still_active(self, participant_id: str) -> bool:
        fresh = await self._get_participant(participant_id)
        return fresh is not None and fresh.status not in {"removed", "cancelled", "failed"}

    async def _work_stage(self, actor: Actor, round_no: int, stage: str) -> bool:
        """执行某个参与者在某阶段的单次调用与落库；成功产出返回 True。"""
        if not await self._still_active(actor.id):
            return False

        own_plan = self.latest_plans.get(actor.id, "")
        if stage == "independent":
            system = independent_system(actor.call_label, actor.provider_name, actor.model)
            user = independent_user(self.goal)
            kind = "analysis"
        elif stage == "cross_review":
            others = [
                (self._label(a), self.latest_plans[a.id])
                for a in await self._active_actors()
                if a.id != actor.id and self.latest_plans.get(a.id)
            ]
            system = cross_review_system(actor.call_label, actor.provider_name, actor.model)
            user = cross_review_user(self.goal, self._label(actor), own_plan, others)
            if round_no > 1:
                user += f"\n这是第 {round_no} 轮。仅检查最新稿仍存在的问题及改动引入的新风险，已解决的问题不要重复提出。"
            kind = "review"
        elif stage == "revise":
            incoming = await self._incoming_opinions(round_no)
            if not incoming:
                return False
            if not own_plan:
                own_plan = await self._latest_plan_from_db(actor.id)
            system = revise_system(actor.call_label, actor.provider_name, actor.model)
            user = revise_user(self.goal, self._label(actor), own_plan, incoming)
            kind = "revision"
        else:  # pragma: no cover - 不会走到
            return False

        try:
            text, pt, ct, duration_ms = await self._call_model(actor, system, user, MAX_STAGE_TOKENS[stage], stage)
        except (DebateStopped, DebateCancelled):
            raise
        except ModelError as exc:
            await self._mark_failed(actor, exc.code, exc.message)
            return False
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 - 任何单模型异常都只影响该参与者
            logger.exception("讨论参与者调用异常 session=%s participant=%s", self.session_id, actor.id)
            await self._mark_failed(actor, "internal_error", "调用模型时发生内部错误")
            return False

        if not await self._still_active(actor.id):
            return False
        if not text:
            await self._mark_failed(actor, "empty_response", "模型返回了空内容")
            return False

        snapshots = [a.snapshot() for a in self.actors]

        if stage == "independent":
            await self._create_message(actor, round_no, stage, kind, text, None, pt, ct, duration_ms)
            self.latest_plans[actor.id] = text
            return True

        if stage == "cross_review":
            structured, opinions = parse_cross_review(text, actors=snapshots, self_id=actor.id)
            if self.opts.get("strategy") in {"vote", "tournament"}:
                ballot, _ = read_debate_object(text)
                self.ballots[actor.ref] = str((ballot or {}).get("vote", "")).strip().upper()
            await self._create_message(
                actor,
                round_no,
                stage,
                kind,
                text,
                structured,
                pt,
                ct,
                duration_ms,
            )
            for op in opinions:
                await self._create_opinion(actor, round_no, op)
            if opinions:
                await self._set_status(actor.id, "challenging", stage=stage, round_no=round_no)
            return True

        # revise
        incoming = await self._incoming_opinions(round_no)
        data, repaired = read_debate_object(text)
        parsed = False
        accepted: list[dict[str, Any]] = []
        rejected: list[dict[str, Any]] = []
        change_summary = ""
        revised_plan = ""
        if data is not None:
            acc, rej, summary, plan = normalize_decisions(data, incoming=incoming)
            revised_plan = plan or own_plan or text
            accepted, rejected, change_summary = acc, rej, summary
            parsed = True
        else:
            revised_plan = text
        await self._resolve_opinions(accepted, rejected)
        await self._create_revision(
            actor, round_no, own_plan, revised_plan, accepted, rejected, change_summary
        )
        await self._create_message(
            actor,
            round_no,
            stage,
            kind,
            revised_plan,
            {
                "parsed": parsed,
                "repaired": repaired,
                "change_summary": change_summary,
                "accepted": len(accepted),
                "rejected": len(rejected),
            },
            pt,
            ct,
            duration_ms,
        )
        self.latest_plans[actor.id] = revised_plan
        return True

    async def _stage(self, round_no: int, stage: str) -> None:
        targets = await self._active_actors()
        if not targets:
            return
        # 暂停请求在阶段切换处生效：挂起时不提前展示下一阶段的 "思考中" 状态
        await self.control.checkpoint()
        await self._update_session(stage=stage, round_no=round_no)
        label = STAGE_LABELS[stage]
        await self._emit("stage.started", {"stage": stage, "round": round_no, "label": label})
        await self._open_round(round_no, stage)

        work_status = STAGE_WORK_STATUS[stage]
        for actor in targets:
            await self._set_status(actor.id, work_status, stage=stage, round_no=round_no)

        results = await asyncio.gather(
            *[self._work_stage(actor, round_no, stage) for actor in targets], return_exceptions=True
        )
        succeeded: set[str] = set()
        stop_exc: BaseException | None = None
        for actor, result in zip(targets, results):
            if isinstance(result, (DebateStopped, DebateCancelled, asyncio.CancelledError)):
                stop_exc = stop_exc or result
            elif isinstance(result, BaseException):
                logger.exception("讨论阶段任务异常 session=%s stage=%s", self.session_id, stage, exc_info=result)
                await self._mark_failed(actor, "internal_error", "讨论阶段发生内部错误")
            elif result is True:
                succeeded.add(actor.id)
        if stop_exc is not None:
            raise stop_exc

        # 重试通道：用户在某个参与者失败后调用 retry → 状态回到 queued，在本阶段内重跑（最多 3 轮）
        for _ in range(3):
            statuses = await self._status_map()
            retry_actors = [
                a for a in self.actors if statuses.get(a.id) == "queued" and a.id not in succeeded
            ]
            if not retry_actors:
                break
            retry_results = await asyncio.gather(
                *[self._work_stage(actor, round_no, stage) for actor in retry_actors], return_exceptions=True
            )
            for actor, result in zip(retry_actors, retry_results):
                if isinstance(result, (DebateStopped, DebateCancelled, asyncio.CancelledError)):
                    stop_exc = stop_exc or result
                elif isinstance(result, BaseException):
                    logger.exception(
                        "讨论重试任务异常 session=%s stage=%s", self.session_id, stage, exc_info=result
                    )
                    await self._mark_failed(actor, "internal_error", "讨论阶段发生内部错误")
                elif result is True:
                    succeeded.add(actor.id)
            if stop_exc is not None:
                raise stop_exc

        statuses = await self._status_map()
        for actor in targets:
            if statuses.get(actor.id) in {"queued", "thinking", "streaming", "reviewing", "revising", "idle"}:
                await self._set_status(actor.id, "idle", stage=stage, round_no=round_no)

        summary = f"{label}：{len(succeeded)} 个模型产出"
        await self._close_round(round_no, stage, summary)
        await self._emit(
            "stage.completed",
            {"stage": stage, "round": round_no, "label": label, "succeeded": sorted(succeeded)},
        )

    # ------------------------------------------------------------------ 评审与结论

    def _degraded_conclusion(self, reason: str) -> dict[str, Any]:
        label_map = {
            "token_budget": "Token 预算已达上限",
            "timeout": "讨论超时",
            "cost_budget": "费用预算已达上限",
            "user_finished": "用户提前结束讨论",
            "review_invalid": "评审模型输出无法解析为结构化结论",
            "review_failed": "评审调用失败",
        }
        reason_text = label_map.get(reason, reason or "讨论提前结束")
        plans = [a for a in self.actors if self.latest_plans.get(a.id)]
        summary = (
            f"讨论提前结束（{reason_text}），未完成最终模型评审。"
            "请参考各模型已提交的公开方案自行判断；如需完整综合结论，可重新发起讨论或放宽预算 / 时长。"
        )
        return {
            "summary": summary,
            "consensus": [],
            "disagreements": [],
            "tradeoffs": [],
            "risks": ["结论未经最终评审，可能遗漏跨方案冲突或风险"],
            "recommendation": {
                "choice": "",
                "reason": f"{reason_text}，未形成推荐方案",
                "alternatives": [f"{a.ref} · {a.display_name} 的方案" for a in plans],
            },
            "tasks": [],
            "degraded": True,
            "stop_reason": reason,
        }

    async def _save_conclusion(
        self, reviewer: Actor | None, conclusion: dict[str, Any], *, degraded: bool, stop_reason: str
    ) -> dict[str, Any]:
        reviewer_id = reviewer.id if reviewer is not None else ""
        reviewer_label = reviewer.call_label if reviewer is not None else ""
        created = now_ms()
        async with exclusive(), get_sessionmaker()() as session:
            existing = (
                await session.execute(
                    select(DebateConclusion).where(DebateConclusion.session_id == self.session_id)
                )
            ).scalar_one_or_none()
            if existing is not None:
                await session.delete(existing)
                await session.flush()
            row = DebateConclusion(
                id=new_id(),
                session_id=self.session_id,
                reviewer_participant_id=reviewer_id,
                reviewer_label=reviewer_label,
                summary=str(conclusion.get("summary") or ""),
                consensus=list(conclusion.get("consensus") or []),
                disagreements=list(conclusion.get("disagreements") or []),
                tradeoffs=list(conclusion.get("tradeoffs") or []),
                risks=list(conclusion.get("risks") or []),
                recommendation=dict(conclusion.get("recommendation") or {}),
                tasks=list(conclusion.get("tasks") or []),
                degraded=bool(degraded),
                stop_reason=stop_reason,
                created_at=created,
                updated_at=created,
            )
            session.add(row)
            stored = {
                **conclusion,
                "id": row.id,
                "reviewer_participant_id": reviewer_id,
                "reviewer_label": reviewer_label,
                "degraded": bool(degraded),
                "stop_reason": stop_reason,
            }
            sess = await session.get(DebateSession, self.session_id)
            if sess is not None:
                sess.conclusion = stored
                sess.cost = self._cost_summary()
                sess.updated_at = now_ms()
            await session.commit()
        await self._emit("conclusion.ready", {"conclusion": stored, "cost": self._cost_summary()})
        await self._append_conversation_message(stored)
        return stored

    async def _append_conversation_message(self, conclusion: dict[str, Any]) -> None:
        try:
            async with get_sessionmaker()() as session:
                sess = await session.get(DebateSession, self.session_id)
                conv_id = sess.conversation_id if sess is not None else None
                if not conv_id:
                    return
                created = now_ms()
                last = (
                    await session.execute(
                        select(func.max(Message.created_at)).where(Message.conversation_id == conv_id)
                    )
                ).scalar_one()
                created = max(created, int(last or 0) + 1)
                session.add(
                    Message(
                        id=new_id(),
                        conversation_id=conv_id,
                        role="assistant",
                        content=conclusion_markdown(conclusion) or "（讨论未生成结论）",
                        content_type="markdown",
                        token_in=int(self.prompt_tokens),
                        token_out=int(self.completion_tokens),
                        created_at=created,
                        updated_at=created,
                    )
                )
                conv = await session.get(Conversation, conv_id)
                if conv is not None:
                    conv.updated_at = created
                await session.commit()
        except Exception:  # noqa: BLE001 - 会话消息写入失败不影响讨论本身
            logger.warning("讨论结论写入会话失败 session=%s", self.session_id, exc_info=True)

    async def _review(self, *, stop_reason: str) -> None:
        await self.control.checkpoint()
        await self._update_session(stage="review")
        actors = await self._active_actors()
        plan_actors = [a for a in actors if self.latest_plans.get(a.id)]
        if not plan_actors:
            raise ModelError("no_output", "没有任何模型产出可用方案，无法形成结论")

        reviewer: Actor | None = None
        wanted = str(self.opts.get("reviewer_participant_id") or "")
        if wanted:
            reviewer = next((a for a in plan_actors if a.id == wanted), None)
        if reviewer is None:
            reviewer = plan_actors[0]
        self.reviewer_id = reviewer.id

        label = STAGE_LABELS["review"]
        degraded = False
        stop = stop_reason
        if stop:
            conclusion = self._degraded_conclusion(stop)
            degraded = True
        else:
            await self._emit("stage.started", {"stage": "review", "round": self.rounds, "label": label})
            await self._open_round(self.rounds, "review")
            await self._set_status(reviewer.id, "reviewing", stage="review", round_no=self.rounds)
            system = review_system(reviewer.call_label, reviewer.provider_name, reviewer.model)
            opinions = await self._all_opinions()
            for op in opinions:
                op["from_label"] = self._peer_name(op["from_participant_id"], op["from_label"])
                op["target_label"] = self._peer_name(op["target_participant_id"], op["target_label"])
            plans = [(self._label(a), self.latest_plans[a.id]) for a in plan_actors]
            user = review_user(self.goal, plans, opinions)
            text = ""
            pt = ct = dur = 0
            try:
                text, pt, ct, dur = await self._call_model(
                    reviewer, system, user, MAX_STAGE_TOKENS["review"], "review"
                )
            except DebateStopped as stopped:
                stop = stopped.reason
                conclusion = self._degraded_conclusion(stop)
                degraded = True
            except asyncio.CancelledError:
                raise
            except ModelError as exc:
                # 评审调用失败只降级，不影响已有方案
                logger.info("评审调用失败，降级汇总 session=%s: %s", self.session_id, exc.message)
                stop = "review_failed"
                conclusion = self._degraded_conclusion(stop)
                conclusion["summary"] = (
                    f"最终评审调用失败（{exc.message}），未完成模型评审；请参考各模型已提交的公开方案自行判断。"
                )
                degraded = True
            else:
                data, repaired = read_debate_object(text)
                valid = isinstance(data, dict) and bool(
                    clip(data.get("summary"), 2000)
                    or data.get("consensus")
                    or data.get("recommendation")
                    or data.get("tasks")
                )
                if valid and isinstance(data, dict):
                    conclusion = normalize_conclusion(data)
                    if not conclusion["summary"]:
                        conclusion["summary"] = (
                            conclusion["recommendation"]["choice"]
                            or next(iter(conclusion["consensus"]), "")
                            or next((task["title"] for task in conclusion["tasks"]), "")
                        )
                else:
                    stop = "review_invalid"
                    conclusion = self._degraded_conclusion(stop)
                    degraded = True
                await self._create_message(
                    reviewer,
                    self.rounds,
                    "review",
                    "final",
                    text,
                    {"parsed": valid, "repaired": repaired},
                    pt,
                    ct,
                    dur,
                )
            await self._close_round(
                self.rounds, "review", f"最终评审：{'完成' if not degraded else '降级'}"
            )
            await self._emit(
                "stage.completed",
                {"stage": "review", "round": self.rounds, "label": label, "degraded": degraded},
            )
        await self._save_conclusion(reviewer, conclusion, degraded=degraded, stop_reason=stop)

    async def _finalize_completed(self) -> None:
        statuses = await self._status_map()
        for actor in self.actors:
            if statuses.get(actor.id) in {"removed", "failed", "cancelled"}:
                continue
            await self._set_status(actor.id, "completed", stage="done", round_no=self.rounds)
        await self._update_session(status="completed", stage="done", error="", cost=self._cost_summary())
        await self._emit("debate.completed", {"status": "completed", "cost": self._cost_summary()})

    async def _finalize_cancelled(self) -> None:
        statuses = await self._status_map()
        for actor in self.actors:
            if statuses.get(actor.id) in {"removed", "failed", "completed", "cancelled"}:
                continue
            await self._set_status(actor.id, "cancelled", stage="cancelled")
        await self._update_session(status="cancelled", stage="cancelled", error="用户已取消讨论")
        await self._emit("debate.cancelled", {"status": "cancelled"})

    async def _finalize_failed(self, code: str, message: str) -> None:
        statuses = await self._status_map()
        for actor in self.actors:
            if statuses.get(actor.id) in {"removed", "failed", "cancelled", "completed"}:
                continue
            await self._mark_failed(actor, code, message)
        await self._update_session(status="failed", error=message[:500])
        await self._emit("debate.failed", {"code": code, "message": message[:500], "status": "failed"})

    async def _stop_and_conclude(self, stop: DebateStopped) -> None:
        self.stop_reason = stop.reason
        if not self.latest_plans:
            await self._finalize_failed(stop.reason, stop.message)
            return
        try:
            await self._review(stop_reason=stop.reason)
        except (DebateCancelled, asyncio.CancelledError):
            await asyncio.shield(self._finalize_cancelled())
            return
        except ModelError as exc:
            await self._finalize_failed(exc.code, exc.message)
            return
        await self._finalize_completed()

    # ------------------------------------------------------------------ 入口

    async def execute(self) -> None:
        try:
            async with get_sessionmaker()() as session:
                sess = await session.get(DebateSession, self.session_id)
                if sess is None:
                    return
                self.goal = sess.goal
            self.actors = await self._load_actors()
            if not self.actors:
                await self._finalize_failed("no_participants", "讨论没有可用的参与模型")
                return
            self.deadline_ms = now_ms() + self.timeout_seconds * 1000
            await self._update_session(
                status="running", stage="starting", round_no=0, error="", cost=self._cost_summary()
            )
            await self._emit(
                "debate.started",
                {
                    "status": "running",
                    "rounds": self.rounds,
                    "participants": [a.snapshot() for a in self.actors],
                    "options": self.opts,
                },
            )

            for round_no in range(1, self.rounds + 1):
                await self.control.checkpoint()
                if self.control.finish_requested:
                    self.stop_reason = "user_finished"
                    break
                await self._update_session(round_no=round_no)
                await self._emit("round.started", {"round": round_no, "rounds": self.rounds})
                if round_no == 1:
                    await self._stage(round_no, "independent")
                    if self.control.finish_requested:
                        self.stop_reason = "user_finished"
                        break
                active = await self._active_actors()
                if len(active) >= 2:
                    self.ballots.clear()
                    await self._stage(round_no, "cross_review")
                    if self.opts.get("strategy") in {"vote", "tournament"}:
                        await self._count_votes(round_no)
                    if self.control.finish_requested:
                        self.stop_reason = "user_finished"
                        break
                    has_opinions = bool(
                        [op for op in await self._all_opinions() if op["round"] == round_no]
                    )
                    if has_opinions:
                        await self._stage(round_no, "revise")
                elif self.excluded:
                    break

            if self.stop_reason and not self.latest_plans:
                await self._finalize_failed(self.stop_reason, "讨论在产出任何方案前提前结束")
                return
            await self._review(stop_reason=self.stop_reason)
            await self._finalize_completed()
        except (asyncio.CancelledError, DebateCancelled):
            try:
                await asyncio.shield(self._finalize_cancelled())
            except Exception:  # noqa: BLE001
                logger.warning("取消讨论收尾失败 session=%s", self.session_id, exc_info=True)
        except DebateStopped as stopped:
            await self._stop_and_conclude(stopped)
        except ModelError as exc:
            await self._finalize_failed(exc.code, exc.message)
        except Exception:  # noqa: BLE001 - 未知异常统一收敛，不把堆栈暴露给前端
            logger.exception("讨论执行失败 session=%s", self.session_id)
            await self._finalize_failed("unknown_error", "讨论执行发生内部错误，请查看后端日志")


# --------------------------------------------------------------------------- 运行器入口


async def _run(session_id: str, control: DebateControl, opts: dict[str, Any]) -> None:
    try:
        run = DebateRun(session_id, control, opts)
        await run.execute()
    finally:
        unregister_control(session_id)
        pop_runner(session_id)


def start_debate(session_id: str, opts: dict[str, Any] | None = None) -> asyncio.Task[Any]:
    """启动讨论后台运行器（调用方必须处于运行中的事件循环内）。"""
    options = normalize_debate_options(opts)
    control = DebateControl(session_id)
    register_control(control)
    runner = asyncio.create_task(_run(session_id, control, options), name=f"aura-debate-{session_id}")
    set_runner(session_id, runner)
    return runner


def _live_control(session_id: str) -> DebateControl | None:
    control = get_control(session_id)
    if control is None or runner_of(session_id) is None:
        return None
    return control


def pause_debate(session_id: str) -> bool:
    control = _live_control(session_id)
    if control is None:
        return False
    control.pause()
    return True


def resume_debate(session_id: str) -> bool:
    control = _live_control(session_id)
    if control is None:
        return False
    control.resume()
    return True


def cancel_debate(session_id: str) -> bool:
    control = _live_control(session_id)
    runner = runner_of(session_id)
    if control is None or runner is None:
        return False
    control.cancel()
    runner.cancel()
    return True


def finish_debate(session_id: str) -> bool:
    control = _live_control(session_id)
    if control is None:
        return False
    control.request_finish()
    return True


async def shutdown_debates() -> None:
    """应用关停：取消所有运行中的讨论并等待收尾。"""
    ids = active_session_ids()
    if not ids:
        return
    for session_id in ids:
        control = get_control(session_id)
        if control is not None:
            control.cancel()
        runner = runner_of(session_id)
        if runner is not None:
            runner.cancel()
    runners = [runner_of(i) for i in ids]
    await asyncio.gather(*[r for r in runners if r is not None], return_exceptions=True)


async def recover_interrupted_debates() -> int:
    """启动时把上一个进程遗留的未完成讨论标记为失败并补发事件（单进程运行，不自动续跑）。"""
    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(select(DebateSession).where(DebateSession.status.in_(tuple(ACTIVE_DEBATE_STATUSES))))
        ).scalars().all()
        for sess in rows:
            sess.status = "failed"
            sess.error = "本地服务重启，讨论已中断，请重新发起"
            sess.updated_at = now_ms()
        participants = (
            await session.execute(
                select(DebateParticipant).where(
                    DebateParticipant.session_id.in_([s.id for s in rows]),
                    DebateParticipant.status.notin_(("removed", "completed", "failed", "cancelled")),
                )
            )
        ).scalars().all() if rows else []
        for p in participants:
            p.status = "cancelled"
            p.error = "本地服务重启，讨论已中断"
            p.updated_at = now_ms()
        await session.commit()
        ids = [s.id for s in rows]
    for session_id in ids:
        try:
            await emit_debate_event(
                session_id,
                "debate.failed",
                {"code": "interrupted", "message": "本地服务重启，讨论已中断，请重新发起", "status": "failed"},
            )
        except Exception:  # noqa: BLE001
            logger.warning("中断讨论事件写入失败 session=%s", session_id, exc_info=True)
    return len(ids)
