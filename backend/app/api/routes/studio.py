"""Per-account arena, routing and employee operations, with explicit destination binding."""

import json
import secrets
from typing import Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

from ...agents import studio
from ...models.routing import catalog, intent, rankings, recommend
from ...skills.registry import installed
from ...storage.models import new_id, now_ms
from ...tools.sanitize import scrub_secrets
from ...tower import bus
from ...tower.meter import boundaries
from .accounts import check, database, one
from .prompts import owner_id

router = APIRouter(prefix="/studio", tags=["studio"])


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Target(Body):
    provider: str = Field(min_length=1, max_length=32)
    model: str = Field(min_length=1, max_length=120)
    endpoint: str = Field(pattern="^[a-f0-9]{64}$")


class Route(Body):
    policy: Literal["quality", "speed", "cost", "private"]
    prompt: str = Field(min_length=1, max_length=32000)
    currency: Literal["CNY", "USD"] = "CNY"
    providers: list[str] = Field(default_factory=list, max_length=200)


class Profile(Body):
    name: str = Field(min_length=1, max_length=40)
    role: str = Field(min_length=1, max_length=80)
    instructions: str = Field(min_length=5, max_length=4000)
    memory: str = Field(default="", max_length=2400)
    target: Target
    enabled: bool = True
    skills: list[str] = Field(default_factory=list, max_length=4)
    daily: int = Field(default=10, ge=1, le=200)
    max_tokens: int = Field(default=2048, ge=256, le=8192)


class Staff(Body):
    profile: Profile
    id: str = ""
    scope: str


class Relay(Body):
    kind: Literal["arena", "employee", "debate"]
    id: str = Field(min_length=1, max_length=32)
    seat: int = Field(default=0, ge=0, le=3)
    excerpt: str = Field(min_length=1, max_length=10000)
    receipt: str = Field(pattern="^[a-f0-9]{32}$")


class Run(Body):
    relay: Relay | None = None
    extra: list[str] = Field(default_factory=list, max_length=4)
    scope: str
    targets: list[Target] = Field(default_factory=list, max_length=4)
    staff: str = ""
    prompt: str = Field(min_length=1, max_length=12000)
    blind: bool = True
    updated: int = 0


class Score(Body):
    scores: list[int] = Field(max_length=4)


def owned(db, request, scope):
    owner = owner_id(db, request)
    check((owner or "shared") == scope, "账户已切换，请刷新页面", 409)
    return owner


def verify(db, targets):
    current = {(i["provider"], i["model"], i["endpoint"]) for i in catalog(db)}
    for t in targets:
        check(
            (t.provider, t.model, t.endpoint) in current,
            "模型不可用、预算受限或服务地址已更改，请刷新后重新选择",
            409,
        )


def job_for(db, request, key):
    row = one(
        db,
        "SELECT * FROM studio_jobs WHERE id=? AND owner IS ?",
        key,
        owner_id(db, request),
    )
    check(row, "找不到此记录", 404)
    return row


@router.post("/route")
def route(body: Route, request: Request):
    with database() as db:
        return recommend(db, owner_id(db, request), body)


@router.get("")
def dashboard(request: Request):
    with database() as db:
        owner = owner_id(db, request)
        board = rankings(db, owner)
        return {
            "scope": owner or "shared",
            "models": list(catalog(db)),
            "ranking": board.pop("all", []),
            "categories": board,
            "skills": [
                {"name": name, "title": item["bundle"].title}
                for name, item in installed(db).items()
                if item["enabled"]
                and not item["bundle"].tools
                and not item["settings"]["projects"]
                and not item["settings"]["agents"]
            ],
            "employees": [
                {
                    "id": r["id"],
                    "updated": r["updated"],
                    "profile": json.loads(r["profile"]),
                    "used": r["used"],
                }
                for r in db.execute(
                    """SELECT s.*, (SELECT count(*) FROM studio_jobs WHERE staff=s.id AND created>=?) used
                      FROM studio_staff s WHERE s.owner IS ? ORDER BY s.updated DESC""",
                    (boundaries()[0], owner),
                )
            ],
        }


