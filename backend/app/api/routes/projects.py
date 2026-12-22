"""项目与知识库 API：项目 CRUD、文档导入（TXT / MD / PDF / DOCX）/ 切片 / BM25 检索。

安全边界：文档内容按不可信数据处理，只作为检索文本与引用片段；不执行、不拼进系统提示词。
"""

from __future__ import annotations

import base64
import binascii
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from .accounts import project_guard
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select

from ...projects.extract import ExtractError, extract_text
from ...projects.service import (
    chunk_dict,
    delete_document,
    document_dict,
    import_document,
    search_chunks,
)
from ...storage.db import get_sessionmaker
from ...storage.models import Document, DocumentChunk, Project, new_id

router = APIRouter(prefix="/projects", tags=["projects"], dependencies=[Depends(project_guard)])


# --------------------------------------------------------------------------- 请求体


class ProjectCreate(BaseModel):
    model_config = {"extra": "ignore"}

    name: str = Field(min_length=1, max_length=120)
    goal: str = Field(default="", max_length=2000)
    description: str = Field(default="", max_length=4000)


class ProjectPatch(BaseModel):
    model_config = {"extra": "ignore"}

    name: str | None = Field(default=None, min_length=1, max_length=120)
    goal: str | None = Field(default=None, max_length=2000)
    description: str | None = Field(default=None, max_length=4000)
    status: Literal["active", "archived"] | None = None


class DocumentImport(BaseModel):
    model_config = {"extra": "ignore"}

    title: str = Field(default="", max_length=200)
    content: str = Field(default="", max_length=400_000)
    mime: str = Field(default="text/plain", max_length=100)
    # 二进制导入：filename + content_b64（PDF / DOCX 由后端提取文本）
    filename: str = Field(default="", max_length=260)
    content_b64: str = Field(default="", max_length=12_000_000)


# --------------------------------------------------------------------------- 序列化


def project_dict(p: Project, counts: dict[str, int] | None = None) -> dict[str, Any]:
    return {
        "id": p.id,
        "name": p.name,
        "goal": p.goal,
        "description": p.description,
        "workspace_dir": p.workspace_dir,
        "status": p.status,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
        "counts": counts or {},
    }


async def _counts(project_id: str) -> dict[str, int]:
    async with get_sessionmaker()() as session:
        docs = (
            await session.execute(
                select(func.count()).select_from(Document).where(Document.project_id == project_id)
            )
        ).scalar_one()
        chunks = (
            await session.execute(
                select(func.count())
                .select_from(DocumentChunk)
                .join(Document, Document.id == DocumentChunk.document_id)
                .where(Document.project_id == project_id)
            )
        ).scalar_one()
    return {"documents": int(docs), "chunks": int(chunks)}


async def _load_project(project_id: str) -> Project:
    async with get_sessionmaker()() as session:
        res = await session.execute(select(Project).where(Project.id == project_id))
        p = res.scalar_one_or_none()
    if p is None:
        raise HTTPException(status_code=404, detail="项目不存在")
    return p


# --------------------------------------------------------------------------- 项目 CRUD


@router.get("")
async def list_projects(status: str | None = Query(default=None), denied: set = Depends(project_guard)) -> dict:
    async with get_sessionmaker()() as session:
        stmt = select(Project).order_by(Project.created_at.desc())
        if denied:
            stmt = stmt.where(Project.id.not_in(denied))
        if status:
            stmt = stmt.where(Project.status == status)
        rows = list((await session.execute(stmt)).scalars().all())
    out = []
    for p in rows:
        out.append(project_dict(p, await _counts(p.id)))
    return {"projects": out}


@router.post("", status_code=201)
async def create_project(payload: ProjectCreate) -> dict:
    async with get_sessionmaker()() as session:
        p = Project(
            id=new_id(),
            name=payload.name.strip(),
            goal=payload.goal.strip(),
            description=payload.description.strip(),
        )
        session.add(p)
        await session.commit()
        await session.refresh(p)
    return {"project": project_dict(p, await _counts(p.id))}


@router.get("/{project_id}")
async def get_project(project_id: str) -> dict:
    p = await _load_project(project_id)
    return {"project": project_dict(p, await _counts(p.id))}


@router.patch("/{project_id}")
async def patch_project(project_id: str, payload: ProjectPatch) -> dict:
    async with get_sessionmaker()() as session:
        res = await session.execute(select(Project).where(Project.id == project_id))
        p = res.scalar_one_or_none()
        if p is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        if payload.name is not None:
            p.name = payload.name.strip()
        if payload.goal is not None:
            p.goal = payload.goal.strip()
        if payload.description is not None:
            p.description = payload.description.strip()
        if payload.status is not None:
            p.status = payload.status
        await session.commit()
        await session.refresh(p)
    return {"project": project_dict(p, await _counts(p.id))}


