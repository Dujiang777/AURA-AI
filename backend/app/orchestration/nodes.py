"""任务编排图（LangGraph StateGraph）。

拓扑：
    START → analyze ─(simple / 已触发护栏)→ verdict
                    └(complex)→ round_1（独立分析）─(已达轮数 / 护栏)→ verdict
                                      └→ round_2（交叉质询）─(已达轮数 / 护栏)→ verdict
                                            └→ round_3（收敛表态）→ verdict
    verdict → END（任务状态变为 awaiting_approval，等待用户审批）

护栏：
- token_budget：每次模型调用前检查已用 token；超限抛出 TaskStopped，跳过剩余模型调用，
  verdict 用确定性合成方案（不再调用任何模型）。
- timeout_seconds：deadline 递减；剩余不足 1 秒或单次调用超时视为超时，同样合成降级方案。
- 暂停 / 取消：每个节点开始与每次模型调用前经过 TaskControl.checkpoint()。
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from dataclasses import dataclass
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from sqlalchemy import func, select, update

from ..agents.presets import AGENT_BY_KEY, DEFAULT_SEATS, DISCUSSION_CANDIDATES, ROUND_LABELS
from ..core.config import get_settings
from ..models.adapters import stream_chat
from ..models.base import ChatTarget, ChatTurn, ModelError
from ..models.registry import resolve_target
from ..storage.db import get_sessionmaker
from ..storage.models import Agent, Approval, Conversation, Message, Task, new_id, now_ms
from .control import TaskControl, TaskStopped, get_control
from .events import emit_event
from .plan import extract_json_object, normalize_plan, plan_risk_level, synthesize_plan
from .serialize import approval_dict, message_dict, task_dict

logger = logging.getLogger("aura.orchestration")

MAX_AGENT_TURN_TOKENS = 720
# 裁决要输出完整方案 JSON（中文 + 6 步 + 多个清单），上限过紧会截断 JSON 导致降级；
# 预算护栏（token_budget / timeout）仍会在调用前统一拦截。
MAX_VERDICT_TOKENS = 3072
MAX_VERDICT_RETRY_TOKENS = 2400
MAX_SIMPLE_PLAN_TOKENS = 800
MAX_ANALYZE_TOKENS = 320
MAX_TURN_CHARS = 2200


# --------------------------------------------------------------------------- 状态


class TaskState(TypedDict, total=False):
    task_id: str
    conversation_id: str
    goal: str
    revision: int
    feedback: str
    max_rounds: int
    token_budget: int
    timeout_seconds: int
    deadline_ms: int
    tokens_used: int
    prompt_tokens: int
    completion_tokens: int
    model_calls: int
    complexity: str
    reason: str
    focus: str
    seats: list[str]
    round: int
    contributions: list[dict[str, Any]]
    stopped_reason: str
    stop_message: str
    plan: dict[str, Any]


@dataclass(slots=True)
class Completion:
    text: str
    prompt_tokens: int
    completion_tokens: int


# --------------------------------------------------------------------------- 提示词

SUPERVISOR_ANALYZE_SYSTEM = (
    "你是 AURA AI 的总指挥（Supervisor）。现在只做「复杂度判定与组队」，不制定方案。"
    "只输出一个 JSON 对象，不要输出 markdown 围栏或额外解释。"
)

SUPERVISOR_VERDICT_SYSTEM = (
    "你是 AURA AI 的总指挥（Supervisor）。现在根据讨论纪要给出最终可执行方案。"
    "你只能输出文字方案，不能执行命令、读写文件或访问网络，也不要声称已完成任何操作。"
    "只输出一个 JSON 对象，不要输出 markdown 围栏或额外解释。"
)

PLAN_SCHEMA_HINT = (
    '{"summary":"方案摘要（150-300字）",'
    '"steps":[{"id":"s1","title":"步骤标题","detail":"具体做法与验收标准",'
    '"owner":"executor|planner|researcher|analyst|reviewer","depends_on":["s1"],'
    '"tools":["read_files"],"estimated_tokens":2000,"risk":"low|medium|high"}],'
    '"deliverables":["交付物"],"risks":["风险"],'
    '"required_permissions":["read_files|write_files|run_terminal|browser|network|mcp"],'
    '"open_disagreements":["仍有分歧的问题"]}'
)


def _analyze_prompt(goal: str, feedback: str, max_rounds: int) -> str:
    fb = f"\n【用户的修改意见（上一版方案未通过审批）】\n{feedback}\n" if feedback.strip() else ""
    return (
        f"【任务目标】\n{goal}\n{fb}\n"
        "请判断这个目标适合直接给出轻量方案（simple），还是需要多个席位讨论（complex）。\n"
        f"讨论室最多 {max_rounds} 轮，每轮席位依次发言。\n"
        "只输出一个 JSON 对象：\n"
        '{"complexity":"simple|complex","reason":"一句话判定理由（不超过80字）",'
        '"focus":"讨论时必须重点回答的问题（不超过80字）",'
        '"seats":["researcher","planner","analyst"]}\n'
        "seats 只能从 researcher（事实与信息）、planner（步骤拆解）、analyst（风险与约束）、reviewer（反方质询）中选 2–3 个；"
        "complex 时必填，simple 时为 []。"
    )


def _simple_plan_prompt(state: TaskState) -> str:
    fb = f"\n【用户的修改意见】\n{state.get('feedback', '')}\n" if state.get("feedback", "").strip() else ""
    return (
        f"【任务目标】\n{state['goal']}\n{fb}\n"
        "【判定】该目标较简单，无需多席位讨论。\n"
        "请直接给出轻量方案（1–3 个步骤即可）。只输出一个 JSON 对象，结构如下：\n"
        f"{PLAN_SCHEMA_HINT}\n"
        "owner 必须是 researcher / planner / analyst / reviewer / executor 之一；"
        "required_permissions 只填实际需要的权限，没有则空数组。"
    )


def _verdict_prompt(state: TaskState) -> str:
    labels = ROUND_LABELS
    lines: list[str] = []
    for item in state.get("contributions", []):
        label = labels.get(int(item.get("round", 1)), "发言")
        name = item.get("agent_name") or item.get("agent_key") or "席位"
        content = _clip_text(item.get("content", ""), 800)
        lines.append(f"【第{int(item.get('round', 1))}轮 · {label} · {name}】\n{content}")
    digest = "\n\n".join(lines) if lines else "（没有讨论发言）"
    fb = f"\n【用户的修改意见】\n{state.get('feedback', '')}\n" if state.get("feedback", "").strip() else ""
    focus = f"\n【总指挥关注点】\n{state.get('focus', '')}\n" if state.get("focus") else ""
    return (
        f"【任务目标】\n{state['goal']}{focus}{fb}\n"
        f"【讨论纪要】\n{digest}\n\n"
        "【你的任务】\n作为总指挥，融合以上讨论给出最终可执行方案。要求：\n"
        "1. 3–6 个步骤，每步可独立验收，标明负责席位与前置依赖；\n"
        "2. 席位之间仍有分歧的问题必须写入 open_disagreements（没有则空数组）；\n"
        "3. 输出务必紧凑：summary 120–200 字，每步 title ≤ 20 字、detail ≤ 120 字，"
        "deliverables / risks / open_disagreements 各 ≤ 5 条且每条 ≤ 60 字；\n"
        "4. 只输出一个合法 JSON 对象（不要 markdown 围栏、不要注释、不要尾随逗号、字符串内不要裸换行），结构如下：\n"
        f"{PLAN_SCHEMA_HINT}"
    )


def _round_prompt(round_no: int, state: TaskState, contributions: list[dict[str, Any]], seat_key: str, name: str) -> str:
    goal = state["goal"]
    focus = f"\n【总指挥关注点】\n{state['focus']}\n" if state.get("focus") else ""
    fb = f"\n【用户的修改意见】\n{state['feedback']}\n" if state.get("feedback", "").strip() else ""
    if round_no <= 1:
        return (
            f"【任务目标】\n{goal}{focus}{fb}\n"
            f"【你的任务】\n以「{name}」的身份独立分析这个目标，给出你的判断与建议"
            "（250–450 字，可用短列表）。不要猜测其他席位的观点；不要假装执行任何操作。"
        )

    prev = [c for c in contributions if c.get("round") == round_no - 1 and c.get("agent_key") != seat_key]
    if round_no == 2:
        blocks = "\n\n".join(
            f"【{c.get('agent_name') or c.get('agent_key')}】\n{_clip_text(c.get('content', ''), 700)}" for c in prev
        ) or "（没有其他席位的发言）"
        return (
            f"【任务目标】\n{goal}{focus}\n"
            f"【其他席位的独立分析】\n{blocks}\n\n"
            f"【你的任务】\n以「{name}」的身份做交叉质询：至少点名两位其他席位，指出你不同意的具体论点、"
            "遗漏或风险，并说明你会如何修正自己的观点（250–450 字）。即使同意也要说明理由与仍需验证的点。"
        )

    # round 3：收敛表态 —— 给出每个席位前两轮发言的压缩纪要
    by_seat: dict[str, list[str]] = {}
    for c in contributions:
        if c.get("round", 0) < round_no:
            key = str(c.get("agent_key") or "")
            by_seat.setdefault(key, []).append(f"[{c.get('round')}轮] {_clip_text(c.get('content', ''), 420)}")
    blocks = "\n".join(
        f"【{AGENT_BY_KEY[k].name if k in AGENT_BY_KEY else k}】" + " ".join(items)
        for k, items in by_seat.items()
    ) or "（没有前序发言）"
    return (
        f"【任务目标】\n{goal}{focus}\n"
        f"【各席位发言纪要】\n{blocks}\n\n"
        f"【你的任务】\n以「{name}」的身份给出最终立场（150–250 字）：明确写出你「同意」哪些结论、"
        "对哪些问题「保留意见」及其条件；不要重复整段分析。"
    )


# --------------------------------------------------------------------------- 基础工具


def _clip_text(text: Any, limit: int) -> str:
    value = re.sub(r"\s+", " ", str(text or "")).strip()
    return value if len(value) <= limit else value[: limit - 1] + "…"


async def _set_status(task_id: str, status: str) -> None:
    async with get_sessionmaker()() as session:
        task = await session.get(Task, task_id)
        if task is not None and task.status not in {
            "approved",
            "executing",
            "awaiting_tool_approval",
            "completed",
            "rejected",
            "cancelled",
            "failed",
        }:
            task.status = status
            task.updated_at = now_ms()
            await session.commit()


async def _task_target(task_id: str) -> ChatTarget:
    async with get_sessionmaker()() as session:
        task = await session.get(Task, task_id)
        if task is None:
            raise RuntimeError("任务不存在")
        conv = await session.get(Conversation, task.conversation_id) if task.conversation_id else None
        return await resolve_target(
            session,
            provider_id=conv.model_provider_id if conv else None,
            model=conv.model_name if conv else None,
        )


async def _profiles(keys: list[str]) -> dict[str, tuple[str, str]]:
    """席位 key → (展示名, 系统提示词)；优先读取 agents 表（用户可自定义提示词）。"""
    async with get_sessionmaker()() as session:
        rows = (await session.execute(select(Agent).where(Agent.key.in_(keys)))).scalars().all()
    by_key = {a.key: a for a in rows}
    out: dict[str, tuple[str, str]] = {}
    for key in keys:
        agent = by_key.get(key)
        preset = AGENT_BY_KEY.get(key)
        if agent is not None:
            out[key] = (agent.name, agent.system_prompt or (preset.system_prompt if preset else ""))
        elif preset is not None:
            out[key] = (preset.name, preset.system_prompt)
        else:
            out[key] = (key, "")
    return out


def _pick_seats(raw: Any) -> list[str]:
    max_seats = max(1, min(get_settings().discussion_max_seats, 4))
    picked: list[str] = []
    if isinstance(raw, (list, tuple)):
        for item in raw:
            key = str(item or "").strip().lower()
            if key in DISCUSSION_CANDIDATES and key not in picked:
                picked.append(key)
            if len(picked) >= max_seats:
                break
    if not picked:
        picked = list(DEFAULT_SEATS[:max_seats])
    return picked


def _usage_payload(state: TaskState, usage: dict[str, int]) -> dict[str, Any]:
    return {
        "tokens_used": usage["tokens_used"],
        "token_budget": state["token_budget"],
        "prompt_tokens": usage["prompt_tokens"],
        "completion_tokens": usage["completion_tokens"],
        "model_calls": usage["model_calls"],
    }


def _with_usage(state: TaskState, usage: dict[str, int]) -> TaskState:
    return {**state, **usage}  # type: ignore[return-value]


async def _record_usage(task_id: str, state: TaskState) -> None:
    async with get_sessionmaker()() as session:
        task = await session.get(Task, task_id)
        if task is None:
            return
        cost = dict(task.cost or {})
        cost.update(
            {
                "tokens_used": state["tokens_used"],
                "prompt_tokens": state["prompt_tokens"],
                "completion_tokens": state["completion_tokens"],
                "model_calls": state["model_calls"],
                "budget": state["token_budget"],
            }
        )
        task.cost = cost
        task.updated_at = now_ms()
        await session.commit()


async def _persist_agent_message(
    *, conversation_id: str, task_id: str, seat_key: str, round_idx: int, content: str, token_in: int, token_out: int
) -> dict[str, Any]:
    """写入一条 agent 讨论消息。created_at 单调递增，保证回放顺序与发言顺序一致。"""
    async with get_sessionmaker()() as session:
        last = (
            await session.execute(select(func.max(Message.created_at)).where(Message.conversation_id == conversation_id))
        ).scalar_one()
        created = max(now_ms(), int(last or 0) + 1)
        msg = Message(
            id=new_id(),
            conversation_id=conversation_id,
            parent_id=task_id,
            role="agent",
            agent_id=seat_key,
            content=content,
            content_type=f"agent.r{round_idx}",
            token_in=max(0, int(token_in)),
            token_out=max(0, int(token_out)),
            created_at=created,
            updated_at=created,
        )
        session.add(msg)
        conv = await session.get(Conversation, conversation_id)
        if conv is not None:
            conv.updated_at = created
        await session.commit()
        await session.refresh(msg)
        return message_dict(msg)


async def complete(
    target: ChatTarget, turns: list[ChatTurn], *, max_tokens: int, timeout: float | None = None, temperature: float = 0.4,
    trace: tuple | None = None,
) -> Completion:
    """非流式消费一次模型调用：累计文本与用量；上游未返回用量时按字符数估算。

    推理模型（例如 DeepSeek 的 flash）会先把 max_tokens 全部用在 reasoning_content 上，
    导致 content 为空（finish_reason=length）。这里遇到空回复时自动放大预算重试一次，
    并累计两次调用的 Token 用量，避免把空内容当作模型真实答复。
    """

    async def once(limit: int) -> Completion:
        parts: list[str] = []
        prompt_tokens = 0
        completion_tokens = 0
        async for chunk in stream_chat(target, turns, temperature=temperature, max_tokens=limit, **({"trace": trace} if trace else {})):
            if chunk.type == "delta" and chunk.text:
                parts.append(chunk.text)
            elif chunk.type == "usage":
                prompt_tokens = chunk.prompt_tokens
                completion_tokens = chunk.completion_tokens
        text = "".join(parts).strip()
        if prompt_tokens <= 0:
            prompt_tokens = max(1, sum(len(t.content) for t in turns) // 2)
        if completion_tokens <= 0:
            completion_tokens = max(1, len(text) // 2)
        return Completion(text=text, prompt_tokens=prompt_tokens, completion_tokens=completion_tokens)

    async def run() -> Completion:
        first = await once(max_tokens)
        if first.text:
            return first
        from ..tower import bus
        if trace and bus.signal is not None:
            await bus.publish("model.retry","empty_response", task=trace[1], agent=trace[2],
                              provider=target.provider_id, model=target.model)
        second = await once(max(max_tokens * 3, 1600))
        return Completion(
            text=second.text,
            prompt_tokens=first.prompt_tokens + second.prompt_tokens,
            completion_tokens=first.completion_tokens + second.completion_tokens,
        )

    if timeout is None:
        return await run()
    return await asyncio.wait_for(run(), timeout=max(1.0, timeout))


async def _guarded_complete(
    state: TaskState,
    *,
    target: ChatTarget,
    system: str,
    user: str,
    max_tokens: int,
    agent_key: str = "supervisor",
    extra_turns: list[ChatTurn] | None = None,
) -> Completion:
    """护栏内的模型调用：暂停点检查、Token 预算检查、剩余时间检查与超时换算。"""
    control = get_control(state["task_id"])
    if control is not None:
        await control.checkpoint()

    if state["token_budget"] - state["tokens_used"] <= 0:
        raise TaskStopped("token_budget", "已达到 Token 预算上限，讨论提前结束")
    remaining = (state["deadline_ms"] - now_ms()) / 1000.0
    if remaining <= 1.0:
        raise TaskStopped("timeout", "已达到讨论时长上限，讨论提前结束")
    turns = [ChatTurn("system", system), ChatTurn("user", user), *(extra_turns or [])]
    try:
        stage = "analyzing" if system == SUPERVISOR_ANALYZE_SYSTEM else (
            "reviewing" if system == SUPERVISOR_VERDICT_SYSTEM or agent_key == "reviewer" else "discussing"
        )
        return await complete(target, turns, max_tokens=max_tokens, timeout=min(remaining, 120.0),
                              trace=("task",state["task_id"],agent_key,stage))
    except asyncio.TimeoutError as exc:
        raise TaskStopped("timeout", "模型调用超时，已达到讨论时长上限") from exc


async def _emit_stop(task_id: str, stop: TaskStopped, state: TaskState, usage: dict[str, int], **extra: Any) -> None:
    event_type = "budget.exceeded" if stop.reason == "token_budget" else "timeout.reached"
    await emit_event(
        task_id,
        event_type,
        {
            "reason": stop.reason,
            "message": stop.message,
            "tokens_used": usage["tokens_used"],
            "budget": state["token_budget"],
            "model_calls": usage["model_calls"],
            **extra,
        },
    )


# --------------------------------------------------------------------------- 节点


async def node_analyze(state: TaskState) -> dict[str, Any]:
    task_id = state["task_id"]
    usage = {k: state[k] for k in ("tokens_used", "prompt_tokens", "completion_tokens", "model_calls")}
    base: dict[str, Any] = {
        "reason": "",
        "focus": "",
        "seats": [],
        "contributions": [],
        "round": 0,
        "stopped_reason": "",
        "stop_message": "",
        **usage,
    }

    await emit_event(task_id, "analysis.started", {"status": "analyzing"})
    await _set_status(task_id, "analyzing")
    target = await _task_target(task_id)
    try:
        comp = await _guarded_complete(
            state,
            target=target,
            system=SUPERVISOR_ANALYZE_SYSTEM,
            user=_analyze_prompt(state["goal"], state.get("feedback", ""), state["max_rounds"]),
            max_tokens=MAX_ANALYZE_TOKENS,
        )
    except TaskStopped as stop:
        await _emit_stop(task_id, stop, state, usage)
        return {**base, "complexity": "complex", "stopped_reason": stop.reason, "stop_message": stop.message}

    usage["tokens_used"] += comp.prompt_tokens + comp.completion_tokens
    usage["prompt_tokens"] += comp.prompt_tokens
    usage["completion_tokens"] += comp.completion_tokens
    usage["model_calls"] += 1

    data = extract_json_object(comp.text) or {}
    complexity = "simple" if str(data.get("complexity", "")).strip().lower() == "simple" else "complex"
    seats = _pick_seats(data.get("seats")) if complexity == "complex" else []
    reason = _clip_text(data.get("reason"), 300) or "总指挥未给出判定理由"
    focus = _clip_text(data.get("focus"), 300)

    await _record_usage(task_id, _with_usage(state, usage))
    async with get_sessionmaker()() as session:
        task = await session.get(Task, task_id)
        if task is not None:
            task.complexity = complexity
            task.updated_at = now_ms()
            await session.commit()

    profiles = await _profiles(seats) if seats else {}
    await emit_event(
        task_id,
        "supervisor.decision",
        {
            "complexity": complexity,
            "reason": reason,
            "focus": focus,
            "seats": [{"key": k, "name": profiles[k][0]} for k in seats],
            "rounds": state["max_rounds"] if complexity == "complex" else 0,
            "provider_name": target.provider_name,
            "model": target.model,
        },
    )
    await emit_event(task_id, "usage.updated", _usage_payload(state, usage))
    return {
        **base,
        **usage,
        "complexity": complexity,
        "seats": seats,
        "reason": reason,
        "focus": focus,
    }


def _make_round_node(round_no: int):
    label = ROUND_LABELS[round_no]
    round_idx = round_no - 1

    async def node(state: TaskState) -> dict[str, Any]:
        task_id = state["task_id"]
        usage = {k: state[k] for k in ("tokens_used", "prompt_tokens", "completion_tokens", "model_calls")}
        contributions = list(state.get("contributions", []))
        seats = [k for k in state.get("seats", []) if k in DISCUSSION_CANDIDATES]

        profiles = await _profiles(seats)
        await emit_event(
            task_id,
            "round.started",
            {"round": round_no, "round_idx": round_idx, "label": label, "seats": [{"key": k, "name": profiles[k][0]} for k in seats]},
        )
        await _set_status(task_id, "discussing")
        target = await _task_target(task_id)
        started = time.perf_counter()

        for seat_key in seats:
            name, system_prompt = profiles[seat_key]
            await emit_event(
                task_id,
                "agent.thinking",
                {"round": round_no, "round_idx": round_idx, "round_label": label, "agent_key": seat_key, "agent_name": name, "model": target.model},
            )
            user_prompt = _round_prompt(round_no, state, contributions, seat_key, name)
            try:
                comp = await _guarded_complete(
                    _with_usage(state, usage), target=target, agent_key=seat_key, system=system_prompt, user=user_prompt, max_tokens=MAX_AGENT_TURN_TOKENS
                )
            except TaskStopped as stop:
                await _record_usage(task_id, _with_usage(state, usage))
                await _emit_stop(task_id, stop, state, usage, round=round_no, agent_key=seat_key)
                return {
                    "round": round_idx,
                    "contributions": contributions,
                    **usage,
                    "stopped_reason": stop.reason,
                    "stop_message": stop.message,
                }

            text = comp.text.strip() or "（本轮未返回内容）"
            msg = await _persist_agent_message(
                conversation_id=state["conversation_id"],
                task_id=task_id,
                seat_key=seat_key,
                round_idx=round_idx,
                content=text,
                token_in=comp.prompt_tokens,
                token_out=comp.completion_tokens,
            )
            contributions.append(
                {
                    "round": round_no,
                    "round_idx": round_idx,
                    "agent_key": seat_key,
                    "agent_name": name,
                    "content": text,
                    "message_id": msg["id"],
                }
            )
            usage["tokens_used"] += comp.prompt_tokens + comp.completion_tokens
            usage["prompt_tokens"] += comp.prompt_tokens
            usage["completion_tokens"] += comp.completion_tokens
            usage["model_calls"] += 1
            await _record_usage(task_id, _with_usage(state, usage))
            await emit_event(
                task_id,
                "agent.spoke",
                {
                    "round": round_no,
                    "round_idx": round_idx,
                    "round_label": label,
                    "agent_key": seat_key,
                    "agent_name": name,
                    "message_id": msg["id"],
                    "content": text,
                    "token_in": comp.prompt_tokens,
                    "token_out": comp.completion_tokens,
                    "created_at": msg["created_at"],
                },
            )
            await emit_event(task_id, "usage.updated", _usage_payload(state, usage))

        await emit_event(
            task_id,
            "round.completed",
            {"round": round_no, "round_idx": round_idx, "label": label, "duration_ms": int((time.perf_counter() - started) * 1000)},
        )
        return {"round": round_idx, "contributions": contributions, **usage}

    node.__name__ = f"node_round_{round_no}"
    return node


async def node_verdict(state: TaskState) -> dict[str, Any]:
    task_id = state["task_id"]
    usage = {k: state[k] for k in ("tokens_used", "prompt_tokens", "completion_tokens", "model_calls")}
    goal = state["goal"]
    revision = int(state.get("revision", 1))
    stop_reason = state.get("stopped_reason", "")
    stop_message = state.get("stop_message", "")

    await emit_event(task_id, "verdict.started", {"status": "drafting"})
    await _set_status(task_id, "drafting")
    target = await _task_target(task_id)

    raw_plan: dict[str, Any] | None = None
    if not stop_reason:
        complexity = state.get("complexity", "complex")
        prompt = _verdict_prompt(state) if complexity == "complex" else _simple_plan_prompt(state)
        try:
            comp = await _guarded_complete(
                _with_usage(state, usage),
                target=target,
                system=SUPERVISOR_VERDICT_SYSTEM,
                user=prompt,
                max_tokens=MAX_VERDICT_TOKENS if complexity == "complex" else MAX_SIMPLE_PLAN_TOKENS,
            )
            usage["tokens_used"] += comp.prompt_tokens + comp.completion_tokens
            usage["prompt_tokens"] += comp.prompt_tokens
            usage["completion_tokens"] += comp.completion_tokens
            usage["model_calls"] += 1
            await _record_usage(task_id, _with_usage(state, usage))
            await emit_event(task_id, "usage.updated", _usage_payload(state, usage))
            parsed = extract_json_object(comp.text)
            if parsed is None:
                # 方案 JSON 解析失败（常见于输出被截断或夹带解释文字）：同一轮内只重试一次，要求更精简的 JSON
                retry = await _guarded_complete(
                    _with_usage(state, usage),
                    target=target,
                    system=SUPERVISOR_VERDICT_SYSTEM,
                    user=prompt,
                    max_tokens=MAX_VERDICT_RETRY_TOKENS,
                    extra_turns=[
                        ChatTurn("assistant", _clip_text(comp.text, 1200) or "（空）"),
                        ChatTurn(
                            "user",
                            "上一次输出不是合法 JSON（可能被截断，或包含裸换行 / 多余文字）。"
                            "请重新只输出一个合法且精简的 JSON 对象：steps 3–4 步，每步 title ≤ 16 字、detail ≤ 60 字，"
                            "各清单 ≤ 3 条，不要 markdown 围栏，不要任何解释文字，也不要尾随逗号。",
                        ),
                    ],
                )
                usage["tokens_used"] += retry.prompt_tokens + retry.completion_tokens
                usage["prompt_tokens"] += retry.prompt_tokens
                usage["completion_tokens"] += retry.completion_tokens
                usage["model_calls"] += 1
                await _record_usage(task_id, _with_usage(state, usage))
                await emit_event(task_id, "usage.updated", _usage_payload(state, usage))
                parsed = extract_json_object(retry.text)
            if parsed is not None:
                raw_plan = parsed
        except TaskStopped as stop:
            stop_reason = stop.reason
            stop_message = stop.message
            await _emit_stop(task_id, stop, state, usage, round=0)

    if raw_plan is not None:
        plan = normalize_plan(raw_plan, goal=goal, revision=revision)
        plan["degraded"] = False
        plan["stop_reason"] = ""
    else:
        if not stop_reason:
            stop_reason = "invalid_plan"
            stop_message = "总指挥未能返回有效的结构化方案，已根据讨论纪要自动整理，建议重新讨论。"
        plan = synthesize_plan(
            goal=goal,
            revision=revision,
            contributions=state.get("contributions", []),
            stop_reason=stop_reason,
            stop_message=stop_message,
            error=stop_message,
        )

    cost_view = {
        "prompt_tokens": usage["prompt_tokens"],
        "completion_tokens": usage["completion_tokens"],
        "total_tokens": usage["tokens_used"],
        "budget": state["token_budget"],
        "model_calls": usage["model_calls"],
    }
    plan["cost"] = cost_view
    risk_level = plan_risk_level(plan)

    async with get_sessionmaker()() as session:
        await session.execute(
            update(Approval)
            .where(Approval.task_id == task_id, Approval.status == "pending")
            .values(status="expired", decided_at=now_ms(), decision_note="方案已更新")
        )
        approval = Approval(
            id=new_id(),
            task_id=task_id,
            risk_level=risk_level,
            action="plan.approve",
            target=_clip_text(goal, 120),
            reason=_clip_text(plan.get("summary", ""), 300),
            requested_by="supervisor",
            status="pending",
        )
        session.add(approval)
        task = await session.get(Task, task_id)
        if task is None:
            raise RuntimeError("任务不存在")
        task.plan = plan
        task.status = "awaiting_approval"
        task.error = ""
        task.updated_at = now_ms()
        task.cost = {
            "tokens_used": cost_view["total_tokens"],
            "prompt_tokens": cost_view["prompt_tokens"],
            "completion_tokens": cost_view["completion_tokens"],
            "budget": state["token_budget"],
            "model_calls": cost_view["model_calls"],
            "max_rounds": state["max_rounds"],
            "seats": state.get("seats", []),
            "revision": revision,
        }
        result = dict(task.result or {})
        result.update(
            {
                "approval_id": approval.id,
                "revision": revision,
                "degraded": bool(plan.get("degraded")),
                "stop_reason": plan.get("stop_reason", ""),
            }
        )
        task.result = result
        await session.commit()
        await session.refresh(task)
        await session.refresh(approval)
        task_data = task_dict(task)
        approval_data = approval_dict(approval)

    await emit_event(task_id, "plan.ready", {"task": task_data, "approval": approval_data})
    return {**usage, "plan": plan, "stopped_reason": stop_reason}


# --------------------------------------------------------------------------- 条件边与构图


def _after_analyze(state: TaskState) -> str:
    if state.get("stopped_reason"):
        return "verdict"
    if state.get("complexity") == "simple":
        return "verdict"
    return "round_1"


def _after_round(next_round: int):
    def route(state: TaskState) -> str:
        if state.get("stopped_reason"):
            return "verdict"
        if int(state.get("max_rounds", 1)) >= next_round:
            return f"round_{next_round}"
        return "verdict"

    return route


def build_graph() -> StateGraph:
    """构建任务编排状态图（未编译；由 runner 用 SQLite checkpointer 编译）。"""
    graph = StateGraph(TaskState)
    graph.add_node("analyze", node_analyze)
    graph.add_node("round_1", _make_round_node(1))
    graph.add_node("round_2", _make_round_node(2))
    graph.add_node("round_3", _make_round_node(3))
    graph.add_node("verdict", node_verdict)

    graph.add_edge(START, "analyze")
    graph.add_conditional_edges("analyze", _after_analyze, {"round_1": "round_1", "verdict": "verdict"})
    graph.add_conditional_edges("round_1", _after_round(2), {"round_2": "round_2", "verdict": "verdict"})
    graph.add_conditional_edges("round_2", _after_round(3), {"round_3": "round_3", "verdict": "verdict"})
    graph.add_edge("round_3", "verdict")
    graph.add_edge("verdict", END)
    return graph