@router.post("/staff")
def save(body: Staff, request: Request):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        owner = owned(db, request, body.scope)
        key = body.id or new_id()
        p = body.profile
        check(
            all(
                scrub_secrets(s) == s
                for s in [p.name, p.role, p.memory, p.instructions]
            ),
            "请移除员工资料中的凭据",
            400,
        )
        if p.enabled:
            verify(db, [p.target])
            check(len(set(p.skills)) == len(p.skills), "不可重复配置技能", 400)
            studio.skills_for(db, p.model_dump(), key)
        if body.id:
            check(
                one(
                    db,
                    "SELECT 1 FROM studio_staff WHERE id=? AND owner IS ?",
                    key,
                    owner,
                ),
                "找不到员工",
                404,
            )
            check(
                not one(
                    db,
                    "SELECT 1 FROM studio_jobs WHERE staff=? AND status IN ('queued','running')",
                    key,
                ),
                "请先完成或取消排队中的工作",
                409,
            )
            db.execute(
                "UPDATE studio_staff SET profile=?,updated=? WHERE id=?",
                (p.model_dump_json(), now_ms(), key),
            )
        else:
            check(
                one(db, "SELECT count(*) FROM studio_staff WHERE owner IS ?", owner)[0]
                < 100,
                "最多保留 100 名员工",
                409,
            )
            db.execute(
                "INSERT INTO studio_staff VALUES(?,?,?,?)",
                (key, owner, p.model_dump_json(), now_ms()),
            )
        bus.record(
            db,
            "employee.updated" if body.id else "employee.created",
            "completed",
            agent=key,
        )
    return {"id": key}


@router.delete("/staff/{key}")
def remove(key: str, request: Request):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        check(
            one(
                db,
                "SELECT 1 FROM studio_staff WHERE id=? AND owner IS ?",
                key,
                owner_id(db, request),
            ),
            "找不到员工",
            404,
        )
        check(
            not one(
                db,
                "SELECT 1 FROM studio_jobs WHERE staff=? AND status IN ('queued','running')",
                key,
            ),
            "请先取消未完成的工作",
            409,
        )
        db.execute("DELETE FROM studio_staff WHERE id=?", (key,))
        bus.record(db, "employee.deleted", "completed", agent=key)
    return {"ok": True}


def check_source(db, request, relay):
    if relay.kind == "debate":
        row = one(
            db, "SELECT status, conclusion FROM debate_sessions WHERE id=?", relay.id
        )
        check(
            row
            and row["status"] == "completed"
            and json.loads(row["conclusion"] or "null")
            and relay.seat == 0,
            "请先完成讨论并生成结论",
            409,
        )
        return
    parent = job_for(db, request, relay.id)
    check(
        parent["kind"] == relay.kind
        and parent["status"] in {"completed", "partial"}
        and (not parent["blind"] or parent["scores"] is not None)
        and one(
            db,
            "SELECT 1 FROM studio_outputs WHERE job=? AND seat=? AND status='completed'",
            relay.id,
            relay.seat,
        ),
        "请选择已完成并揭晓的回答",
        409,
    )


