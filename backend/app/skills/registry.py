"""Versioned installation, runtime grants and summary-only audit."""

import difflib
import hashlib
import json
import re
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ..storage.models import new_id, now_ms
from ..tower import bus
from .catalog import MARKET
from .packages import Package, check, dump, files_for, markdown, newer


class Settings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    modes: list[Literal["chat", "task", "debate", "workflow"]] = Field(
        default_factory=list, max_length=4
    )
    agents: list[str] = Field(default_factory=list, max_length=64)
    projects: list[str] = Field(default_factory=list, max_length=64)
    grants: list[str] = Field(default_factory=list, max_length=12)
    note: str = Field("", max_length=500)


def installed(db):
    return {
        r["name"]: {
            **dict(r),
            "settings": json.loads(r["settings"]),
            "bundle": Package.model_validate_json(r["bundle"]),
        }
        for r in db.execute(
            """SELECT i.*,v.origin,v.bundle FROM skill_installs i JOIN skill_versions v USING(name,version)"""
        )
    }


def verify(p, entries, trail=(), seen=None):
    seen = set() if seen is None else seen
    if p.name in seen:
        return
    check(p.name not in trail, "技能依赖出现循环", 409)
    check(len(trail) < 24, "依赖层级过深")
    for spec in p.dependencies:
        name, _, minimum = spec.partition(">=")
        entry = entries.get(name)
        check(
            entry
            and entry["enabled"]
            and (not minimum or not newer(minimum, entry["version"])),
            "请先安装并启用依赖 " + spec,
            409,
        )
        verify(entry["bundle"], entries, (*trail, p.name), seen)
    seen.add(p.name)


def available(db, p, entries):
    verify(p, entries)
    for tool in p.tools:
        if tool.startswith("mcp:"):
            server, method = tool[4:].split("/")
            row = db.execute(
                "SELECT tools FROM mcp_servers WHERE id=? AND enabled=1", (server,)
            ).fetchone()
            check(
                row and any(t.get("name") == method for t in json.loads(row[0])),
                "缺少已启用且探测成功的 MCP 工具 " + tool,
                409,
            )


def review(db, p):
    old = installed(db)
    prev = old.get(p.name)
    warnings = []
    if prev and not newer(p.version, prev["version"]):
        warnings.append("同名技能需使用更高版本号")
    try:
        available(db, p, old)
    except HTTPException as exc:
        warnings.append(exc.detail)
    origin = "内置目录" if p == MARKET.get(p.name) else "本地提交 · 未验证作者"
    files = files_for(p)
    prior = files_for(prev["bundle"]) if prev else {}
    changes = []
    for k in sorted(set(files) | set(prior)):
        if prior.get(k) != files.get(k):
            changes.append(
                {
                    "file": k,
                    "diff": "\n".join(
                        difflib.unified_diff(
                            prior.get(k, "").splitlines(),
                            files.get(k, "").splitlines(),
                            lineterm="",
                        )
                    ),
                }
            )
    digest = hashlib.sha256(
        dump([p.model_dump(), prev["updated"] if prev else None]).encode()
    ).hexdigest()
    return {
        "bundle": p,
        "origin": origin,
        "markdown": markdown(p),
        "changes": changes,
        "digest": digest,
        "previous": prev and prev["version"],
        "issues": warnings,
    }


def expire_tools(db, name):
    db.execute(
        "UPDATE approvals SET status='expired' WHERE requested_by=? AND status='pending'",
        ("skill:" + name,),
    )


def install(p, approval, grants):
    with bus.connection(True) as db:
        view = review(db, p)
        check(view["digest"] == approval, "包或已安装版本已改变，请重新预览", 409)
        check(not view["issues"], "；".join(view["issues"]), 409)
        check(set(grants) <= set(p.permissions), "请求权限超出声明", 403)
        stamp = now_ms()
        expire_tools(db, p.name)
        db.execute(
            "INSERT INTO skill_versions VALUES(?,?,?,?,?)",
            (p.name, p.version, view["origin"], dump(p.model_dump()), stamp),
        )
        db.execute(
            "INSERT OR REPLACE INTO skill_installs VALUES(?,?,?,?,?)",
            (p.name, p.version, 1, Settings(grants=grants).model_dump_json(), stamp),
        )
        log(db, p, "updated" if view["previous"] else "installed")


def log(db, p, kind):
    bus.record(db, "skill." + kind, "done", skill=p.name, version=p.version)


