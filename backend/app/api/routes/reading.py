"""Local reading library. Only public, persisted outputs can be saved or branched."""

from typing import Literal

from fastapi import APIRouter, Query, Request

from ...storage.models import now_ms
from .accounts import check, database, field, one, permissions, rows, session, uid

router = APIRouter(prefix="/reading", tags=["reading"])


def identity(db, request):
    user, _ = session(db, request)
    check(user or not request.headers.get("x-aura-session"), "请重新登录", 401)
    return user["id"] if user else None, "projects" in permissions(db, user)


# Every lookup joins the current source and checks its current project membership.
ACCESS = """(? OR NOT EXISTS (
    SELECT 1 FROM project_access pa WHERE pa.project=c.project_id
    AND NOT EXISTS (SELECT 1 FROM account_members am WHERE am.gid=pa.gid AND am.uid=?)
))"""
ENTRY = (
    " FROM saved_excerpts e JOIN conversations c ON c.id=e.conversation_id WHERE e.owner IS ? AND "
    + ACCESS
)
FIELDS = """SELECT e.id,e.source,e.conversation_id,e.kind,e.created,e.note,e.version,c.title"""


@router.get("")
def index(
    request: Request,
    q: str = Query("", max_length=160),
    kind: Literal["all", "chat", "task", "debate"] = "all",
    offset: int = Query(0, ge=0),
):
    with database() as db:
        db.execute("BEGIN")
        owner, admin = identity(db, request)
        db.create_function("fold", 1, lambda s: s.casefold())
        clause = ENTRY
        args = [owner, admin, owner]
        if q.strip():
            needle = q.strip().casefold()
            clause += " AND (instr(fold(c.title),?) OR instr(fold(e.note),?) OR instr(fold(e.body),?))"
            args.extend([needle] * 3)
        totals = {
            row["kind"]: row["n"]
            for row in rows(
                db, "SELECT e.kind,count(*) n" + clause + " GROUP BY e.kind", *args
            )
        }
        if kind != "all":
            clause += " AND e.kind=?"
            args.append(kind)
        items = rows(
            db,
            FIELDS
            + ",substr(e.body,1,180) preview"
            + clause
            + " ORDER BY e.created DESC,e.rowid DESC LIMIT 30 OFFSET ?",
            *args,
            offset,
        )
        return {"items": items, "counts": totals, "personal": bool(owner)}


@router.get("/sources/{conversation_id}")
def sources(conversation_id: str, request: Request):
    with database() as db:
        owner, admin = identity(db, request)
        saved = rows(
            db,
            "SELECT e.source" + ENTRY + " AND c.id=?",
            owner,
            admin,
            owner,
            conversation_id,
        )
        return {"saved": [item["source"] for item in saved]}


def lookup(db, request, ident):
    owner, admin = identity(db, request)
    entry = one(
        db, FIELDS + ",e.body" + ENTRY + " AND e.id=?", owner, admin, owner, ident
    )
    check(entry, "摘录已移除或无权访问", 404)
    return dict(entry)


@router.get("/{ident}")
def detail(ident: str, request: Request):
    with database() as db:
        db.execute("BEGIN")
        return lookup(db, request, ident)