@router.post("/jobs", status_code=201)
async def create(body: Run, request: Request):
    prompts = [body.prompt, *body.extra]
    check(not body.staff or not body.extra, "批量题目仅限竞技场", 400)
    check(
        all(1 <= len(q.strip()) <= 12000 and q == scrub_secrets(q) for q in prompts),
        "每道题限 1–12000 字，请勿包含密钥",
        400,
    )
    keys = [new_id() for _ in prompts]
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        owner = owned(db, request, body.scope)
        relay = body.relay
        if relay:
            check(
                body.staff
                and not body.targets
                and len(relay.excerpt) + len(body.prompt) <= 12000
                and relay.excerpt == scrub_secrets(relay.excerpt),
                "请指定员工，移除资料中的凭据并将总长度控制在 12000 字内",
                400,
            )
            existing = one(
                db,
                """SELECT j.id FROM studio_relays r JOIN studio_jobs j ON j.id=r.job
              WHERE receipt=? AND j.owner IS ? AND j.staff=?""",
                relay.receipt,
                owner,
                body.staff,
            )
            if existing:
                return {"id": existing[0], "ids": [existing[0]]}
            check(
                not one(
                    db, "SELECT 1 FROM studio_relays WHERE receipt=?", relay.receipt
                ),
                "请重新打开派单窗口",
                409,
            )
            check_source(db, request, relay)
        check(
            one(
                db,
                "SELECT count(*) FROM studio_jobs WHERE status IN ('running','queued')",
            )[0]
            + len(prompts)
            <= 16,
            "队列已满",
            409,
        )
        previous = []
        if body.staff:
            row = one(
                db,
                "SELECT * FROM studio_staff WHERE owner IS ? AND id=?",
                owner,
                body.staff,
            )
            check(row, "找不到员工", 404)
            profile = Profile.model_validate_json(row["profile"])
            check(
                row["updated"] == body.updated and profile.enabled and not body.targets,
                "员工配置已变化或已停用",
                409,
            )
            studio.skills_for(db, profile.model_dump(), body.staff)
            used = one(
                db,
                "SELECT count(*) FROM studio_jobs WHERE staff=? AND created>=?",
                body.staff,
                boundaries()[0],
            )[0]
            check(used < profile.daily, "已达到今日派单上限", 409)
            previous = [
                r[0]
                for r in db.execute(
                    "SELECT id FROM studio_jobs WHERE staff=? AND status IN ('running','queued')",
                    (body.staff,),
                )
            ]
            targets = [profile.target]
            kind = "employee"
        else:
            check(
                2
                <= len(body.targets)
                == len({(t.provider, t.model) for t in body.targets}),
                "请选择 2 至 4 个不同模型",
                400,
            )
            targets = list(body.targets)
            kind = "arena"
        verify(db, targets)
        for key, prompt in zip(keys, prompts, strict=True):
            if body.blind:
                secrets.SystemRandom().shuffle(targets)
            db.execute(
                "INSERT INTO studio_jobs VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    key,
                    owner,
                    kind,
                    body.staff or None,
                    prompt,
                    "queued",
                    int(kind == "arena" and body.blind),
                    None,
                    now_ms(),
                ),
            )
            if relay:
                debate = relay.kind == "debate"
                db.execute(
                    """INSERT INTO studio_relays(job,kind,parent,debate,seat,excerpt,receipt)
                       VALUES(?,?,?,?,?,?,?)""",
                    (
                        key,
                        relay.kind,
                        None if debate else relay.id,
                        relay.id if debate else None,
                        relay.seat,
                        relay.excerpt,
                        relay.receipt,
                    ),
                )
                bus.record(db, "employee.relay", "queued", task=key, agent=body.staff)
            for i, t in enumerate(targets):
                db.execute(
                    "INSERT INTO studio_outputs VALUES(?,?,?,?,?,?,?,?,?)",
                    (
                        new_id(),
                        key,
                        i,
                        t.provider,
                        t.model,
                        t.endpoint,
                        "queued",
                        "",
                        "",
                    ),
                )
            bus.record(
                db, kind + ".queued", "queued", task=key, agent=body.staff or None
            )
    for key in keys:
        studio.schedule(key, previous)
        previous.append(key)
    return {"id": keys[0], "ids": keys}


@router.get("/jobs")
def history(
    request: Request,
    kind: Literal["arena", "employee"],
    staff: str = "",
    page: int = 0,
    q: str = "",
    state: Literal["", "active", "completed", "failed", "cancelled", "partial"] = "",
):
    with database() as db:
        owner = owner_id(db, request)
        check(0 <= page <= 100000, "页码超出范围", 400)
        check(len(q) <= 120, "关键词过长", 400)
        records = db.execute(
            """SELECT id,staff,substr(prompt,1,64) title,created,status,blind,scores IS NOT NULL rated
               FROM studio_jobs WHERE owner IS ? AND kind=? AND (?='' OR staff=?)
               AND (?='' OR status=? OR (?='active' AND status IN ('queued','running')))
               AND (?='' OR instr(lower(prompt),lower(?))>0 OR EXISTS
                    (SELECT 1 FROM studio_outputs o WHERE o.job=studio_jobs.id AND instr(lower(o.answer),lower(?))>0))
               ORDER BY created DESC,rowid DESC LIMIT 21 OFFSET ?""",
            (owner, kind, staff, staff, state, state, state, q, q, q, page * 20),
        ).fetchall()
        return {"items": [dict(r) for r in records[:20]], "more": len(records) > 20}


