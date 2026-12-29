"""Local skill packages. All changes and standalone executions require operator rights."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from ...models.base import ModelError
from ...skills import registry, runtime
from ...skills.catalog import FEATURED, MARKET
from ...skills.packages import CATEGORIES, Package, archive, check, imported, parse
from ...tower import bus, report
from .tower import operator

router = APIRouter(prefix="/skills", tags=["skills"], dependencies=[Depends(operator)])


@router.get("")
def index():
    with bus.connection() as db:
        items = registry.installed(db)
        for key, item in items.items():
            count, stamp = db.execute(
                "SELECT count(*),max(started) FROM skill_runs WHERE name=? AND mode!='draft'",
                (key,),
            ).fetchone()
            item.update(
                uses=count,
                last=stamp,
                versions=report.rows(
                    db,
                    "SELECT version,origin,created,json_extract(bundle,'$.changelog') changelog FROM skill_versions WHERE name=? ORDER BY created DESC",
                    key,
                ),
            )
        return {
            "categories": CATEGORIES,
            "catalog": list(MARKET.values()),
            "featured": [p.name for p in FEATURED],
            "installed": list(items.values()),
            "projects": report.rows(db, "SELECT id,name FROM projects ORDER BY name"),
            "agents": report.rows(db, "SELECT key,name FROM agents WHERE enabled=1"),
            "logs": report.rows(
                db, "SELECT * FROM skill_runs ORDER BY started DESC LIMIT 60"
            ),
        }


@router.post("/import")
def load(body: dict):
    return {"bundles": imported(body)}


@router.post("/review")
def review(body: dict):
    p = parse(body)
    with bus.connection() as db:
        return registry.review(db, p)


class Install(BaseModel):
    bundle: dict
    digest: str
    grants: list[str] = Field(default_factory=list)
    confirm: Literal[True]


@router.post("/install")
def install(body: Install):
    registry.install(parse(body.bundle), body.digest, body.grants)
    return {"ok": True}


class Update(BaseModel):
    name: str
    action: Literal["enable", "disable", "uninstall", "configure"]
    settings: registry.Settings | None = None
    confirm: Literal[True]


@router.post("/manage")
def manage(body: Update):
    registry.configure(body.name, body.action, body.settings)
    return {"ok": True}


@router.get("/version")
def version(name: str, version: str):
    with bus.connection() as db:
        row = db.execute(
            "SELECT bundle FROM skill_versions WHERE name=? AND version=?",
            (name, version),
        ).fetchone()
        check(row, "找不到该版本", 404)
        return Package.model_validate_json(row[0])


@router.get("/export")
def export(name: str = "", custom: bool = False):
    with bus.connection() as db:
        items = registry.installed(db)
    bundles = [
        i["bundle"]
        for k, i in items.items()
        if (not name or k == name) and (not custom or i["origin"] != "内置目录")
    ]
    check(bundles, "没有可导出的技能", 404)
    return {"base64": archive(bundles), "filename": (name or "aura-skills") + ".zip"}


class Creation(runtime.Choice):
    prompt: str = Field(min_length=2, max_length=4000)


async def respond(job):
    try:
        return await job
    except ModelError as exc:
        raise HTTPException(409, exc.message) from None
    except TimeoutError:
        raise HTTPException(504, "模型请求超时") from None
    except (ValueError, RecursionError, OverflowError):
        raise HTTPException(422, "无法处理这份输入或输出，请检查数据格式") from None


@router.post("/generate")
async def generate(body: Creation):
    return await respond(runtime.generate(body))


@router.post("/run")
async def run(body: runtime.Run):
    return await respond(runtime.run(body))
