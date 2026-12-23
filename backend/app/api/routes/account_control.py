"""Local account policy and audit queries. Call mutations inside BEGIN IMMEDIATE."""

import json
import secrets


def policy(db, name, default=None):
    row = db.execute(
        "SELECT value FROM account_policy WHERE name=?", (name,)
    ).fetchone()
    return json.loads(row[0]) if row else default


def save_policy(db, name, value):
    db.execute(
        "INSERT OR REPLACE INTO account_policy(name,value) VALUES (?,?)",
        (name, json.dumps(value)),
    )


def audit(db, at, actor, subject, event):
    db.execute(
        "INSERT INTO account_admin_events(at,actor,subject,event) VALUES (?,?,?,?)",
        (at, actor, subject, event),
    )


def restriction(db, account):
    row = db.execute(
        "SELECT state,until_at,version FROM account_restrictions WHERE uid=?",
        (account["id"],),
    ).fetchone()
    if row:
        return dict(row)
    return {
        "state": "disabled" if account["disabled"] else "active",
        "until_at": 0,
        "version": "",
    }


def set_state(db, ident, state, until=0):
    db.execute(
        "INSERT OR REPLACE INTO account_restrictions(uid,state,until_at,version) VALUES (?,?,?,?)",
        (ident, state, until, secrets.token_hex(12)),
    )
    db.execute(
        "UPDATE accounts SET disabled=? WHERE id=?", (int(state != "active"), ident)
    )


def expire(db, at):
    # Compare-and-set inside a single write transaction even when triggered by a snapshot.
    due = db.execute(
        "SELECT uid FROM account_restrictions WHERE state='suspended' AND until_at<=?",
        (at,),
    ).fetchall()
    for (ident,) in due:
        changed = db.execute(
            """UPDATE account_restrictions SET state='active',until_at=0,version=?
               WHERE uid=? AND state='suspended' AND until_at<=?""",
            (secrets.token_hex(12), ident, at),
        )
        if changed.rowcount:
            db.execute("UPDATE accounts SET disabled=0 WHERE id=?", (ident,))
            name = db.execute(
                "SELECT username FROM accounts WHERE id=?", (ident,)
            ).fetchone()[0]
            audit(db, at, "系统", name, "限时停用到期")


def overview(db, at):
    people = db.execute(
        """SELECT a.id,a.username,a.nickname,a.role,a.created,a.verified,
                  a.mfa IS NOT NULL AS mfa,
                  coalesce(r.state, CASE WHEN a.disabled=1 THEN 'disabled' ELSE 'active' END) AS state,
                  coalesce(r.version,'') AS version,coalesce(r.until_at,0) AS until_at,
                  coalesce(s.sessions,0) AS sessions,coalesce(s.last_active,0) AS last_active,
                  coalesce(h.last_login,0) AS last_login
           FROM accounts a LEFT JOIN account_restrictions r ON a.id=r.uid
           LEFT JOIN (SELECT uid,count(*) sessions,max(active) last_active
                      FROM account_sessions WHERE expires>? GROUP BY uid) s ON a.id=s.uid
           LEFT JOIN (SELECT uid,max(at) last_login FROM account_history
                      WHERE event LIKE '密码登录%' OR event LIKE 'Passkey%' OR event='注册'
                      GROUP BY uid) h ON h.uid=a.id
           ORDER BY (r.state='pending') DESC,a.created DESC,a.username""",
        (at,),
    )
    events = db.execute(
        "SELECT id,at,actor,subject,event FROM account_admin_events ORDER BY id DESC LIMIT 50"
    )
    return {
        "people": [dict(row) for row in people],
        "events": [dict(row) for row in events],
    }
