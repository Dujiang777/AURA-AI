"""工作流模块（阶段七）：步骤 DAG 定义 → 拓扑执行 → 运行状态可视化数据。

设计与安全边界：
- 工作流步骤只调用模型（Agent 席位的系统提示词 + 渲染后的提示），本阶段不直接执行工具；
  工具类步骤仍走任务方案执行器（Tool Gateway），两条链路互不越权。
- 提示词模板只做占位符替换（{goal} / {output.<key>} / {outputs}），不 eval、不拼接 shell。
- 运行可取消：置 cancelling 后在步骤边界停止；单步模型调用带超时。
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ..models.base import ChatTurn, ModelError
from ..models.registry import resolve_target
from ..orchestration.nodes import complete
from ..storage.db import get_sessionmaker
from ..storage.models import Agent, Workflow, WorkflowRun, WorkflowRunStep, new_id, now_ms

logger = logging.getLogger("aura.workflows")

MAX_STEPS = 12
MAX_OUTPUT_CHARS = 20_000
STEP_MAX_TOKENS = 2200
STEP_TIMEOUT_S = 150.0

RUN_ACTIVE = frozenset({"queued", "running", "paused", "cancelling"})
RUN_TERMINAL = frozenset({"completed", "failed", "cancelled"})

# --------------------------------------------------------------------------- 预置工作流

BUILTIN_WORKFLOWS: list[dict[str, Any]] = [
    {
        "name": "研究 → 初稿 → 评审",
        "description": "经典内容流水线：研究员梳理事实，策划师产出初稿，审核员给出评审结论。",
        "steps": [
            {
                "key": "research",
                "name": "梳理事实",
                "agent_key": "researcher",
                "prompt": "围绕目标整理已知事实、关键假设与信息缺口，输出结构化清单。\n\n目标：{goal}",
                "depends_on": [],
            },
            {
                "key": "draft",
                "name": "产出初稿",
                "agent_key": "planner",
                "prompt": "基于研究结论写出一份可交付的初稿。\n\n目标：{goal}\n\n研究结论：\n{output.research}",
                "depends_on": ["research"],
            },
            {
                "key": "review",
                "name": "评审把关",
                "agent_key": "reviewer",
                "prompt": "对初稿做验收评审：指出优点、问题与修改建议，给出通过 / 不通过结论。\n\n目标：{goal}\n\n初稿：\n{output.draft}",
                "depends_on": ["draft"],
            },
        ],
    },
    {
        "name": "问题分析 → 方案 → 风险审查",
        "description": "决策类流水线：分析师拆问题，策划师给方案，审核员做风险审查。",
        "steps": [
            {
                "key": "analyze",
                "name": "问题分析",
                "agent_key": "analyst",
                "prompt": "分析目标背后的问题结构、约束与关键变量，输出分析结论。\n\n目标：{goal}",
                "depends_on": [],
            },
            {
                "key": "plan",
                "name": "形成方案",
                "agent_key": "planner",
                "prompt": "基于分析结论给出可执行方案（步骤 / 负责人 / 验收标准）。\n\n目标：{goal}\n\n分析结论：\n{output.analyze}",
                "depends_on": ["analyze"],
            },
            {
                "key": "risk",
                "name": "风险审查",
                "agent_key": "reviewer",
                "prompt": "审查方案的风险与漏洞，给出风险等级与缓解措施。\n\n目标：{goal}\n\n方案：\n{output.plan}",
                "depends_on": ["plan"],
            },
        ],
    },
]


# --------------------------------------------------------------------------- 校验


def validate_steps(steps: Any) -> list[dict[str, Any]]:
    """校验步骤 DAG：键唯一、依赖存在、无环。返回规范化步骤列表，失败抛 ValueError（中文）。"""
    if not isinstance(steps, list) or not steps:
        raise ValueError("工作流至少需要一个步骤")
    if len(steps) > MAX_STEPS:
        raise ValueError(f"工作流步骤数超过上限 {MAX_STEPS}")
    normalized: list[dict[str, Any]] = []
    keys: set[str] = set()
    for i, raw in enumerate(steps):
        if not isinstance(raw, dict):
            raise ValueError(f"第 {i + 1} 个步骤格式不正确")
        key = str(raw.get("key") or "").strip()
        name = str(raw.get("name") or "").strip()
        agent_key = str(raw.get("agent_key") or "").strip()
        prompt = str(raw.get("prompt") or "").strip()
        deps_raw = raw.get("depends_on") or []
        if not key or not name or not prompt:
            raise ValueError(f"第 {i + 1} 个步骤缺少 key / name / prompt")
        if key in keys:
            raise ValueError(f"步骤 key 重复：{key}")
        if not isinstance(deps_raw, list) or any(not isinstance(d, str) for d in deps_raw):
            raise ValueError(f"步骤「{name}」的 depends_on 必须是字符串列表")
        keys.add(key)
        normalized.append(
            {
                "key": key,
                "name": name[:120],
                "agent_key": agent_key or "executor",
                "prompt": prompt[:8000],
                "skill": str(raw.get("skill") or "")[:64],
                "depends_on": [d.strip() for d in deps_raw if d.strip()],
            }
        )
    for s in normalized:
        for d in s["depends_on"]:
            if d not in keys:
                raise ValueError(f"步骤「{s['name']}」依赖了不存在的步骤：{d}")
            if d == s["key"]:
                raise ValueError(f"步骤「{s['name']}」不能依赖自己")
    # 拓扑排序查环
    try:
        topo_order(normalized)
    except ValueError as exc:
        raise ValueError(f"步骤依赖成环：{exc}") from exc
    return normalized


def topo_order(steps: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Kahn 拓扑排序；有环时抛 ValueError（列出无法排序的 key）。"""
    by_key = {s["key"]: s for s in steps}
    indeg = {s["key"]: len(s["depends_on"]) for s in steps}
    ready = [k for k, n in indeg.items() if n == 0]
    out: list[dict[str, Any]] = []
    while ready:
        k = ready.pop(0)
        out.append(by_key[k])
        for s in steps:
            if k in s["depends_on"]:
                indeg[s["key"]] -= 1
                if indeg[s["key"]] == 0:
                    ready.append(s["key"])
    if len(out) != len(steps):
        stuck = [k for k, n in indeg.items() if n > 0]
        raise ValueError("、".join(stuck))
    return out


