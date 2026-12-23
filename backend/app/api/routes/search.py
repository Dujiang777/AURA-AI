"""Local finder. Search terms stay in the request body, out of URL logs."""
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select

from ...storage.db import get_sessionmaker
from ...storage.models import Project, Task, Workflow
from .accounts import project_guard
from .conversations import conversation_page

router = APIRouter(tags=["search"])


class SearchRequest(BaseModel):
    q: str = Field(default="", max_length=200)
    mode: Literal["", "chat", "task", "debate"] = ""
    pinned: bool = False
    workspace: bool = False
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0)


@router.post("/search")
async def search(payload: SearchRequest, denied: set = Depends(project_guard)) -> dict:
    q = payload.q.strip()
    async with get_sessionmaker()() as session:
        result = await conversation_page(
            session, query=q, limit=payload.limit, offset=payload.offset, denied=denied,
            content=True, mode=payload.mode, pinned=payload.pinned,
        )
        hits = []
        if payload.workspace and q:
            for view, model, label in (
                ("projects", Project, Project.name),
                ("workflows", Workflow, Workflow.name),
                ("history", Task, Task.goal),
            ):
                stmt = select(model.id, label).where(label.icontains(q, autoescape=True))
                if denied and model is Project:
                    stmt = stmt.where(Project.id.not_in(denied))
                if denied and model is Task:
                    stmt = stmt.where(Task.project_id.is_(None) | Task.project_id.not_in(denied))
                rows = await session.execute(stmt.order_by(model.updated_at.desc(), model.id).limit(8))
                hits.extend({"view": view, "id": key, "name": name[:200]} for key, name in rows)
        return {**result, "resources": hits}
