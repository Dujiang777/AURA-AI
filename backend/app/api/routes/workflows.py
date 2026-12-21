"""工作流 API：定义 CRUD、运行发起 / 查询 / 取消。

安全边界：
- 所有接口在全局 Bearer 令牌之后；工作流只调用模型，不直接执行系统工具。
- 步骤 DAG 在写入时校验（key 唯一、依赖存在、无环），运行按拓扑序执行。
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update

from ...storage.db import get_sessionmaker
from ...storage.models import Workflow, WorkflowRun, WorkflowRunStep, new_id, now_ms
from ...workflows.service import (
    RUN_ACTIVE,
    run_dict,
    run_step_dict,
    seed_builtin_workflows,
    start_workflow_run,
    validate_steps,
    workflow_dict,
)

router = APIRouter(prefix="/workflows", tags=["workflows"])


class WorkflowCreate(BaseModel):
    model_config = {"extra": "ignore"}

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=2000)
    steps: list[dict[str, Any]]


class WorkflowPatch(BaseModel):
    model_config = {"extra": "ignore"}

    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)
    steps: list[dict[str, Any]] | None = None


class RunCreate(BaseModel):
    model_config = {"extra": "ignore"}

    goal: str = Field(min_length=1, max_length=4000)


async def _load_workflow(workflow_id: str) -> Workflow:
    async with get_sessionmaker()() as session:
        w = await session.get(Workflow, workflow_id)
    if w is None:
        raise HTTPException(status_code=404, detail="工作流不存在")
    return w


async def _run_with_steps(run_id: str) -> dict[str, Any]:
    async with get_sessionmaker()() as session:
        run = await session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="运行记录不存在")
        rows = (
            await session.execute(
                select(WorkflowRunStep)
                .where(WorkflowRunStep.run_id == run_id)
                .order_by(WorkflowRunStep.ordinal)
            )
        ).scalars().all()
        return run_dict(run, list(rows))


# --------------------------------------------------------------------------- 定义 CRUD


@router.get("")
async def list_workflows() -> dict:
    async with get_sessionmaker()() as session:
        await seed_builtin_workflows(session)
        rows = (await session.execute(select(Workflow).order_by(Workflow.created_at.asc()))).scalars().all()
        await session.commit()
    return {"workflows": [workflow_dict(w) for w in rows]}


@router.post("", status_code=201)
async def create_workflow(payload: WorkflowCreate) -> dict:
    try:
        steps = validate_steps(payload.steps)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    async with get_sessionmaker()() as session:
        w = Workflow(
            id=new_id(),
            name=payload.name.strip(),
            description=payload.description.strip(),
            steps=steps,
            builtin=False,
        )
        session.add(w)
        await session.commit()
        await session.refresh(w)
    return {"workflow": workflow_dict(w)}


# --------------------------------------------------------------------------- 运行
# 注意：/runs 静态前缀路由必须注册在 /{workflow_id} 动态路由之前，否则 GET /workflows/runs
# 会被当作 workflow_id="runs" 命中 get_workflow 并返回 404（FastAPI 按注册顺序匹配）。


@router.get("/runs")
async def list_runs(limit: int = Query(default=20, ge=1, le=100)) -> dict:
    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(select(WorkflowRun).order_by(WorkflowRun.created_at.desc()).limit(limit))
        ).scalars().all()
    return {"runs": [run_dict(r) for r in rows]}


@router.get("/runs/{run_id}")
async def get_run(run_id: str) -> dict:
    return {"run": await _run_with_steps(run_id)}


@router.post("/runs/{run_id}/cancel")
async def cancel_run(run_id: str) -> dict:
    async with get_sessionmaker()() as session:
        run = await session.get(WorkflowRun, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="运行记录不存在")
        # 原子迁移：只允许 queued / running → cancelling，避免与执行器互相覆盖
        res = await session.execute(
            update(WorkflowRun)
            .where(WorkflowRun.id == run_id, WorkflowRun.status.in_(("queued", "running")))
            .values(status="cancelling", updated_at=now_ms())
        )
        if res.rowcount == 0:
            raise HTTPException(status_code=409, detail=f"当前状态（{run.status}）不可取消")
        await session.commit()
    return {"run": await _run_with_steps(run_id)}


@router.get("/{workflow_id}")
async def get_workflow(workflow_id: str) -> dict:
    w = await _load_workflow(workflow_id)
    async with get_sessionmaker()() as session:
        runs = (
            await session.execute(
                select(WorkflowRun)
                .where(WorkflowRun.workflow_id == workflow_id)
                .order_by(WorkflowRun.created_at.desc())
                .limit(10)
            )
        ).scalars().all()
    return {"workflow": workflow_dict(w), "recent_runs": [run_dict(r) for r in runs]}


@router.patch("/{workflow_id}")
async def patch_workflow(workflow_id: str, payload: WorkflowPatch) -> dict:
    async with get_sessionmaker()() as session:
        w = await session.get(Workflow, workflow_id)
        if w is None:
            raise HTTPException(status_code=404, detail="工作流不存在")
        if payload.name is not None:
            w.name = payload.name.strip()
        if payload.description is not None:
            w.description = payload.description.strip()
        if payload.steps is not None:
            try:
                w.steps = validate_steps(payload.steps)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        w.updated_at = now_ms()
        await session.commit()
        await session.refresh(w)
    return {"workflow": workflow_dict(w)}


@router.delete("/{workflow_id}")
async def delete_workflow(workflow_id: str) -> dict:
    async with get_sessionmaker()() as session:
        w = await session.get(Workflow, workflow_id)
        if w is None:
            raise HTTPException(status_code=404, detail="工作流不存在")
        if w.builtin:
            raise HTTPException(status_code=400, detail="预置工作流不可删除，可复制后修改")
        active = (
            await session.execute(
                select(func.count())
                .select_from(WorkflowRun)
                .where(WorkflowRun.workflow_id == workflow_id, WorkflowRun.status.in_(tuple(RUN_ACTIVE)))
            )
        ).scalar_one()
        if int(active) > 0:
            raise HTTPException(status_code=409, detail="该工作流还有进行中的运行，先取消后再删除")
        runs = (await session.execute(select(WorkflowRun.id).where(WorkflowRun.workflow_id == workflow_id))).scalars().all()
        for rid in runs:
            await session.execute(WorkflowRunStep.__table__.delete().where(WorkflowRunStep.run_id == rid))
            await session.execute(WorkflowRun.__table__.delete().where(WorkflowRun.id == rid))
        await session.delete(w)
        await session.commit()
    return {"deleted": True, "id": workflow_id}


@router.post("/{workflow_id}/runs", status_code=201)
async def start_run(workflow_id: str, payload: RunCreate) -> dict:
    w = await _load_workflow(workflow_id)
    if not (w.steps or []):
        raise HTTPException(status_code=400, detail="工作流没有步骤")
    async with get_sessionmaker()() as session:
        run = WorkflowRun(
            id=new_id(),
            workflow_id=workflow_id,
            goal=payload.goal.strip(),
            status="queued",
        )
        session.add(run)
        await session.commit()
        await session.refresh(run)
        run_id = run.id
    start_workflow_run(run_id)
    return {"run": await _run_with_steps(run_id)}
