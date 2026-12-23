"""Local accounts. A desktop transport token alone confers no account privileges."""

import hashlib
import hmac
import json
import os
import re
import secrets
import smtplib
import sqlite3
import ssl
import time
from contextlib import contextmanager
from email.message import EmailMessage

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import APIRouter, BackgroundTasks, HTTPException, Request, Response
from webauthn import (
    generate_authentication_options,
    generate_registration_options,
    options_to_json,
    verify_authentication_response,
    verify_registration_response,
)
from webauthn.helpers.exceptions import WebAuthnException
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from ...core.config import get_settings
from ...security.credentials import (
    CredentialError,
    delete_secret,
    get_secret,
    set_secret,
)
from . import account_control as control

router = APIRouter(prefix="/account", tags=["account"])
hasher = PasswordHasher()
ROOT = "Super Admin"
SCOPES = {"monitor", "control", "users", "roles", "teams", "projects", "security"}
PUBLIC = [
    "id",
    "username",
    "nickname",
    "email",
    "verified",
    "bio",
    "avatar",
    "role",
    "disabled",
    "created",
]
PREFS = {"security", "login", "tasks", "system", "mail", "short", "alerts"}


def now():
    return int(time.time())


def uid():
    return secrets.token_hex(16)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def check(ok, message="没有此操作的权限", status=403):
    if not ok:
        raise HTTPException(status, message)


@contextmanager
def database():
    db = sqlite3.connect(get_settings().db_path, timeout=8)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        with db:
            yield db
    except sqlite3.IntegrityError:
        raise HTTPException(409, "用户名、邮箱或名称重复，或记录仍在使用中") from None
    except CredentialError:
        raise HTTPException(503, "无法访问系统凭据库") from None
    finally:
        db.close()


def one(db, sql, *args):
    return db.execute(sql, args).fetchone()


def rows(db, sql, *args):
    return [dict(row) for row in db.execute(sql, args)]


def user(db, ident):
    return one(db, "SELECT * FROM accounts WHERE id=?", ident)


def public(u):
    return {
        **{k: u[k] for k in PUBLIC},
        "mfa": bool(u["mfa"]),
        "prefs": json.loads(u["prefs"]),
    }


def permissions(db, u):
    return (
        one(db, "SELECT permissions FROM account_roles WHERE name=?", u["role"])[
            0
        ].split()
        if u
        else []
    )


def session(db, req):
    token = req.headers.get("x-aura-session", "")
    if not token:
        return None, None
    s = one(
        db,
        "SELECT * FROM account_sessions WHERE digest=? AND expires>?",
        digest(token),
        now(),
    )
    u = user(db, s["uid"]) if s else None
    if not u or u["disabled"]:
        return None, None
    if s["active"] < now() - 60:
        db.execute("UPDATE account_sessions SET active=? WHERE id=?", (now(), s["id"]))
    return u, s


def field(body, key, limit=120, required=True):
    val = body.get(key, "")
    check(
        isinstance(val, str) and len(val) <= limit and (not required or val.strip()),
        "请检查输入内容和长度",
        400,
    )
    return val if key in {"password", "current", "newPassword"} else val.strip()


def username(body):
    name = field(body, "username", 40)
    check(
        re.fullmatch(r"[\w.-]{2,40}", name),
        "用户名需 2–40 位，可用文字、数字、点、下划线和连字符",
        400,
    )
    return name


def email(body):
    value = field(body, "email", 254, False).lower()
    check(
        not value
        or re.fullmatch(r"[\w.!#$%&'*+/=?^_\x60{|}~-]+@[\w-]+(?:\.[\w-]+)+", value),
        "邮箱格式不正确",
        400,
    )
    return value or None


def password(body, key="password"):
    value = field(body, key, 128)
    check(len(value) >= 8 and not value.isspace(), "密码请使用 8–128 个字符", 400)
    return hasher.hash(value)


def matches(u, value):
    try:
        return hasher.verify(u["password"], value)
    except VerifyMismatchError:
        return False


def history(db, u, req, event):
    db.execute(
        "INSERT INTO account_history VALUES (?,?,?,?,?)",
        (
            u["id"],
            now(),
            req.client.host if req.client else "",
            req.headers.get("user-agent", "")[:220],
            event,
        ),
    )
    prefs = json.loads(u["prefs"])
    kind = "login" if event.startswith(("密码登录", "Passkey", "注册")) else "security"
    if (
        prefs.get("mail")
        and prefs.get(kind, True)
        and u["verified"]
        and smtp_ready()
        and (event != "登录失败" or prefs.get("alerts", True))
    ):
        req.state.mail.add_task(notify_mail, u["email"], event)


