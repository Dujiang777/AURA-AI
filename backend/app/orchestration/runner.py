"""任务后台运行器：编译图、执行、暂停 / 继续 / 取消、异常收敛与启动恢复。"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from sqlalchemy import select

from ..core.config import get_settings
from ..models.base import ModelError
from ..storage.db import get_sessionmaker
from ..storage.models import Task, now_ms
from .control import (
    TaskCancelled,
    TaskControl,
    pop_runner,
    register_control,
    runner_of,
    set_runner,
    unregister_control,
)
from .events import emit_event
from .nodes import build_graph

logger = logging.getLogger("aura.orchestration.runner")

ACTIVE_STATUSES: frozenset[str] = frozenset(
    {"queued", "analyzing", "discussing", "drafting", "paused", "executing", "awaiting_tool_approval"}
)
TERMINAL_STATUSES: frozenset[str] = frozenset({"completed", "rejected", "cancelled", "failed"})


def default_options() -> dict[str, Any]:
    settings = get_settings()
    return {
        "max_rounds": int(settings.discussion_default_rounds),
        "token_budget": int(settings.discussion_token_budget),
        "timeout_seconds": int(settings.discussion_timeout_seconds),
    }


def normalize_options(opts: dict[str, Any] | None) -> dict[str, Any]:
    settings = get_settings()
    base = default_options()
    if not opts:
        return base
    max_rounds = opts.get("max_rounds")
    if max_rounds is None:
        max_rounds = base["max_rounds"]
    max_rounds = max(1, min(int(max_rounds), int(settings.discussion_max_rounds)))
    token_budget = opts.get("token_budget")
    token_budget = base["token_budget"] if token_budget is None else max(200, min(int(token_budget), 200_000))
    timeout_seconds = opts.get("timeout_seconds")
    timeout_seconds = base["timeout_seconds"] if timeout_seconds is None else max(5, min(int(timeout_seconds), 1800))
    return {"max_rounds": max_rounds, "token_budget": token_budget, "timeout_seconds": timeout_seconds}


async def _finalize_cancelled(task_id: str) -> None:
    try:
        async with get_sessionmaker()() as session:
            task = await session.get(Task, task_id)
            if task is not None and task.status not in TERMINAL_STATUSES:
                task.status = "cancelled"
                task.updated_at = now_ms()
                await session.commit()
        await emit_event(task_id, "task.cancelled", {"status": "cancelled"})
    except Exception:  # noqa: BLE001 - 清理路径不再抛出
        logger.warning("取消任务收尾失败 task=%s", task_id, exc_info=True)


async def _finalize_failed(task_id: str, code: str, message: str) -> None:
    try:
        async with get_sessionmaker()() as session:
            task = await session.get(Task, task_id)
            if task is not None and task.status not in TERMINAL_STATUSES:
                task.status = "failed"
                task.error = message
                task.updated_at = now_ms()
                await session.commit()
        await emit_event(task_id, "task.failed", {"code": code, "message": message, "status": "failed"})
    except Exception:  # noqa: BLE001
        logger.warning("失败任务收尾失败 task=%s", task_id, exc_info=True)


async def _run(task_id: str, control: TaskControl, *, revision: int, feedback: str, opts: dict[str, Any]) -> None:
    settings = get_settings()
    try:
        async with get_sessionmaker()() as session:
            task = await session.get(Task, task_id)
            if task is None:
                return
            goal = task.goal
            conversation_id = task.conversation_id or ""

        state: dict[str, Any] = {
            "task_id": task_id,
            "conversation_id": conversation_id,
            "goal": goal,
            "revision": int(revision),
            "feedback": feedback or "",
            "max_rounds": int(opts["max_rounds"]),
            "token_budget": int(opts["token_budget"]),
            "timeout_seconds": int(opts["timeout_seconds"]),
            "deadline_ms": now_ms() + int(opts["timeout_seconds"]) * 1000,
            "tokens_used": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "model_calls": 0,
            "complexity": "",
            "reason": "",
            "focus": "",
            "seats": [],
            "round": 0,
            "contributions": [],
            "stopped_reason": "",
            "stop_message": "",
        }
        try:
            async with AsyncSqliteSaver.from_conn_string(str(settings.checkpoints_path)) as saver:
                graph = build_graph().compile(checkpointer=saver)
                await graph.ainvoke(
                    state,
                    {"configurable": {"thread_id": f"{task_id}:r{int(revision)}"}, "recursion_limit": 40},
                )
        except asyncio.CancelledError:
            await asyncio.shield(_finalize_cancelled(task_id))
            return
        except TaskCancelled:
            await asyncio.shield(_finalize_cancelled(task_id))
            return
        except ModelError as exc:
            await _finalize_failed(task_id, exc.code, exc.message)
            return
        except Exception:  # noqa: BLE001 - 未预期异常统一收敛为任务失败，不泄漏堆栈给前端
            logger.exception("任务编排失败 task=%s", task_id)
            await _finalize_failed(task_id, "unknown_error", "任务编排发生内部错误，请查看后端日志")
            return
    finally:
        unregister_control(task_id)
        pop_runner(task_id)


def start_task(task_id: str, *, revision: int = 1, feedback: str = "", opts: dict[str, Any] | None = None) -> asyncio.Task[Any]:
    """启动后台任务（调用方必须处于运行中的事件循环内）。"""
    options = normalize_options(opts)
    control = TaskControl(task_id)
    register_control(control)
    runner = asyncio.create_task(
        _run(task_id, control, revision=revision, feedback=feedback, opts=options),
        name=f"aura-task-{task_id}",
    )
    set_runner(task_id, runner)
    return runner


def pause_task(task_id: str) -> bool:
    control = get_task_control(task_id)
    if control is None or runner_of(task_id) is None:
        return False
    control.pause()
    return True


def resume_task(task_id: str) -> bool:
    control = get_task_control(task_id)
    if control is None or runner_of(task_id) is None:
        return False
    control.resume()
    return True


def cancel_task(task_id: str) -> bool:
    control = get_task_control(task_id)
    runner = runner_of(task_id)
    if control is None or runner is None:
        return False
    control.cancel()
    runner.cancel()
    return True


def get_task_control(task_id: str) -> TaskControl | None:
    from .control import get_control

    return get_control(task_id)


async def shutdown_runners() -> None:
    """应用关停：取消所有运行中的任务并等待它们完成收尾。"""
    from .control import active_task_ids

    ids = active_task_ids()
    if not ids:
        return
    for task_id in ids:
        control = get_task_control(task_id)
        if control is not None:
            control.cancel()
        runner = runner_of(task_id)
        if runner is not None:
            runner.cancel()
    runners = [runner_of(i) for i in ids]
    await asyncio.gather(*[r for r in runners if r is not None], return_exceptions=True)


async def recover_interrupted_tasks() -> int:
    """启动时把上一个进程遗留的未完成任务标记为失败（单进程运行，无法从中断点继续运行内存中的任务）。"""
    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(select(Task).where(Task.status.in_(tuple(ACTIVE_STATUSES))))
        ).scalars().all()
        for task in rows:
            task.status = "failed"
            task.error = "本地服务重启，任务已中断，请重新发起"
            task.updated_at = now_ms()
        await session.commit()
        ids = [t.id for t in rows]
    for task_id in ids:
        try:
            await emit_event(
                task_id,
                "task.failed",
                {"code": "interrupted", "message": "本地服务重启，任务已中断，请重新发起", "status": "failed"},
            )
        except Exception:  # noqa: BLE001
            logger.warning("中断任务事件写入失败 task=%s", task_id, exc_info=True)
    return len(ids)