@router.post("/save")
def save(request: Request, payload: dict):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        owner, admin = identity(db, request)
        key = field(payload, "source", 32)
        if payload.get("debate") is True:
            sql = """SELECT c.id, 'debate' kind, d.summary body FROM debate_sessions s
                     JOIN debate_conclusions d ON d.session_id=s.id
                     JOIN conversations c ON c.id=s.conversation_id WHERE s.id=?"""
        else:
            sql = """SELECT c.id,c.mode kind,m.content body FROM messages m
                     JOIN conversations c ON m.conversation_id=c.id WHERE m.id=?
                     AND m.role IN ('assistant','agent') AND c.mode IN ('chat','task')"""
        source = one(db, sql + " AND " + ACCESS, key, admin, owner)
        check(source and source["body"].strip(), "原文不可用或无权访问", 404)
        prior = one(
            db,
            "SELECT id FROM saved_excerpts WHERE owner IS ? AND conversation_id=? AND source=?",
            owner,
            source["id"],
            key,
        )
        if prior:
            return {"id": prior["id"], "personal": bool(owner)}
        ident = uid()
        db.execute(
            """INSERT INTO saved_excerpts(id,owner,conversation_id,source,kind,body,note,version,created)
                    VALUES (?,?,?,?,?,?,'',?,?)""",
            (
                ident,
                owner,
                source["id"],
                key,
                source["kind"],
                source["body"],
                uid(),
                now_ms(),
            ),
        )
        return {"id": ident, "personal": bool(owner)}


@router.post("/{ident}/{action}")
def update(
    request: Request, ident: str, action: Literal["note", "remove"], payload: dict
):
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        current = lookup(db, request, ident)
        check(
            current["version"] == payload.get("version"),
            "摘录已更新，请刷新后重试",
            409,
        )
        if action == "remove":
            db.execute("DELETE FROM saved_excerpts WHERE id=?", (ident,))
            return {"ok": True}
        check("note" in payload, "请填写备注", 400)
        note = field(payload, "note", 1000, False)
        version = uid()
        db.execute(
            "UPDATE saved_excerpts SET note=?, version=? WHERE id=?",
            (note, version, ident),
        )
        return {"note": note, "version": version}


@router.post("/branch")
def branch(request: Request, payload: dict):
    ident = field(payload, "conversation", 32)
    anchor = field(payload, "message", 32)
    title = field(payload, "title", 200)
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        owner, admin = identity(db, request)
        origin = one(
            db,
            "SELECT c.* FROM conversations c WHERE c.id=? AND " + ACCESS,
            ident,
            admin,
            owner,
        )
        check(origin, "对话不存在或无权访问", 404)
        check(
            origin["mode"] == "chat"
            and not one(db, "SELECT 1 FROM tasks WHERE conversation_id=?", ident),
            "只能从普通对话创建分支",
            409,
        )
        messages = rows(
            db,
            """SELECT id,role,parent_id,content,content_type FROM messages
                         WHERE conversation_id=? AND role IN ('user','assistant')
                         ORDER BY created_at,id""",
            ident,
        )
        point = next(
            (
                i
                for i, m in enumerate(messages)
                if m["id"] == anchor and m["role"] == "assistant"
            ),
            None,
        )
        check(point is not None, "原回复已变化，请刷新后重试", 409)
        target, stamp = uid(), now_ms()
        db.execute(
            """INSERT INTO conversations(id,title,mode,project_id,model_provider_id,model_name,pinned,created_at,updated_at)
                    VALUES (?,?,'chat',?,?,?,0,?,?)""",
            (
                target,
                title,
                origin["project_id"],
                origin["model_provider_id"],
                origin["model_name"],
                stamp,
                stamp,
            ),
        )
        mapping = {}
        # Copies are context, not new model calls. Never duplicate token totals, tool grants or workspace overrides.
        for i, msg in enumerate(messages[: point + 1]):
            created = stamp - point + i
            mapping[msg["id"]] = uid()
            db.execute(
                """INSERT INTO messages(id,conversation_id,parent_id,role,content,content_type,
                         token_in,token_out,created_at,updated_at) VALUES(?,?,?,?,?,?,0,0,?,?)""",
                (
                    mapping[msg["id"]],
                    target,
                    mapping.get(msg["parent_id"]),
                    msg["role"],
                    msg["content"],
                    msg["content_type"],
                    created,
                    created,
                ),
            )
        db.execute(
            "INSERT INTO chat_branches(id,origin,anchor) VALUES(?,?,?)",
            (target, ident, anchor),
        )
        return {"id": target, "title": title, "count": point + 1}
