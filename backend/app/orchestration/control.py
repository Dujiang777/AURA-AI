"""任务协同控制：暂停 / 继续 / 取消，以及预算、超时两类护栏异常。"""

from __future__ import annotations

import asyncio
from typing import Any

from ..storage.db import get_sessionmaker
from ..storage.models import Task, now_ms
from .events import emit_event


class TaskCancelled(Exception):
    """用户取消任务（或服务关停）。"""


class TaskStopped(Exception):
    """护栏触发：reason 为 token_budget / timeout，任务应跳过剩余模型调用直接产出降级方案。"""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message


class TaskControl:
    """单进程内的任务控制块：pause/resume 通过 checkpoint 协作式让出，cancel 由 runner 取消协程。"""

    def __init__(self, task_id: str) -> None:
        self.task_id = task_id
        self.pause_requested = asyncio.Event()
        self._checkpoint_lock = asyncio.Lock()
        self._running = asyncio.Event()
        self.pause_requested.clear()
        self._running.set()
        self.cancelled = False
        self._prev_status = ""

    @property
    def paused(self) -> bool:
        return not self._running.is_set()

    def pause(self) -> None:
        self._running.clear()
        self.pause_requested.set()

    def resume(self) -> None:
        self.pause_requested.clear()
        self._running.set()

    def cancel(self) -> None:
        self.cancelled = True
        self.pause_requested.clear()
        self._running.set()

    def ensure_not_cancelled(self) -> None:
        if self.cancelled:
            raise TaskCancelled()

    async def checkpoint(self) -> None:
        if self._running.is_set():
            self.ensure_not_cancelled()
            return
        async with self._checkpoint_lock:
            await self._wait_until_resumed()

    async def _wait_until_resumed(self) -> None:
        """每个模型调用前调用：已取消则抛 TaskCancelled；暂停中则落库 paused 并等待继续 / 取消。"""
        self.ensure_not_cancelled()
        if self._running.is_set():
            return

        async with get_sessionmaker()() as session:
            task = await session.get(Task, self.task_id)
            if task is not None and task.status != "paused":
                self._prev_status = task.status
                task.status = "paused"
                task.updated_at = now_ms()
                await session.commit()
        await emit_event(self.task_id, "task.paused", {"status": "paused"})

        await self._running.wait()
        self.ensure_not_cancelled()

        restored = self._prev_status or "discussing"
        async with get_sessionmaker()() as session:
            task = await session.get(Task, self.task_id)
            if task is not None and task.status == "paused":
                task.status = restored
                task.updated_at = now_ms()
                await session.commit()
        await emit_event(self.task_id, "task.resumed", {"status": restored})


# --------------------------------------------------------------------------- 进程内注册表

_controls: dict[str, TaskControl] = {}
_runners: dict[str, asyncio.Task[Any]] = {}


def register_control(control: TaskControl) -> None:
    _controls[control.task_id] = control


def unregister_control(task_id: str) -> None:
    _controls.pop(task_id, None)


def get_control(task_id: str) -> TaskControl | None:
    return _controls.get(task_id)


def set_runner(task_id: str, runner: asyncio.Task[Any]) -> None:
    _runners[task_id] = runner


def pop_runner(task_id: str) -> None:
    _runners.pop(task_id, None)


def runner_of(task_id: str) -> asyncio.Task[Any] | None:
    return _runners.get(task_id)


def active_task_ids() -> list[str]:
    return list(_runners.keys())
