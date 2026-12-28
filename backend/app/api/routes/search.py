"""Local finder. Search terms stay in the request body, out of URL logs."""

from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select

from ...storage.db import get_sessionmaker
from ...storage.models import Project, Task, Workflow
from .accounts import project_guard
from .conversations import conversation_page
from .task_panel import local_midnight, visible_tasks

router = APIRouter(tags=["search"])


class SearchRequest(BaseModel):
    q: str = Field(default="", max_length=200)
    mode: Literal["", "chat", "task", "debate"] = ""
    pinned: bool = False
    workspace: bool = False
    scope: Literal["", "projects", "history", "workflows", "chats"] = ""
    day: date | None = Field(default=None, ge=date(2000, 1, 1), le=date(2100, 12, 31))
    metric: Literal["messages", "created"] = "messages"
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0)


@router.post("/search")
async def search(
    payload: SearchRequest, denied: Annotated[set, Depends(project_guard)]
) -> dict:
    q = payload.q.strip()
    day = payload.day
    async with get_sessionmaker()() as session:
        result = {"conversations": [], "total": 0}
        if payload.scope in ("", "chats"):
            result = await conversation_page(
                session,
                query=q,
                limit=payload.limit,
                offset=payload.offset,
                denied=denied,
                content=True,
                mode=payload.mode,
                pinned=payload.pinned,
                day_range=(local_midnight(day), local_midnight(day + timedelta(days=1)))
                if day
                else None,
                by_message=payload.metric == "messages",
            )
        hits = []
        if payload.workspace and (q or payload.scope):
            for view, model, label in (
                ("projects", Project, Project.name),
                ("workflows", Workflow, Workflow.name),
                ("history", Task, Task.goal),
            ):
                if payload.scope and payload.scope != view:
                    continue
                stmt = select(model.id, label)
                if q:
                    stmt = stmt.where(label.icontains(q, autoescape=True))
                if denied and model is Project:
                    stmt = stmt.where(Project.id.not_in(denied))
                if denied and model is Task:
                    stmt = stmt.where(Task.id.in_(visible_tasks(denied)))
                rows = await session.execute(
                    stmt.order_by(model.updated_at.desc(), model.id).limit(
                        payload.limit if payload.scope else 8
                    )
                )
                hits.extend(
                    {"view": view, "id": key, "name": name[:200]} for key, name in rows
                )
        return {**result, "resources": hits}