@router.delete("/{project_id}")
async def delete_project(project_id: str) -> dict:
    async with get_sessionmaker()() as session:
        res = await session.execute(select(Project).where(Project.id == project_id))
        p = res.scalar_one_or_none()
        if p is None:
            raise HTTPException(status_code=404, detail="项目不存在")
        # 文档与切片随项目级联删除（FK ondelete=CASCADE），显式清理切片避免 SQLite 外键未开时残留
        docs = (await session.execute(select(Document.id).where(Document.project_id == project_id))).scalars().all()
        for did in docs:
            await session.execute(
                DocumentChunk.__table__.delete().where(DocumentChunk.document_id == did)
            )
            await session.execute(Document.__table__.delete().where(Document.id == did))
        await session.delete(p)
        await session.commit()
    return {"deleted": True, "id": project_id}


# --------------------------------------------------------------------------- 文档


@router.get("/{project_id}/documents")
async def list_documents(project_id: str) -> dict:
    await _load_project(project_id)
    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(
                select(Document).where(Document.project_id == project_id).order_by(Document.created_at.desc())
            )
        ).scalars().all()
        out = []
        for d in rows:
            n = (
                await session.execute(
                    select(func.count()).select_from(DocumentChunk).where(DocumentChunk.document_id == d.id)
                )
            ).scalar_one()
            out.append(document_dict(d, int(n)))
    return {"documents": out}


@router.post("/{project_id}/documents", status_code=201)
async def create_document(project_id: str, payload: DocumentImport) -> dict:
    await _load_project(project_id)

    title = payload.title.strip()
    content = payload.content
    mime = payload.mime or "text/plain"
    if payload.content_b64.strip():
        try:
            raw = base64.b64decode(payload.content_b64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(status_code=400, detail="文件内容不是合法的 Base64") from exc
        try:
            extracted = extract_text(payload.filename, raw)
        except ExtractError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        title = title or extracted["title"]
        content = extracted["content"]
        mime = extracted["mime"]
    if not title:
        raise HTTPException(status_code=400, detail="文档标题不能为空")
    if not content.strip():
        raise HTTPException(status_code=400, detail="文档内容为空")

    async with get_sessionmaker()() as session:
        try:
            doc = await import_document(
                session,
                title=title,
                content=content,
                project_id=project_id,
                mime=mime,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        await session.commit()
        n = (
            await session.execute(
                select(func.count()).select_from(DocumentChunk).where(DocumentChunk.document_id == doc.id)
            )
        ).scalar_one()
    return {"document": document_dict(doc, int(n))}


@router.get("/{project_id}/documents/{document_id}")
async def get_document(project_id: str, document_id: str) -> dict:
    await _load_project(project_id)
    async with get_sessionmaker()() as session:
        res = await session.execute(select(Document).where(Document.id == document_id))
        doc = res.scalar_one_or_none()
        if doc is None or doc.project_id != project_id:
            raise HTTPException(status_code=404, detail="文档不存在")
        chunks = (
            await session.execute(
                select(DocumentChunk)
                .where(DocumentChunk.document_id == document_id)
                .order_by(DocumentChunk.ordinal)
            )
        ).scalars().all()
    return {"document": document_dict(doc, len(chunks)), "chunks": [chunk_dict(c) for c in chunks]}


@router.delete("/{project_id}/documents/{document_id}")
async def remove_document(project_id: str, document_id: str) -> dict:
    await _load_project(project_id)
    async with get_sessionmaker()() as session:
        res = await session.execute(select(Document).where(Document.id == document_id))
        doc = res.scalar_one_or_none()
        if doc is None or doc.project_id != project_id:
            raise HTTPException(status_code=404, detail="文档不存在")
        ok = await delete_document(session, document_id)
        await session.commit()
    return {"deleted": bool(ok), "id": document_id}


# --------------------------------------------------------------------------- 检索


@router.get("/{project_id}/search")
async def search_project(project_id: str, q: str = Query(min_length=1, max_length=200), limit: int = Query(default=8, ge=1, le=50)) -> dict:
    await _load_project(project_id)
    async with get_sessionmaker()() as session:
        hits = await search_chunks(session, query=q, project_id=project_id, limit=limit)
    return {"query": q, "hits": hits}