@router.get("/jobs/{key}")
def detail(key: str, request: Request):
    with database() as db:
        row = job_for(db, request, key)
        hidden = bool(
            row["blind"]
            and row["scores"] is None
            and row["status"] not in {"failed", "cancelled"}
        )
        items = []
        for out in db.execute(
            "SELECT * FROM studio_outputs WHERE job=? ORDER BY seat", (key,)
        ):
            item = {
                "answer": out["answer"],
                "status": out["status"],
                "error": out["error"],
            }
            if not hidden:
                stats = one(
                    db,
                    """SELECT first_delta-started ttft,ended-started duration,prompt,completion,usage_source,cost,
                          currency,cost_source FROM model_calls WHERE task_id=? AND provider_id=? AND model_id=? ORDER BY started DESC LIMIT 1""",
                    key,
                    out["provider"],
                    out["model"],
                )
                item.update(
                    model=out["model"],
                    provider=out["provider"],
                    metrics=dict(stats) if stats else None,
                )
            elif item["error"]:
                item["error"] = "此回答失败，揭晓后可查看原因"
            items.append(item)
        source = one(
            db,
            """SELECT r.kind,r.seat,r.excerpt,coalesce(p.id,r.debate) id,p.staff
                FROM studio_relays r LEFT JOIN studio_jobs p ON p.id=r.parent AND p.owner IS ?
                WHERE r.job=?""",
            row["owner"],
            key,
        )
        children = db.execute(
            """SELECT j.id,j.kind,j.staff,j.status,substr(j.prompt,1,64) title,r.seat
                FROM studio_relays r JOIN studio_jobs j ON j.id=r.job
                WHERE r.parent=? AND j.owner IS ? ORDER BY j.created DESC""",
            (key, row["owner"]),
        )
        return {
            **dict(row),
            "category": intent(row["prompt"]),
            "source": dict(source) if source else None,
            "children": [dict(r) for r in children],
            "scores": json.loads(row["scores"]) if row["scores"] else None,
            "hidden": hidden,
            "items": items,
        }


@router.post("/jobs/{key}/score")
def score(key: str, body: Score, request: Request):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = job_for(db, request, key)
        check(
            row["kind"] == "arena"
            and row["status"] in {"completed", "partial"}
            and row["scores"] is None,
            "该场次不能重复评分或尚未完成",
            409,
        )
        outputs = list(
            db.execute(
                "SELECT status FROM studio_outputs WHERE job=? ORDER BY seat", (key,)
            )
        )
        check(
            not body.scores
            or (
                len(body.scores) == len(outputs)
                and all(
                    1 <= s <= 5 if o[0] == "completed" else s == 0
                    for s, o in zip(body.scores, outputs)
                )
            ),
            "请对每个有效回答评分",
            400,
        )
        db.execute(
            "UPDATE studio_jobs SET scores=? WHERE id=?", (json.dumps(body.scores), key)
        )
        bus.record(
            db,
            "arena.rated" if body.scores else "arena.revealed",
            "completed",
            task=key,
        )
    return {"ok": True}


@router.post("/jobs/{key}/cancel")
async def cancel(key: str, request: Request):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = job_for(db, request, key)
        check(row["status"] in studio.ACTIVE, "记录已结束", 409)
        studio.terminal(db, key, "cancelled")
    task = studio.running.get(key)
    if task:
        task.cancel()
    return {"ok": True}


@router.delete("/jobs/{key}")
def erase(key: str, request: Request):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        row = job_for(db, request, key)
        check(row["status"] not in studio.ACTIVE, "请先取消", 409)
        check(
            not row["staff"] or row["created"] < boundaries()[0],
            "今日员工派单计入限额，次日可删除",
            409,
        )
        db.execute("DELETE FROM studio_jobs WHERE id=?", (key,))
    return {"ok": True}