def notify_mail(address, event):
    try:
        send_mail(
            address,
            "账户动态",
            f"你的 AURA 本地账户发生以下操作：{event}。如非本人操作，请检查活跃会话。",
        )
    except (HTTPException, CredentialError):
        # Delivery must never roll back a successful account change.
        return


def throttle(db, key, max_count=8, seconds=300):
    key = "rate:" + digest(key)
    n = one(
        db,
        "SELECT count(*) FROM account_challenges WHERE kind=? AND expires>?",
        key,
        now(),
    )[0]
    check(n < max_count, "尝试次数过多，请稍后再试", 429)
    db.execute(
        "INSERT INTO account_challenges VALUES (?,NULL,?,NULL,?)",
        (uid(), key, now() + seconds),
    )
    db.commit()
    db.execute("BEGIN IMMEDIATE")


def challenge(db, u, kind, value="", ttl=180):
    token = secrets.token_urlsafe(32)
    db.execute(
        "INSERT INTO account_challenges VALUES (?,?,?,?,?)",
        (digest(token), u["id"] if u else None, kind, value, now() + ttl),
    )
    return token


def consume(db, body, kind):
    row = one(
        db,
        "DELETE FROM account_challenges WHERE id=? AND kind=? AND expires>? RETURNING *",
        digest(field(body, "ticket")),
        kind,
        now(),
    )
    check(row, "验证已过期，请重新开始", 400)
    return row


def revoke(db, ident):
    for (ref,) in db.execute(
        "SELECT value FROM account_challenges WHERE uid=? AND kind='setup'", (ident,)
    ):
        try:
            delete_secret(ref)
        except CredentialError:
            pass
    db.execute("DELETE FROM account_sessions WHERE uid=?", (ident,))
    db.execute("DELETE FROM account_challenges WHERE uid=?", (ident,))


def issue(db, u, req, body, method):
    check(u and not u["disabled"], "账户不可用", 401)
    token = secrets.token_urlsafe(32)
    ttl = (
        3600
        if json.loads(u["prefs"]).get("short")
        else (2592000 if body.get("remember") is True else 43200)
    )
    db.execute(
        "INSERT INTO account_sessions VALUES (?,?,?,?,?,?,?,?)",
        (
            uid(),
            digest(token),
            u["id"],
            req.headers.get("user-agent", "")[:220],
            req.client.host if req.client else "",
            now(),
            now(),
            now() + ttl,
        ),
    )
    history(db, u, req, method)
    return {"token": token, "user": public(u), "permissions": permissions(db, u)}


def factor_or_login(db, u, req, body, method):
    check(u and not u["disabled"], "账户不可用", 401)
    if u["mfa"]:
        return {"next": "mfa", "ticket": challenge(db, u, "mfa", method)}
    return issue(db, u, req, body, method)


def check_otp(db, u, ref, body):
    seed = get_secret(ref)
    code = field(body, "code", 6)
    step = now() // 30
    check(
        seed
        and code.isascii()
        and code.isdigit()
        and step > u["last_otp"]
        and pyotp.TOTP(seed).verify(code, for_time=now()),
        "验证码错误或已用过，请等待下一组验证码",
        400,
    )
    db.execute("UPDATE accounts SET last_otp=? WHERE id=?", (step, u["id"]))


def create_user(db, b, role):
    ident = uid()
    name = username(b)
    recovery = secrets.token_urlsafe(20)
    db.execute(
        """INSERT INTO accounts(id,username,nickname,email,password,created,role,recovery)
        VALUES (?,?,?,?,?,?,?,?)""",
        (
            ident,
            name,
            field(b, "nickname", 40, False) or name,
            email(b),
            password(b),
            now(),
            role,
            digest(recovery),
        ),
    )
    return user(db, ident), recovery


SMTP_SERVICES = {
    "QQ 邮箱": "smtp.qq.com",
    "网易 163": "smtp.163.com",
    "网易 126": "smtp.126.com",
    "Gmail": "smtp.gmail.com",
}


def mail_profile():
    # Namespace configuration by the actual local workspace, including desktop vs preview.
    path = os.path.normcase(str(get_settings().data_dir.resolve()))
    return "account:mail-profile:" + digest(path)


def mail_settings():
    if os.getenv("AURA_SMTP_HOST") and os.getenv("AURA_SMTP_FROM"):
        return {
            "external": True,
            "host": os.environ["AURA_SMTP_HOST"],
            "port": os.getenv("AURA_SMTP_PORT", "465"),
            "address": os.environ["AURA_SMTP_FROM"],
            "user": os.getenv("AURA_SMTP_USER"),
            "ref": "account:smtp",
        }
    try:
        config = json.loads(get_secret(mail_profile()) or "{}")
    except (CredentialError, ValueError):
        return {}
    if (
        not isinstance(config, dict)
        or not isinstance(config.get("provider"), str)
        or config.get("provider") not in SMTP_SERVICES
        or not re.fullmatch("account:smtp:[0-9a-f]{32}", str(config.get("ref", "")))
        or not config.get("address")
    ):
        return {}
    return {
        **config,
        "host": SMTP_SERVICES[config["provider"]],
        "port": 465,
        "user": config["address"],
        "external": False,
    }


