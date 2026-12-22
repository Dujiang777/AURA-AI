"""多模型讨论的协同控制：暂停 / 继续 / 取消 / 提前结束，以及护栏异常。"""

from __future__ import annotations

import asyncio
from typing import Any

from ..storage.db import get_sessionmaker
from ..storage.models import DebateSession, now_ms
from .events import emit_debate_event


class DebateCancelled(Exception):
    """用户取消讨论（或服务关停）。"""


class DebateStopped(Exception):
    """护栏触发：token_budget / timeout / cost_budget —— 停止新的模型调用并产出降级结论。"""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message

    def __str__(self) -> str:  # pragma: no cover - 便于日志
        return self.message


class DebateControl:
    """单进程内的讨论控制块：pause/resume 协作式让出，cancel 由 runner 取消协程。"""

    def __init__(self, session_id: str) -> None:
        self.session_id = session_id
        self.pause_requested = asyncio.Event()
        self._checkpoint_lock = asyncio.Lock()
        self._running = asyncio.Event()
        self.pause_requested.clear()
        self._running.set()
        self.cancelled = False
        self.finish_requested = False
        self.actor_calls: dict[str, asyncio.Task] = {}
        self.terminated: set[str] = set()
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

    def request_finish(self) -> None:
        """提前结束：不再发起新的阶段调用，直接进入评审；若处于暂停则同时恢复。"""
        self.finish_requested = True
        self.pause_requested.clear()
        self._running.set()

    def ensure_not_cancelled(self) -> None:
        if self.cancelled:
            raise DebateCancelled()

    async def checkpoint(self, *, round_no: int | None = None) -> None:
        if self._running.is_set():
            self.ensure_not_cancelled()
            return
        async with self._checkpoint_lock:
            await self._wait_until_resumed()

    async def _wait_until_resumed(self) -> None:
        """每次模型调用前调用：已取消抛 DebateCancelled；暂停则落库 paused 并等待继续/取消。"""
        self.ensure_not_cancelled()
        if self._running.is_set():
            return

        async with get_sessionmaker()() as session:
            row = await session.get(DebateSession, self.session_id)
            if row is not None and row.status != "paused":
                self._prev_status = row.status or "running"
                row.status = "paused"
                row.updated_at = now_ms()
                await session.commit()
        await emit_debate_event(self.session_id, "debate.paused", {"status": "paused"})

        await self._running.wait()
        self.ensure_not_cancelled()

        restored = self._prev_status or "running"
        async with get_sessionmaker()() as session:
            row = await session.get(DebateSession, self.session_id)
            if row is not None and row.status == "paused":
                row.status = restored
                row.updated_at = now_ms()
                await session.commit()
        await emit_debate_event(self.session_id, "debate.resumed", {"status": restored})


# --------------------------------------------------------------------------- 进程内注册表

_controls: dict[str, DebateControl] = {}
_runners: dict[str, asyncio.Task[Any]] = {}


def register_control(control: DebateControl) -> None:
    _controls[control.session_id] = control


def unregister_control(session_id: str) -> None:
    _controls.pop(session_id, None)


def get_control(session_id: str) -> DebateControl | None:
    return _controls.get(session_id)


def set_runner(session_id: str, runner: asyncio.Task[Any]) -> None:
    _runners[session_id] = runner


def pop_runner(session_id: str) -> None:
    _runners.pop(session_id, None)


def runner_of(session_id: str) -> asyncio.Task[Any] | None:
    return _runners.get(session_id)


def active_session_ids() -> list[str]:
    return list(_runners.keys())
