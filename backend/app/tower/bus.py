"""SQLite is the durable queue. A local signal only wakes subscribers after commits."""

import asyncio
import json
import re
import sqlite3
from contextlib import contextmanager

from sqlalchemy import event
from sqlalchemy.orm import Session

from ..core.config import get_settings
from ..storage.models import now_ms

signal: asyncio.Event | None = None
loop: asyncio.AbstractEventLoop | None = None
listeners = 0
panel_listeners: set[asyncio.Event] = set()
extensions: dict[str, dict] = {}


@contextmanager
def connection(write=False):
    db = sqlite3.connect(get_settings().db_path, timeout=8)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        with db:
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield db
        if write:
            wake()
    finally:
        db.close()


@event.listens_for(Session, "after_commit")
def wake(_session=None):
    owner, event = loop, signal
    if owner is not None and event is not None and not owner.is_closed():
        # FastAPI sync handlers and SQLite writers run on worker threads.
        owner.call_soon_threadsafe(_notify, event)


def _notify(event):
    event.set()
    for listener in panel_listeners:
        listener.set()


def record(
    db,
    kind,
    status,
    *,
    task=None,
    agent=None,
    provider=None,
    model=None,
    duration=None,
    **meta,
):
    db.execute(
        """INSERT INTO execution_events
      (event_type,timestamp,task_id,agent_id,provider_id,model_id,status,duration,metadata)
      VALUES (?,?,?,?,?,?,?,?,?)""",
        (
            kind,
            now_ms(),
            task,
            agent,
            provider,
            model,
            status,
            duration,
            json.dumps(meta, ensure_ascii=False),
        ),
    )


def _write(kind, status, **kwargs):
    with connection(True) as db:
        record(db, kind, status, **kwargs)


async def publish(kind, status, **kwargs):
    await asyncio.to_thread(_write, kind, status, **kwargs)


async def emit_extension(
    runtime, status, *, task_id=None, agent_id=None, duration=None
):
    """In-process API for optional modules. No raw arguments, screenshots or keystrokes."""
    if runtime not in {"computer_use", "skill"} or status not in {
        "ready",
        "running",
        "failed",
        "completed",
        "cancelled",
        "stopped",
    }:
        raise ValueError("unsupported runtime event")
    for uid in (task_id, agent_id):
        if uid and not re.fullmatch(r"[\w.-]{1,64}", uid):
            raise ValueError("invalid runtime identifier")
    await publish(
        runtime + "." + status, status, task=task_id, agent=agent_id, duration=duration
    )
    extensions[runtime] = {"status": status, "timestamp": now_ms()}


def recover():
    with connection(True) as db:
        for table in (
            "model_calls",
            "workflow_runs",
            "workflow_run_steps",
            "tool_calls",
        ):
            patch = {
                "model_calls": "ended=?,error_code='interrupted'",
                "workflow_runs": "finished_at=?,error='上次运行中断'",
                "workflow_run_steps": "finished_at=?,error='上次运行中断'",
                "tool_calls": "updated_at=?,error='上次执行中断'",
            }[table]
            active = {
                "model_calls": ("thinking", "streaming"),
                "workflow_runs": ("running", "paused", "queued", "cancelling"),
            }.get(table, ("running",))
            db.execute(
                f"UPDATE {table} SET status='failed',{patch} WHERE status IN ({','.join('?' for _ in active)})",
                (now_ms(), *active),
            )
        record(db, "system.start", "ready")


async def start():
    global signal, loop
    loop = asyncio.get_running_loop()
    signal = asyncio.Event()
    extensions.clear()
    await asyncio.to_thread(recover)


async def stop():
    global signal, loop
    await publish("system.stop", "stopped")
    signal = None
    loop = None