def smtp_ready():
    return bool(mail_settings())


def smtp(config, secret, message=None):
    try:
        with smtplib.SMTP_SSL(
            config["host"],
            int(config["port"]),
            timeout=6,
            context=ssl.create_default_context(),
        ) as server:
            if config["user"]:
                check(secret, "请重新配置邮件服务的授权码", 409)
                if config["host"].lower() == "smtp.qq.com":
                    # QQ Mail expects the username and app password in separate LOGIN prompts.
                    server.ehlo()
                    server.user, server.password = config["user"], secret
                    server.auth("LOGIN", server.auth_login, initial_response_ok=False)
                else:
                    server.login(config["user"], secret)
            if message is not None:
                server.send_message(message)
    except smtplib.SMTPAuthenticationError:
        raise HTTPException(409, "邮箱认证失败，请核对发件邮箱与专用授权码") from None
    except (OSError, smtplib.SMTPException, ValueError):
        raise HTTPException(
            503, "邮件连接或认证失败，请检查网络、邮箱和授权码"
        ) from None


def send_mail(address, subject, text):
    config = mail_settings()
    check(config, "本机未配置邮件服务，可使用本地恢复码", 409)
    try:
        msg = EmailMessage()
        msg["From"] = config["address"]
        msg["To"] = address
        msg["Subject"] = "AURA AI · " + subject
        msg.set_content(text)
        smtp(config, get_secret(config["ref"]) if config["user"] else None, msg)
    except (TypeError, ValueError):
        raise HTTPException(503, "邮件地址配置有误") from None


def setup_mail(db, u, b, action):
    previous = mail_settings()
    check(not previous.get("external"), "邮件服务由环境变量管理", 409)
    if action == "mailConfigure":
        provider = field(b, "provider")
        check(provider in SMTP_SERVICES, "请选择可用的邮件服务", 400)
        address = email(b)
        check(address and address.isascii(), "请填写发件邮箱", 400)
        secret = field(b, "authorization", 256)
        check(secret.isascii() and secret.isprintable(), "请检查授权码格式", 400)
        smtp({"host": SMTP_SERVICES[provider], "port": 465, "user": address}, secret)
        ref = "account:smtp:" + uid()
        set_secret(ref, secret)
        try:
            set_secret(
                mail_profile(),
                json.dumps({"provider": provider, "address": address, "ref": ref}),
            )
        except CredentialError:
            delete_secret(ref)
            raise
    else:
        delete_secret(mail_profile())
    if previous:
        delete_secret(previous["ref"])
    control.audit(
        db,
        now(),
        u["username"],
        "邮件服务",
        "配置并验证" if action == "mailConfigure" else "移除配置",
    )


def send_reset_code(address, code):
    try:
        send_mail(
            address,
            "找回密码",
            f"验证码 {code}，10 分钟内有效。请勿转发，若非本人申请请忽略。",
        )
    except (HTTPException, CredentialError):
        # Public recovery must not reveal whether a mailbox is registered or reachable.
        return


def start_email_reset(db, b, tasks):
    check(smtp_ready(), "本机未配置邮件服务，请使用本地恢复码", 409)
    address = email(b)
    check(address, "请填写已验证邮箱", 400)
    throttle(db, "reset-send:" + address, 1, 60)
    throttle(db, "reset-send", 12, 600)
    target = one(
        db,
        "SELECT * FROM accounts WHERE email=? AND verified=1 AND disabled=0",
        address,
    )
    code = f"{secrets.randbelow(1000000):06d}"
    salt = secrets.token_hex(12)
    value = salt + hasher.hash(salt + code)
    if not target:
        return {"ticket": secrets.token_urlsafe(32)}
    db.execute(
        "DELETE FROM account_challenges WHERE uid=? AND kind='recover-email'",
        (target["id"],),
    )
    ticket = challenge(db, target, "recover-email", value, 600)
    tasks.add_task(send_reset_code, address, code)
    return {"ticket": ticket}


