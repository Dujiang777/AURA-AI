"""Store only explicit saves and favorites. Substitutions and drafts stay in the editor."""

import re
from typing import Literal

from fastapi import APIRouter, Request

from .accounts import check, database, field, one, rows, session, uid

router = APIRouter(prefix="/prompts", tags=["prompts"])


def owner_id(db, request):
    account, _ = session(db, request)
    check(
        account or not request.headers.get("x-aura-session"),
        "登录已过期，请重新登录后打开提示词库",
        401,
    )
    return account["id"] if account else None


def library(db, owner):
    items = rows(
        db,
        """SELECT id,title,body,favorite,builtin,version FROM prompt_templates
           WHERE owner IS ? ORDER BY rowid DESC""",
        owner,
    )
    return {
        "scope": owner or "shared",
        "custom": [row for row in items if not row["builtin"]],
        "stars": [row["builtin"] for row in items if row["builtin"]],
    }


@router.get("")
def index(request: Request):
    with database() as db:
        return library(db, owner_id(db, request))


@router.post("/{action}")
def mutate(action: Literal["save", "star", "delete"], request: Request, payload: dict):
    with database() as db:
        # Serialize checks with account revocation and other windows editing the same library.
        db.execute("BEGIN IMMEDIATE")
        owner = owner_id(db, request)
        check(
            payload.get("scope") == (owner or "shared"),
            "登录状态已变化，请重新打开提示词库",
            409,
        )
        ident = field(payload, "id", 50, False)
        if action == "star" and re.fullmatch(r"base-[a-z-]{1,32}", ident):
            set_builtin_star(db, owner, ident, payload.get("favorite"))
            return library(db, owner)
        if ident:
            row = one(
                db,
                """SELECT version FROM prompt_templates
                   WHERE owner IS ? AND id=? AND builtin IS NULL""",
                owner,
                ident,
            )
            check(row, "模板不存在或已被删除", 404)
            check(
                row["version"] == payload.get("version"),
                "模板已更新，请复制需要保留的内容，再重新打开提示词库",
                409,
            )
        else:
            check(action == "save", "请选择模板", 400)

        if action == "delete":
            db.execute("DELETE FROM prompt_templates WHERE id=?", (ident,))
        elif action == "star":
            value = payload.get("favorite")
            check(isinstance(value, bool), "收藏状态无效", 400)
            db.execute(
                "UPDATE prompt_templates SET favorite=?,version=? WHERE id=?",
                (value, uid(), ident),
            )
        else:
            title = field(payload, "title", 60)
            body = field(payload, "body", 8000)
            if ident:
                db.execute(
                    "UPDATE prompt_templates SET title=?,body=?,version=? WHERE id=?",
                    (title, body, uid(), ident),
                )
            else:
                count = one(
                    db,
                    "SELECT count(*) FROM prompt_templates WHERE owner IS ? AND builtin IS NULL",
                    owner,
                )[0]
                check(count < 150, "最多保存 150 个自建模板", 409)
                ident = uid()
                db.execute(
                    """INSERT INTO prompt_templates(id,owner,title,body,favorite,version)
                       VALUES (?,?,?,?,0,?)""",
                    (ident, owner, title, body, uid()),
                )
        return {**library(db, owner), "id": ident}


def set_builtin_star(db, owner, key, value):
    check(isinstance(value, bool), "收藏状态无效", 400)
    db.execute(
        "DELETE FROM prompt_templates WHERE owner IS ? AND builtin=?", (owner, key)
    )
    if value:
        size = one(
            db,
            "SELECT count(*) FROM prompt_templates WHERE owner IS ? AND builtin IS NOT NULL",
            owner,
        )[0]
        check(size < 100, "内置收藏已满", 409)
        db.execute(
            """INSERT INTO prompt_templates(id,owner,title,body,favorite,builtin,version)
               VALUES (?,?,'','',1,?,?)""",
            (uid(), owner, key, uid()),
        )