# --------------------------------------------------------------------------- 序列化


def workflow_dict(w: Workflow) -> dict[str, Any]:
    return {
        "id": w.id,
        "name": w.name,
        "description": w.description,
        "steps": w.steps or [],
        "builtin": bool(w.builtin),
        "created_at": w.created_at,
        "updated_at": w.updated_at,
    }


def run_dict(r: WorkflowRun, steps: list[WorkflowRunStep] | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": r.id,
        "workflow_id": r.workflow_id,
        "goal": r.goal,
        "status": r.status,
        "error": r.error,
        "result": r.result or {},
        "started_at": r.started_at,
        "finished_at": r.finished_at,
        "created_at": r.created_at,
        "updated_at": r.updated_at,
    }
    if steps is not None:
        out["steps"] = [run_step_dict(s) for s in steps]
    return out


def run_step_dict(s: WorkflowRunStep) -> dict[str, Any]:
    return {
        "id": s.id,
        "step_key": s.step_key,
        "ordinal": s.ordinal,
        "name": s.name,
        "agent_key": s.agent_key,
        "status": s.status,
        "output": s.output,
        "error": s.error,
        "prompt": s.prompt,
        "started_at": s.started_at,
        "finished_at": s.finished_at,
    }


# --------------------------------------------------------------------------- 预置种子


async def seed_builtin_workflows(session: AsyncSession) -> int:
    existing = (await session.execute(select(Workflow.id).limit(1))).scalar_one_or_none()
    if existing is not None:
        return 0
    n = 0
    for spec in BUILTIN_WORKFLOWS:
        session.add(
            Workflow(
                id=new_id(),
                name=spec["name"],
                description=spec["description"],
                steps=spec["steps"],
                builtin=True,
            )
        )
        n += 1
    await session.flush()
    return n


# --------------------------------------------------------------------------- 执行引擎

_runners: dict[str, asyncio.Task[Any]] = {}


_gates: dict[str, asyncio.Event] = {}
pause_requests: dict[str, asyncio.Event] = {}


async def checkpoint_workflow(run_id):
    gate = _gates.get(run_id)
    if gate and not gate.is_set():
        async with get_sessionmaker()() as session:
            await session.execute(update(WorkflowRun).where(WorkflowRun.id==run_id,WorkflowRun.status=="running").values(status="paused"))
            await session.commit()
        await gate.wait()
        async with get_sessionmaker()() as session:
            await session.execute(update(WorkflowRun).where(WorkflowRun.id==run_id,WorkflowRun.status=="paused").values(status="running"))
            await session.commit()


def control_workflow(run_id, action):
    gate = _gates.get(run_id)
    if gate is None or run_id not in _runners:
        return False
    if action == "pause":
        gate.clear()
        pause_requests[run_id].set()
    elif action == "resume":
        gate.set()
        pause_requests[run_id].clear()
    elif action in {"cancel","terminate"}:
        _runners[run_id].cancel()
    else:
        return False
    return True