def finish_email_reset(db, b, request):
    throttle(db, "reset-verify:" + field(b, "ticket"), 5, 600)
    record = consume(db, b, "recover-email")
    target = user(db, record["uid"])
    val = record["value"]
    check(
        target
        and not target["disabled"]
        and target["verified"]
        and matches({"password": val[24:]}, val[:24] + field(b, "code", 6)),
        "验证码错误或已过期",
        400,
    )
    db.execute(
        "UPDATE accounts SET password=?,recovery=NULL WHERE id=?",
        (password(b), target["id"]),
    )
    revoke(db, target["id"])
    history(db, target, request, "邮箱重置密码")
    return {}


ROOT_ACTIONS = {
    "userStatus",
    "userSignOut",
    "registrationPolicy",
    "mailConfigure",
    "mailRemove",
}


def root_action(db, u, b, action):
    check(u["role"] == ROOT, "仅限超级管理员")
    check(matches(u, field(b, "current", 128)), "当前管理员密码不正确", 400)
    db.execute(
        "DELETE FROM account_challenges WHERE kind=?",
        ("rate:" + digest("admin:" + u["id"]),),
    )
    if action == "registrationPolicy":
        mode = field(b, "mode")
        labels = {
            "open": "开放注册",
            "review": "开启注册审核",
            "closed": "关闭自主注册",
        }
        check(mode in labels, "无效的注册策略", 400)
        control.save_policy(db, "registration", mode)
        control.audit(db, now(), u["username"], "注册策略", labels[mode])
        return {}
    if action in {"mailConfigure", "mailRemove"}:
        setup_mail(db, u, b, action)
        return {}
    target = user(db, field(b, "id"))
    check(target and target["id"] != u["id"], "不能在此修改当前账户")
    previous = control.restriction(db, target)
    check(b.get("version") == previous["version"], "账户状态已变化，请刷新后重试", 409)
    if action == "userSignOut":
        label = "强制下线"
    else:
        state = field(b, "state")
        check(state in {"active", "suspended", "disabled"}, "无效的账户状态", 400)
        check(state != previous["state"], "账户已处于该状态", 409)
        until = 0
        if state == "suspended":
            hours = b.get("hours")
            check(type(hours) is int and hours in {1, 24, 168}, "请指定有效时长", 400)
            until = now() + hours * 3600
            label = f"限时停用 {hours} 小时"
        elif state == "active":
            label = "批准注册" if previous["state"] == "pending" else "恢复使用"
        else:
            label = "拒绝注册" if previous["state"] == "pending" else "停用账户"
        check(
            previous["state"] != "pending" or state != "suspended",
            "请先完成注册审核",
            409,
        )
        control.set_state(db, target["id"], state, until)
    revoke(db, target["id"])
    control.audit(db, now(), u["username"], target["username"], label)
    return {}


def passkey(db, req, u, b, action):
    origin = req.headers.get("origin") or field(b, "origin", 200)
    check(
        origin in get_settings().cors_origins,
        "当前窗口不支持 Passkey，请使用受信任的本地窗口",
        400,
    )
    from urllib.parse import urlsplit

    rp = urlsplit(origin).hostname
    register = action.startswith("enroll")
    if register:
        check(u, "请登录", 401)
    if action.endswith("Start"):
        if register:
            check(matches(u, field(b, "current", 128)), "当前密码不正确", 400)
            options = generate_registration_options(
                rp_id=rp,
                rp_name="AURA AI",
                user_name=u["username"],
                user_id=u["id"].encode(),
                authenticator_selection=AuthenticatorSelectionCriteria(
                    resident_key=ResidentKeyRequirement.REQUIRED,
                    user_verification=UserVerificationRequirement.REQUIRED,
                ),
                exclude_credentials=[
                    PublicKeyCredentialDescriptor(id=bytes.fromhex(row[0]))
                    for row in db.execute(
                        "SELECT id FROM account_keys WHERE uid=?", (u["id"],)
                    )
                ],
            )
        else:
            options = generate_authentication_options(
                rp_id=rp, user_verification=UserVerificationRequirement.REQUIRED
            )
        return {
            "options": json.loads(options_to_json(options)),
            "ticket": challenge(
                db, u if register else None, action[:-5], options.challenge.hex()
            ),
        }
    record = consume(db, b, action[:-6])
    credential = b.get("credential")
    check(isinstance(credential, dict), "无效的凭证", 400)
    args = {
        "credential": credential,
        "expected_challenge": bytes.fromhex(record["value"]),
        "expected_origin": origin,
        "expected_rp_id": rp,
        "require_user_verification": True,
    }
    try:
        if register:
            check(record["uid"] == u["id"])
            result = verify_registration_response(**args)
            db.execute(
                "INSERT INTO account_keys VALUES (?,?,?,?,?)",
                (
                    result.credential_id.hex(),
                    u["id"],
                    result.credential_public_key,
                    result.sign_count,
                    rp,
                ),
            )
            return {}
        from webauthn.helpers import base64url_to_bytes

        key = one(
            db,
            "SELECT * FROM account_keys WHERE id=? AND rp=?",
            base64url_to_bytes(credential["rawId"]).hex(),
            rp,
        )
        check(key, "此密钥未绑定本机账号", 400)
        result = verify_authentication_response(
            **args,
            credential_public_key=key["public"],
            credential_current_sign_count=key["counter"],
        )
        db.execute(
            "UPDATE account_keys SET counter=? WHERE id=?",
            (result.new_sign_count, key["id"]),
        )
        return factor_or_login(db, user(db, key["uid"]), req, b, "Passkey")
    except HTTPException:
        raise
    except (WebAuthnException, ValueError, TypeError, KeyError):
        raise HTTPException(400, "Passkey 验证失败，请重试") from None