def configure(name, action, config):
    with bus.connection(True) as db:
        entries = installed(db)
        check(name in entries, "技能未安装", 404)
        item = entries[name]
        p = item["bundle"]
        if action in ("disable", "uninstall"):
            users = [
                x["name"]
                for x in entries.values()
                if x["enabled"]
                and any(d.split(">=")[0] == name for d in x["bundle"].dependencies)
            ]
            check(not users, "请先停用依赖此技能的 " + "、".join(users), 409)
        if action == "enable":
            available(db, p, entries)
        expire_tools(db, name)
        if action == "uninstall":
            db.execute("DELETE FROM skill_installs WHERE name=?", (name,))
            db.execute("DELETE FROM skill_versions WHERE name=?", (name,))
        elif action == "configure":
            check(config is not None, "缺少配置")
            check(set(config.grants) <= set(p.permissions), "不能授予清单外的权限", 403)
            for table, field, values in (
                ("agents", "key", config.agents),
                ("projects", "id", config.projects),
            ):
                check(
                    set(values)
                    <= {r[0] for r in db.execute(f"SELECT {field} FROM {table}")},
                    "配置范围不存在",
                )
            check(
                not re.search(
                    r"(?i)sk-[\w-]{8}|password\s*[:=]|api.key\s*[:=]", config.note
                ),
                "配置不能包含密钥",
            )
            db.execute(
                "UPDATE skill_installs SET settings=?, updated=? WHERE name=?",
                (config.model_dump_json(), now_ms(), name),
            )
        else:
            db.execute(
                "UPDATE skill_installs SET enabled=?,updated=? WHERE name=?",
                (int(action == "enable"), now_ms(), name),
            )
        log(db, p, action)


def allowed(entry, project, agent, model):
    s = entry["settings"]
    p = entry["bundle"]
    return (
        entry["enabled"]
        and (not s["projects"] or project in s["projects"])
        and (not s["agents"] or agent in s["agents"])
        and (not p.models or model in p.models)
    )


def score(p, goal):
    text = goal.casefold()
    terms = {x.casefold() for x in [p.name, p.title, *p.keywords] if len(x) > 1}
    if "$" + p.name in text:
        return 10000
    points = sum(3 * min(len(x), 16) for x in terms if x in text)
    for term in re.findall(
        r"[a-zA-Z0-9]{3,}|[\u4e00-\u9fff]+", p.description.casefold()
    ):
        if term.isascii():
            points += 4 * int(term in text)
        else:
            points += sum(1 for k in range(len(term) - 1) if term[k : k + 2] in text)
    return points


def match(entries, goal, mode, project, agent, model):
    ranked = []
    for name, en in entries.items():
        if not allowed(en, project, agent, model) or (
            mode and mode not in en["settings"]["modes"]
        ):
            continue
        p = en["bundle"]
        points = score(p, goal)
        if points >= 3:
            ranked.append((points, name))
    return [name for points, name in sorted(ranked, reverse=True)][:4]


@asynccontextmanager
async def record(p, mode, task, agent, project=""):
    uid = new_id()
    started = now_ms()
    with bus.connection(True) as db:
        db.execute(
            "INSERT INTO skill_runs VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (
                uid,
                p.name,
                p.version,
                mode,
                task or "",
                project or "",
                agent or "",
                "running",
                started,
                0,
                "",
            ),
        )
        bus.record(
            db,
            "skill.running",
            "running",
            task=task,
            agent=agent,
            skill=p.name,
            version=p.version,
            mode=mode,
            run=uid,
        )
    bus.extensions["skill"] = {"status": "running", "timestamp": started}
    state = "cancelled"
    code = ""
    try:
        yield uid
        state = "completed"
    except Exception as exc:
        state = "failed"
        code = getattr(exc, "code", None) or (
            f"http_{exc.status_code}" if isinstance(exc, HTTPException) else "failed"
        )
        raise
    finally:
        now = now_ms()
        with bus.connection(True) as db:
            db.execute(
                "UPDATE skill_runs SET status=?,ended=?,code=? WHERE id=?",
                (state, now, code, uid),
            )
            bus.record(
                db,
                "skill." + state,
                state,
                task=task,
                agent=agent,
                skill=p.name,
                version=p.version,
                mode=mode,
                run=uid,
                duration=now - started,
                error=code or None,
            )
            active = db.execute(
                "SELECT 1 FROM skill_runs WHERE status='running'"
            ).fetchone()
        bus.extensions["skill"] = {
            "status": "running" if active else state,
            "timestamp": now,
        }


def recover():
    with bus.connection(True) as db:
        for row in db.execute("SELECT * FROM skill_runs WHERE status='running'"):
            bus.record(
                db,
                "skill.failed",
                "failed",
                task=row["task_id"],
                skill=row["name"],
                run=row["id"],
                error="interrupted",
            )
        db.execute(
            "UPDATE skill_runs SET status='failed',ended=?,code='interrupted' WHERE status='running'",
            (now_ms(),),
        )