def start_workflow_run(run_id: str) -> asyncio.Task[Any]:
    pause_requests[run_id] = asyncio.Event()
    _gates[run_id] = asyncio.Event()
    _gates[run_id].set()
    task = asyncio.create_task(_execute_run(run_id))
    task.add_done_callback(lambda _: _gates.pop(run_id,None))
    task.add_done_callback(lambda _: pause_requests.pop(run_id,None))
    _runners[run_id] = task
    task.add_done_callback(lambda _: _runners.pop(run_id, None))
    return task


async def shutdown_workflow_runs() -> None:
    for t in list(_runners.values()):
        t.cancel()
    await asyncio.gather(*list(_runners.values()),return_exceptions=True)
    _runners.clear()


def _render_prompt(template: str, goal: str, outputs: dict[str, str]) -> str:
    text = template.replace("{goal}", goal)
    text = text.replace("{outputs}", "\n\n".join(f"[{k}]\n{v}" for k, v in outputs.items()))
    for k, v in outputs.items():
        text = text.replace(f"{{output.{k}}}", v)
    return text


async def _agent_system_prompt(session: AsyncSession, agent_key: str) -> str:
    from ..agents.presets import AGENT_BY_KEY  # 延迟导入，避免循环

    res = await session.execute(select(Agent).where(Agent.key == agent_key))
    agent = res.scalar_one_or_none()
    if agent is not None and agent.system_prompt:
        return agent.system_prompt
    preset = AGENT_BY_KEY.get(agent_key)
    if preset is not None:
        return preset.system_prompt
    return "你是 AURA AI 工作流中的执行席位。请基于给定上下文完成本步骤任务，只输出结论文字。"