def snapshot(db, u, s):
    cfg = mail_settings()
    info = {
        "first": not one(db, "SELECT 1 FROM accounts LIMIT 1"),
        "registration": control.policy(db, "registration", "open"),
        "mail": bool(cfg),
        "user": None,
        "permissions": [],
    }
    if not u:
        return info
    ident = u["id"]
    caps = permissions(db, u)
    info.update(
        user=public(u),
        permissions=caps,
        session=s["id"],
        devices=rows(
            db,
            "SELECT id,device,ip,created,active FROM account_sessions WHERE uid=? AND expires>? ORDER BY active DESC",
            ident,
            now(),
        ),
        history=rows(
            db,
            "SELECT at,device,ip,event FROM account_history WHERE uid=? ORDER BY rowid DESC LIMIT 50",
            ident,
        ),
        keys=rows(db, "SELECT id,rp FROM account_keys WHERE uid=?", ident),
        groups=rows(db, "SELECT * FROM account_groups")
        if "teams" in caps or "projects" in caps
        else rows(
            db,
            "SELECT g.* FROM account_groups g JOIN account_members m ON m.gid=g.id WHERE uid=?",
            ident,
        ),
    )
    if set(caps) & {"users", "security", "teams", "roles"}:
        info["users"] = rows(
            db,
            """SELECT a.id,a.username,a.nickname,a.role,a.disabled,r.uid IS NOT NULL AS managed
               FROM accounts a LEFT JOIN account_restrictions r ON r.uid=a.id ORDER BY a.created""",
        )
        info["roles"] = rows(db, "SELECT * FROM account_roles")
    if u["role"] == ROOT:
        info["admin"] = {
            **control.overview(db, now()),
            "mail": {k: cfg.get(k) for k in ("provider", "address", "external")},
            "providers": list(SMTP_SERVICES),
        }
    if "teams" in caps:
        info["members"] = rows(db, "SELECT * FROM account_members")
    if "projects" in caps:
        info["projects"] = rows(
            db,
            "SELECT p.id,p.name,a.gid FROM projects p LEFT JOIN project_access a ON a.project=p.id",
        )
    return info


