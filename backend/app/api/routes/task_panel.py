"""Workspace activity for the right rail. Only summaries cross the shared stream."""

import asyncio
import json
from datetime import date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select

from ...agents.presets import BUILTIN_AGENTS
from ...storage.db import get_sessionmaker
from ...storage.models import Conversation, Task
from ...tower import bus
from ...tower.report import brief
from ..sse import SSE_HEADERS, sse_event
from . import accounts

router = APIRouter(prefix="/task-panel", tags=["tasks"])
_ORDER = {preset.key: i for i, preset in enumerate(BUILTIN_AGENTS)}


def denied_projects(db, request):
    user, _ = accounts.session(db, request)
    accounts.check(user or not request.headers.get("x-aura-session"), "请重新登录", 401)
    return accounts.project_exclusions(db, user)


def visible_tasks(denied):
    return (
        select(Task.id)
        .outerjoin(Conversation, Task.conversation_id == Conversation.id)
        .where(
            Task.project_id.is_(None) | Task.project_id.not_in(denied),
            Conversation.project_id.is_(None) | Conversation.project_id.not_in(denied),
        )
    )


async def task_access(request: Request):
    """Apply the same project policy to lists, deep links, streams and controls."""

    def exclusions():
        with accounts.database() as db:
            return denied_projects(db, request)

    denied = await asyncio.to_thread(exclusions)
    key = request.path_params.get("task_id") or request.query_params.get("task_id")
    if denied and key:
        async with get_sessionmaker()() as session:
            if not await session.scalar(visible_tasks(denied).where(Task.id == key)):
                raise HTTPException(404, "任务不存在")
    return denied


# Keep every open job, even if a newer batch of completed jobs fills the history.
# Select event cursors and progress only for rows that will actually be sent.
_JOBS = """
WITH blocked AS (SELECT value AS project FROM json_each(?)),
jobs AS (
  SELECT 'task' kind,t.id,t.conversation_id,NULL workflow_id,t.status,
         substr(t.goal,1,360) goal,t.updated_at,NULL stage,NULL round_no,NULL rounds
    FROM tasks t LEFT JOIN conversations c ON c.id=t.conversation_id
   WHERE NOT EXISTS (SELECT 1 FROM blocked WHERE project=t.project_id OR project=c.project_id)
  UNION ALL
  SELECT 'debate',d.id,d.conversation_id,NULL,d.status,substr(d.goal,1,360),
         d.updated_at,d.stage,d.round_no,d.rounds
    FROM debate_sessions d LEFT JOIN conversations c ON c.id=d.conversation_id
   WHERE NOT EXISTS (SELECT 1 FROM blocked WHERE project=c.project_id)
  UNION ALL
  SELECT 'workflow',w.id,NULL,w.workflow_id,w.status,substr(w.goal,1,360),
         coalesce(w.finished_at,w.updated_at),NULL,NULL,NULL
    FROM workflow_runs w
), ranked AS (
  SELECT *,CASE
     WHEN status IN ('awaiting_approval','awaiting_tool_approval') THEN 'waiting'
     WHEN status='paused' THEN 'paused'
     WHEN status IN ('queued','approved','analyzing','discussing','drafting','running',
                     'executing','cancelling','planning') THEN 'active'
     ELSE 'recent' END AS bucket FROM jobs
), latest AS (
  SELECT * FROM ranked WHERE bucket='recent' ORDER BY updated_at DESC,id DESC LIMIT 5
)
SELECT * FROM ranked WHERE bucket!='recent' OR (kind='task' AND id=?)
UNION SELECT * FROM latest ORDER BY updated_at DESC,id DESC
"""