async def _execute_run(run_id: str) -> None:
    try:
        async with get_sessionmaker()() as session:
            run = await session.get(WorkflowRun, run_id)
            if run is None:
                return
            workflow = await session.get(Workflow, run.workflow_id)
            if workflow is None:
                run.status = "failed"
                run.error = "工作流定义已被删除"
                run.finished_at = now_ms()
                await session.commit()
                return
            steps_spec = list(workflow.steps or [])
            goal = run.goal
            run.started_at = now_ms()
            run.updated_at = now_ms()
            rows: list[WorkflowRunStep] = []
            for i, spec in enumerate(steps_spec):
                row = WorkflowRunStep(
                    id=new_id(),
                    run_id=run_id,
                    step_key=spec["key"],
                    ordinal=i,
                    name=spec.get("name") or spec["key"],
                    agent_key=spec.get("agent_key") or "",
                    status="pending",
                    prompt=spec.get("prompt") or "",
                )
                session.add(row)
                rows.append(row)
            await session.flush()
            # 原子迁移 queued → running：与取消请求竞态时不允许丢更新
            res = await session.execute(
                update(WorkflowRun)
                .where(WorkflowRun.id == run_id, WorkflowRun.status == "queued")
                .values(status="running", started_at=now_ms(), updated_at=now_ms())
            )
            if res.rowcount == 0:
                # 创建后立刻被取消：步骤全部标记跳过，状态定格为 cancelled
                await session.execute(
                    update(WorkflowRun)
                    .where(WorkflowRun.id == run_id, WorkflowRun.status.in_(("cancelling", "cancelled")))
                    .values(status="cancelled", finished_at=now_ms(), updated_at=now_ms())
                )
                for row in rows:
                    row.status = "skipped"
                await session.commit()
                return
            await session.commit()

        outputs: dict[str, str] = {}
        tokens = {"prompt": 0, "completion": 0, "calls": 0}
        order = topo_order(steps_spec)

        for spec in order:
            await checkpoint_workflow(run_id)
            async with get_sessionmaker()() as session:
                run = await session.get(WorkflowRun, run_id)
                if run is not None and run.status == "cancelling":
                    run.status = "cancelled"
                    run.finished_at = now_ms()
                    run.result = {"tokens": tokens, "outputs": outputs}
                    run.updated_at = now_ms()
                    res = await session.execute(
                        select(WorkflowRunStep).where(
                            WorkflowRunStep.run_id == run_id, WorkflowRunStep.status == "pending"
                        )
                    )
                    for s in res.scalars().all():
                        s.status = "skipped"
                    await session.commit()
                    return

            rendered = _render_prompt(spec.get("prompt") or "", goal, outputs)
            async with get_sessionmaker()() as session:
                res = await session.execute(
                    select(WorkflowRunStep).where(
                        WorkflowRunStep.run_id == run_id, WorkflowRunStep.step_key == spec["key"]
                    )
                )
                step_row = res.scalar_one()
                step_row.status = "running"
                step_row.started_at = now_ms()
                step_row.prompt = rendered[:8000]
                await session.commit()
                system = await _agent_system_prompt(session, spec.get("agent_key") or "")

            try:
                async with get_sessionmaker()() as session:
                    target = await resolve_target(session, provider_id=None, model=None)
                if spec.get("skill"):
                    from fastapi import HTTPException
                    from ..skills.runtime import workflow_step
                    try:
                        comp = await workflow_step(spec["skill"], run_id, spec.get("agent_key"), target, system, rendered)
                    except HTTPException as exc:
                        raise ModelError("skill_error", str(exc.detail)) from exc
                else:
                    comp = await complete(
                        target,
                        [ChatTurn("system", system), ChatTurn("user", rendered)],
                        max_tokens=STEP_MAX_TOKENS,
                        trace=("workflow",run_id,spec.get("agent_key"),"executing"),
                        timeout=STEP_TIMEOUT_S,
                    )
                text = (comp.text or "").strip() or "（本步骤没有返回内容）"
                outputs[spec["key"]] = text[:MAX_OUTPUT_CHARS]
                tokens["prompt"] += comp.prompt_tokens
                tokens["completion"] += comp.completion_tokens
                tokens["calls"] += 1
                async with get_sessionmaker()() as session:
                    res = await session.execute(
                        select(WorkflowRunStep).where(
                            WorkflowRunStep.run_id == run_id, WorkflowRunStep.step_key == spec["key"]
                        )
                    )
                    step_row = res.scalar_one()
                    step_row.status = "completed"
                    step_row.output = text[:MAX_OUTPUT_CHARS]
                    step_row.finished_at = now_ms()
                    await session.commit()
            except ModelError as exc:
                async with get_sessionmaker()() as session:
                    res = await session.execute(
                        select(WorkflowRunStep).where(
                            WorkflowRunStep.run_id == run_id, WorkflowRunStep.step_key == spec["key"]
                        )
                    )
                    step_row = res.scalar_one()
                    step_row.status = "failed"
                    step_row.error = exc.message
                    step_row.finished_at = now_ms()
                    run = await session.get(WorkflowRun, run_id)
                    if run is not None:
                        run.status = "failed"
                        run.error = f"步骤「{step_row.name}」失败：{exc.message}"
                        run.result = {"tokens": tokens, "outputs": outputs}
                        run.finished_at = now_ms()
                        run.updated_at = now_ms()
                    await session.commit()
                return
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - 步骤级兜底，避免后台任务静默死亡
                logger.exception("workflow step crashed: %s", spec.get("key"))
                async with get_sessionmaker()() as session:
                    res = await session.execute(
                        select(WorkflowRunStep).where(
                            WorkflowRunStep.run_id == run_id, WorkflowRunStep.step_key == spec["key"]
                        )
                    )
                    step_row = res.scalar_one()
                    step_row.status = "failed"
                    step_row.error = f"步骤执行异常：{exc}"
                    step_row.finished_at = now_ms()
                    run = await session.get(WorkflowRun, run_id)
                    if run is not None:
                        run.status = "failed"
                        run.error = f"步骤「{step_row.name}」执行异常"
                        run.result = {"tokens": tokens, "outputs": outputs}
                        run.finished_at = now_ms()
                        run.updated_at = now_ms()
                    await session.commit()
                return

        async with get_sessionmaker()() as session:
            run = await session.get(WorkflowRun, run_id)
            if run is not None:
                if run.status == "cancelling":
                    run.status = "cancelled"
                    # 尚未开始的步骤标记跳过
                    res = await session.execute(
                        select(WorkflowRunStep).where(
                            WorkflowRunStep.run_id == run_id, WorkflowRunStep.status == "pending"
                        )
                    )
                    for s in res.scalars().all():
                        s.status = "skipped"
                else:
                    run.status = "completed"
                run.result = {"tokens": tokens, "outputs": outputs}
                run.finished_at = now_ms()
                run.updated_at = now_ms()
                await session.commit()
    except asyncio.CancelledError:
        async with get_sessionmaker()() as session:
            run = await session.get(WorkflowRun, run_id)
            if run is not None and run.status not in RUN_TERMINAL:
                run.status = "cancelled"
                await session.execute(update(WorkflowRunStep).where(WorkflowRunStep.run_id==run_id,WorkflowRunStep.status=="running").values(status="cancelled",finished_at=now_ms()))
                run.error = "运行被中断"
                run.finished_at = now_ms()
                await session.commit()
        raise