@router.get("")
def get_account(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    with database() as db:
        control.expire(db, now())
        return snapshot(db, *session(db, request))


@router.post("/{action}")
def change(
    action: str, b: dict, request: Request, response: Response, tasks: BackgroundTasks
):
    request.state.mail = tasks
    check(
        request.headers.get("content-type", "").lower().startswith("application/json"),
        "仅接受 JSON",
        415,
    )
    origin = request.headers.get("origin")
    check(not origin or origin in get_settings().cors_origins, "不受信任的请求来源")
    response.headers["Cache-Control"] = "no-store"
    with database() as db:
        db.execute("BEGIN IMMEDIATE")
        for row in db.execute(
            "SELECT value FROM account_challenges WHERE kind='setup' AND expires<=?",
            (now(),),
        ):
            try:
                delete_secret(row[0])
            except CredentialError:
                pass
        db.execute("DELETE FROM account_challenges WHERE expires<=?", (now(),))
        db.execute("DELETE FROM account_invites WHERE expires<=?", (now(),))
        db.execute("DELETE FROM account_sessions WHERE expires<=?", (now(),))
        control.expire(db, now())
        if action in {
            "login",
            "reset",
            "register",
            "mfa",
            "verifyEmail",
            "enrollStart",
            "passkeyFinish",
            "passkeyStart",
            "mfaEnable",
            "mfaStart",
            "mfaDisable",
            "password",
            "delete",
            "recovery",
            "removeKey",
            "email",
        }:
            throttle(
                db,
                action + ":" + field(b, "username", 254).casefold()
                if action in {"login", "reset"}
                else action,
                12,
            )
        if action == "resetEmailStart":
            return start_email_reset(db, b, tasks)
        if action == "resetEmail":
            return finish_email_reset(db, b, request)
        if action in ROOT_ACTIONS or action == "emailStart":
            # throttle() commits the rate counter. Re-read the session after acquiring the lock again.
            actor, _ = session(db, request)
            check(actor, "登录已失效，请重新登录", 401)
            if action in ROOT_ACTIONS:
                check(actor["role"] == ROOT, "仅限超级管理员")
                throttle(db, "admin:" + actor["id"], 12, 300)
            else:
                throttle(db, "email-gap:" + actor["id"], 1, 60)
                throttle(db, "emailStart:" + actor["id"], 3, 600)
        u, s = session(db, request)
        if action == "register":
            check(b.get("agree") is True, "请先同意用户协议", 400)
            first = not one(db, "SELECT 1 FROM accounts LIMIT 1")
            policy = control.policy(db, "registration", "open")
            check(first or policy != "closed", "本机已关闭自主注册，请联系管理员")
            account, recovery = create_user(db, b, ROOT if first else "Member")
            if not first and policy == "review":
                control.set_state(db, account["id"], "pending")
                control.audit(db, now(), account["username"], "注册申请", "等待审核")
                return {"next": "pending", "recovery": recovery}
            return {**issue(db, account, request, b, "注册"), "recovery": recovery}
        if action in {"login", "reset"}:
            name = field(b, "username", 254)
            target = one(
                db,
                "SELECT * FROM accounts WHERE username=? OR (email=? AND verified=1)",
                name,
                name,
            )
            if action == "reset":
                check(
                    target
                    and not target["disabled"]
                    and target["recovery"]
                    and hmac.compare_digest(
                        target["recovery"], digest(field(b, "code"))
                    ),
                    "账号或恢复码不正确",
                    400,
                )
                db.execute(
                    "UPDATE accounts SET password=?,recovery=NULL WHERE id=?",
                    (password(b), target["id"]),
                )
                revoke(db, target["id"])
                history(db, target, request, "恢复码重置密码")
                return {}
            if not target or not matches(target, field(b, "password", 128)):
                if target:
                    history(db, target, request, "登录失败")
                    db.commit()
                    response.status_code = 401
                    return {
                        "error": {
                            "code": "http_401",
                            "message": "账号或密码错误，或账号已停用。邮箱需先验证",
                        }
                    }
                raise HTTPException(401, "账号或密码错误，或账号已停用。邮箱需先验证")
            if target["disabled"]:
                state = control.restriction(db, target)
                reason = {
                    "pending": "注册申请等待超级管理员审核",
                    "suspended": "账户已限时停用，期满后可重新登录",
                }
                raise HTTPException(
                    401, reason.get(state["state"], "账户已停用，请联系管理员")
                )
            return factor_or_login(db, target, request, b, "密码登录")
        if action == "mfa":
            ticket = consume(db, b, "mfa")
            target = user(db, ticket["uid"])
            check(target and target["mfa"], "请重新登录", 401)
            check_otp(db, target, target["mfa"], b)
            return issue(db, target, request, b, ticket["value"] + " · MFA")
        if action in {"passkeyStart", "passkeyFinish", "enrollStart", "enrollFinish"}:
            return passkey(db, request, u, b, action)
        check(u, "登录已失效，请重新登录", 401)
        ident = u["id"]
        if action in ROOT_ACTIONS:
            return root_action(db, u, b, action)
        if action in {
            "password",
            "delete",
            "mfaStart",
            "mfaDisable",
            "recovery",
            "removeKey",
            "email",
        }:
            check(matches(u, field(b, "current", 128)), "当前密码不正确", 400)
        if action == "logout":
            db.execute("DELETE FROM account_sessions WHERE id=?", (s["id"],))
        elif action == "revoke":
            sid = field(b, "id")
            db.execute(
                "DELETE FROM account_sessions WHERE uid=? AND id<>? AND (?='others' OR id=?)",
                (ident, s["id"], sid, sid),
            )
        elif action == "profile":
            avatar = field(b, "avatar", 90000, False)
            check(
                not avatar
                or re.fullmatch(
                    r"data:image/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+", avatar
                ),
                "头像格式不支持",
                400,
            )
            db.execute(
                "UPDATE accounts SET username=?,nickname=?,bio=?,avatar=? WHERE id=?",
                (
                    username(b),
                    field(b, "nickname", 40),
                    field(b, "bio", 300, False),
                    avatar,
                    ident,
                ),
            )
        elif action == "prefs":
            prefs = json.loads(u["prefs"])
            prefs.update({k: b[k] for k in PREFS if isinstance(b.get(k), bool)})
            db.execute(
                "UPDATE accounts SET prefs=? WHERE id=?", (json.dumps(prefs), ident)
            )
        elif action == "email":
            db.execute(
                "UPDATE accounts SET email=?,verified=0 WHERE id=?", (email(b), ident)
            )
            db.execute(
                "DELETE FROM account_challenges WHERE uid=? AND kind IN ('email','recover-email')",
                (ident,),
            )
        elif action == "emailStart":
            check(u["email"], "请先添加邮箱", 400)
            check(not u["verified"], "当前邮箱已经验证", 409)
            code = f"{secrets.randbelow(1000000):06d}"
            salt = secrets.token_hex(12)
            db.execute(
                "DELETE FROM account_challenges WHERE uid=? AND kind='email'", (ident,)
            )
            ticket = challenge(db, u, "email", salt + hasher.hash(salt + code), 600)
            send_mail(
                u["email"],
                "验证邮箱",
                f"验证码 {code}，10 分钟内有效。若非本人申请请忽略。",
            )
            return {"ticket": ticket}
        elif action == "verifyEmail":
            ticket = consume(db, b, "email")
            val = ticket["value"]
            check(
                ticket["uid"] == ident
                and matches({"password": val[24:]}, val[:24] + field(b, "code", 6)),
                "邮箱验证码错误",
                400,
            )
            db.execute("UPDATE accounts SET verified=1 WHERE id=?", (ident,))
        elif action == "password":
            db.execute(
                "UPDATE accounts SET password=?,recovery=NULL WHERE id=?",
                (password(b), ident),
            )
            revoke(db, ident)
        elif action == "recovery":
            code = secrets.token_urlsafe(20)
            db.execute(
                "UPDATE accounts SET recovery=? WHERE id=?", (digest(code), ident)
            )
            return {"recovery": code}
        elif action == "mfaStart":
            check(not u["mfa"], "已绑定验证器", 400)
            ref = "account:mfa:" + uid()
            seed = pyotp.random_base32()
            set_secret(ref, seed)
            return {"ticket": challenge(db, u, "setup", ref, 600), "seed": seed}
        elif action == "mfaEnable":
            ticket = consume(db, b, "setup")
            check(ticket["uid"] == ident and not u["mfa"])
            check_otp(db, u, ticket["value"], b)
            db.execute("UPDATE accounts SET mfa=? WHERE id=?", (ticket["value"], ident))
            db.execute(
                "DELETE FROM account_sessions WHERE uid=? AND id<>?", (ident, s["id"])
            )
        elif action == "mfaDisable":
            check(u["mfa"], "尚未绑定", 400)
            check_otp(db, u, u["mfa"], b)
            db.execute("UPDATE accounts SET mfa=NULL WHERE id=?", (ident,))
            delete_secret(u["mfa"])
        elif action == "removeKey":
            db.execute(
                "DELETE FROM account_keys WHERE uid=? AND id=?",
                (ident, field(b, "id", 4096)),
            )
        elif action == "join":
            inv = one(
                db,
                "DELETE FROM account_invites WHERE digest=? AND expires>? RETURNING gid",
                digest(field(b, "code")),
                now(),
            )
            check(inv, "邀请码无效或已过期", 400)
            db.execute(
                "INSERT OR IGNORE INTO account_members VALUES (?,?)", (inv[0], ident)
            )
        elif action == "delete":
            remove_user(db, u)
        else:
            return manage(db, u, b, action)
        if action in {
            "password",
            "email",
            "mfaEnable",
            "mfaDisable",
            "removeKey",
            "revoke",
        }:
            history(
                db,
                u,
                request,
                {
                    "password": "密码变更",
                    "email": "邮箱变更",
                    "mfaEnable": "开启 MFA",
                    "mfaDisable": "关闭 MFA",
                    "removeKey": "移除 Passkey",
                    "revoke": "撤销设备会话",
                }[action],
            )
        return {}


def remove_user(db, target):
    if target["role"] == ROOT:
        check(
            one(
                db,
                "SELECT 1 FROM accounts WHERE role=? AND id<>? AND disabled=0",
                ROOT,
                target["id"],
            ),
            "请先指定另一位 Super Admin",
            409,
        )
    db.execute("DELETE FROM accounts WHERE id=?", (target["id"],))
    if target["mfa"]:
        delete_secret(target["mfa"])


def manage(db, u, b, action):
    caps = set(permissions(db, u))

    def require(cap):
        check(cap in caps)

    def role(name):
        r = one(db, "SELECT * FROM account_roles WHERE name=?", name)
        check(
            r
            and (
                u["role"] == ROOT
                or (name != ROOT and set(r["permissions"].split()) <= caps)
            )
        )
        return r

    if action == "createUser":
        require("users")
        account, _ = create_user(db, b, role(field(b, "role"))["name"])
        control.audit(db, now(), u["username"], account["username"], "创建用户")
    elif action in {"editUser", "deleteUser", "resetUser", "disableUser"}:
        require("security" if action == "disableUser" else "users")
        target = user(db, field(b, "id"))
        check(target and target["id"] != u["id"], "不能在此修改当前账户")
        role(target["role"])
        prior = control.restriction(db, target)
        check(
            not prior["version"] or prior["state"] == "active" or u["role"] == ROOT,
            "此账户的状态由超级管理员管理",
        )
        event = {
            "deleteUser": "删除用户",
            "editUser": "更新资料与角色",
            "resetUser": "重置密码",
        }.get(action)
        if action == "deleteUser":
            remove_user(db, target)
        elif action == "disableUser":
            check(not prior["version"], "请在用户状态管理中操作", 409)
            disabled = not target["disabled"]
            event = "停用账户" if disabled else "恢复使用"
            db.execute(
                "UPDATE accounts SET disabled=? WHERE id=?",
                (int(disabled), target["id"]),
            )
        elif action == "editUser":
            r = role(field(b, "role"))
            db.execute(
                "UPDATE accounts SET nickname=?,role=? WHERE id=?",
                (field(b, "nickname", 40), r["name"], target["id"]),
            )
        else:
            db.execute(
                "UPDATE accounts SET password=?,recovery=NULL WHERE id=?",
                (password(b), target["id"]),
            )
        revoke(db, target["id"])
        control.audit(db, now(), u["username"], target["username"], event)
    elif action in {"saveRole", "deleteRole"}:
        require("roles")
        old = field(b, "old", 50, False)
        if old:
            check(not role(old)["builtin"], "内置角色不可更改")
            check(old != u["role"])
        if action == "deleteRole":
            db.execute("DELETE FROM account_roles WHERE name=?", (old,))
        else:
            name = field(b, "name", 50)
            rights = set(field(b, "permissions", 200, False).split())
            check(rights <= caps and rights <= SCOPES)
            args = (name, " ".join(sorted(rights)))
            if old:
                db.execute(
                    "UPDATE account_roles SET name=?,permissions=? WHERE name=?",
                    (*args, old),
                )
            else:
                db.execute(
                    "INSERT INTO account_roles(name,permissions) VALUES (?,?)", args
                )
    elif action == "project":
        require("projects")
        pid = field(b, "id")
        db.execute("DELETE FROM project_access WHERE project=?", (pid,))
        if b.get("gid"):
            db.execute(
                "INSERT INTO project_access VALUES (?,?)", (pid, field(b, "gid"))
            )
    else:
        require("teams")
        if action == "group":
            kind = field(b, "kind")
            check(kind in {"组织", "部门", "团队", "分组"}, "类型错误", 400)
            db.execute(
                "INSERT INTO account_groups VALUES (?,?,?,?)",
                (uid(), kind, field(b, "name"), field(b, "parent", 40, False) or None),
            )
        elif action == "renameGroup":
            db.execute(
                "UPDATE account_groups SET name=? WHERE id=?",
                (field(b, "name"), field(b, "gid")),
            )
        elif action == "deleteGroup":
            db.execute("DELETE FROM account_groups WHERE id=?", (field(b, "gid"),))
        elif action == "invite":
            code = secrets.token_urlsafe(18)
            db.execute(
                "INSERT INTO account_invites VALUES (?,?,?)",
                (digest(code), field(b, "gid"), now() + 86400),
            )
            return {"invite": code}
        elif action == "member":
            args = (field(b, "gid"), field(b, "id"))
            if b.get("remove") is True:
                db.execute("DELETE FROM account_members WHERE gid=? AND uid=?", args)
            else:
                db.execute("INSERT OR IGNORE INTO account_members VALUES (?,?)", args)
        else:
            raise HTTPException(404, "未知操作")
    return {}


def project_exclusions(db, u):
    if "projects" in permissions(db, u):
        return set()
    return {
        r[0]
        for r in db.execute(
            """SELECT project FROM project_access
            WHERE gid NOT IN (SELECT gid FROM account_members WHERE uid=?)""",
            (u["id"] if u else "",),
        )
    }


def restricted_projects(request: Request):
    with database() as db:
        u, _ = session(db, request)
        return project_exclusions(db, u)


def project_guard(request: Request):
    denied = restricted_projects(request)
    check(request.path_params.get("project_id") not in denied, "此项目仅限指定成员访问")
    return denied


def data_guard(request: Request):
    if request.method != "GET":
        check(
            not restricted_projects(request), "当前身份无法管理包含受限项目的全量数据"
        )