def snapshot(request, watch=""):
    with accounts.database() as db:
        denied = denied_projects(db, request)
        if not db.in_transaction:
            db.execute("BEGIN")
        jobs = accounts.rows(db, _JOBS, json.dumps(sorted(denied)), watch)
        for job in jobs:
            key = job["id"]
            job["goal"] = brief(job["goal"])
            if job["kind"] == "task":
                last = db.execute(
                    "SELECT seq,type FROM task_events WHERE task_id=? ORDER BY seq DESC LIMIT 1",
                    (key,),
                ).fetchone()
                job["seq"], job["event"] = tuple(last) if last else (0, "")
                steps = db.execute(
                    """SELECT json_extract(s.value,'$.status'),json_extract(s.value,'$.title')
                       FROM tasks t, json_each(t.result,'$.execution.steps') s WHERE t.id=?""",
                    (key,),
                ).fetchall()
            elif job["kind"] == "workflow":
                steps = db.execute(
                    "SELECT status,name FROM workflow_run_steps WHERE run_id=? ORDER BY ordinal",
                    (key,),
                ).fetchall()
            else:
                continue
            job["total"] = len(steps)
            job["done"] = sum(s[0] in ("completed", "skipped") for s in steps)
            job["step"] = next(
                (
                    brief(s[1], 60)
                    for s in steps
                    if s[0] in ("running", "awaiting_approval")
                ),
                "",
            )
        agents = accounts.rows(
            db, "SELECT key,name,role FROM agents WHERE enabled=1 ORDER BY created_at"
        )
        agents.sort(key=lambda agent: _ORDER.get(agent["key"], 99))
        return {"items": jobs, "agents": agents}


@router.get("")
def get_panel(request: Request, watch: str = Query("", max_length=32)):
    return snapshot(request, watch)


def local_midnight(day: date) -> int:
    # Resolve each calendar boundary independently, including days with DST changes.
    return int(datetime.combine(day, time.min).timestamp()) * 1000


@router.get("/activity")
def activity(request: Request, period: Literal["7", "30"] = "7"):
    """Daily counts for the whole visible workspace, independent of list pagination."""
    today = date.today()
    first = today - timedelta(days=int(period) - 1)
    bins = {
        (first + timedelta(days=i)).isoformat(): {"messages": 0, "created": 0}
        for i in range(int(period))
    }
    with accounts.database() as db:
        denied = denied_projects(db, request)
        args = {
            "start": local_midnight(first),
            "end": local_midnight(today + timedelta(days=1)),
            "blocked": json.dumps(sorted(denied)),
        }
        rows = db.execute(
            """
            WITH blocked AS (SELECT value FROM json_each(:blocked))
            SELECT date(c.created_at / 1000, 'unixepoch', 'localtime') day, 'created', count(*)
              FROM conversations c
             WHERE c.created_at >= :start AND c.created_at < :end
               AND (c.project_id IS NULL OR c.project_id NOT IN (SELECT value FROM blocked))
             GROUP BY day
            UNION ALL
            SELECT date(m.created_at / 1000, 'unixepoch', 'localtime') day, 'messages', count(*)
              FROM messages m JOIN conversations c ON c.id=m.conversation_id
             WHERE m.created_at >= :start AND m.created_at < :end AND m.role != 'system'
               AND (c.project_id IS NULL OR c.project_id NOT IN (SELECT value FROM blocked))
             GROUP BY day
            """,
            args,
        )
        for day, metric, count in rows:
            bins[day][metric] = count
    return {"days": [{"day": day, **counts} for day, counts in bins.items()]}


@router.get("/stream")
async def stream_panel(request: Request, watch: str = Query("", max_length=32)):
    first = await asyncio.to_thread(snapshot, request, watch)

    async def frames():
        previous = first
        wake = asyncio.Event()
        bus.panel_listeners.add(wake)
        try:
            yield sse_event(first)
            # Recheck immediately so a commit between the first read and subscription is not lost.
            while bus.signal is not None and not await request.is_disconnected():
                wake.clear()
                try:
                    current = await asyncio.to_thread(snapshot, request, watch)
                except HTTPException:
                    yield sse_event({"revoked": True})
                    return
                if current != previous:
                    yield sse_event(current)
                    previous = current
                try:
                    await asyncio.wait_for(wake.wait(), timeout=4)
                    await asyncio.sleep(0.16)  # coalesce bursts of committed events
                except TimeoutError:
                    yield sse_event({"heartbeat": True})
        finally:
            bus.panel_listeners.discard(wake)

    return StreamingResponse(
        frames(), media_type="text/event-stream", headers=dict(SSE_HEADERS)
    )
