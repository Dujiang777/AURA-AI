"""Local account controls and mail recovery. No real mail or OS secrets."""

import json
import re
import smtplib
import sqlite3

import pytest
from alembic import command
from alembic.config import Config

from app.api.routes import accounts as route
from app.storage import db

BASE = "/api/v1/account"
PW = "LocalExample!8"


@pytest.fixture
def api(client, auth_headers, memory_keyring, monkeypatch):
    for var in ("AURA_SMTP_HOST", "AURA_SMTP_FROM", "AURA_SMTP_USER"):
        monkeypatch.delenv(var, raising=False)

    def call(action="", token="", status=200, **payload):
        headers = dict(auth_headers)
        if token:
            headers["X-Aura-Session"] = token
        if action:
            result = client.post(BASE + "/" + action, headers=headers, json=payload)
        else:
            result = client.get(BASE, headers=headers)
        assert result.status_code == status
        return result.json()

    return call


def register(api, name, **more):
    return api("register", username=name, password=PW, agree=True, **more)


def test_approval_is_local_and_enforced(api):
    owner = register(api, "Owner")
    root = owner["token"]
    api("registrationPolicy", root, 400, current="wrong", mode="review")
    api("registrationPolicy", root, current=PW, mode="review")
    assert api()["registration"] == "review"
    info = register(api, "Applicant")
    assert info["next"] == "pending" and "token" not in info
    api("login", status=401, username="Applicant", password=PW)
    api("createUser", root, username="Staff", password=PW, role="System Admin")
    staff = api("login", username="Staff", password=PW)["token"]
    assert "admin" not in api(token=staff)
    person = next(
        p for p in api(token=root)["admin"]["people"] if p["state"] == "pending"
    )
    action = {
        "id": person["id"],
        "version": person["version"],
        "current": PW,
        "state": "active",
    }
    api("disableUser", staff, 403, id=person["id"])
    api("userStatus", staff, 403, **action)
    api(
        "userStatus",
        root,
        403,
        id=owner["user"]["id"],
        current=PW,
        state="disabled",
        version="",
    )
    api("userStatus", root, **action)
    api("userStatus", root, 409, **action)
    token = api("login", username="Applicant", password=PW)["token"]
    assert "admin" not in api(token=token)
    api("registrationPolicy", token, 403, current=PW, mode="closed")
    api("registrationPolicy", root, current=PW, mode="closed")
    api("register", status=403, username="Xx", agree=True, password=PW)
    assert api(token=token)["user"]["role"] == "Member"
    events = api(token=root)["admin"]["events"]
    assert "批准注册" in [e["event"] for e in events] and PW not in json.dumps(events)


def test_suspend_expiry_revocation_and_reenable(api, monkeypatch):
    root = register(api, "Owner")["token"]
    member = register(api, "Team")
    token = member["token"]
    who = member["user"]["id"]

    def person():
        return next(p for p in api(token=root)["admin"]["people"] if p["id"] == who)

    second = api("login", username="Team", password=PW)["token"]
    assert person()["sessions"] == 2
    api("userSignOut", token, 403, current=PW, id=who, version="")
    api("userSignOut", root, current=PW, id=who, version="")
    assert not api(token=token)["user"] and not api(token=second)["user"]
    token = api("login", username="Team", password=PW)["token"]
    api(
        "userStatus",
        root,
        400,
        id=who,
        current=PW,
        state="suspended",
        hours=-1,
        version="",
    )
    api("userStatus", root, id=who, current=PW, state="suspended", hours=1, version="")
    assert person()["state"] == "suspended" and not api(token=token)["user"]
    api("login", status=401, username="Team", password=PW)
    end = person()["until_at"]
    monkeypatch.setattr(route, "now", lambda: end)
    fresh = api("login", username="Team", password=PW)["token"]
    assert person()["state"] == "active" and person()["sessions"] == 1
    assert not api(token=token)["user"]
    api(
        "userStatus",
        root,
        id=who,
        current=PW,
        state="disabled",
        version=person()["version"],
    )
    assert not api(token=fresh)["user"]
    api("login", status=401, username="Team", password=PW)
    api(
        "userStatus",
        root,
        id=who,
        current=PW,
        state="active",
        version=person()["version"],
    )
    assert api("login", username="Team", password=PW)["token"]


def test_smtp_vault_and_recovery(api, monkeypatch, memory_keyring):
    sent = []
    secret = "fixture-only-not-a-real-secret"

    class TestSMTP:
        def __init__(self, host, port, **options):
            assert (
                host == "smtp.qq.com"
                and port == 465
                and options["context"].check_hostname
            )

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def ehlo(self):
            return 250, b"OK"

        def auth_login(self):
            pass

        def auth(self, kind, method, **options):
            assert kind == "LOGIN" and not options["initial_response_ok"]
            if self.password != secret:
                raise smtplib.SMTPAuthenticationError(535, b"invalid")

        def send_message(self, msg):
            sent.append(msg.get_content())

    monkeypatch.setattr(route.smtplib, "SMTP_SSL", TestSMTP)
    root = register(api, "Owner")["token"]
    recipient = "local@example.org"
    member = register(api, "Member", email=recipient)
    token = member["token"]
    config = {
        "current": PW,
        "email": "sender@example.org",
        "provider": "QQ 邮箱",
        "authorization": secret,
    }
    api("mailConfigure", token, 403, **config)
    api("mailConfigure", root, 409, **{**config, "authorization": "invalid"})
    assert not api()["mail"]
    api("mailConfigure", root, **config)
    assert not sent and api()["mail"]
    assert secret in memory_keyring.store.values()
    assert secret not in json.dumps(api(token=root))
    assert secret.encode() not in route.get_settings().db_path.read_bytes()
    assert "sender@example.org" not in json.dumps(api(token=token))
    t = api("emailStart", token)["ticket"]
    api("emailStart", token, 429)
    api("verifyEmail", token, ticket=t, code=re.search(r"\d{6}", sent[-1])[0])
    assert api(token=token)["user"]["verified"]
    assert set(api("resetEmailStart", email="missing@example.org")) == {"ticket"}
    assert len(sent) == 1
    key = api("resetEmailStart", email=recipient)["ticket"]
    api("resetEmailStart", status=429, email=recipient)
    code = re.search(r"\d{6}", sent[-1])[0]
    api("resetEmail", status=400, ticket=key, code="xxxxxx", password=PW)
    new = "New-local-secret"
    api("resetEmail", ticket=key, code=code, password=new)
    assert not api(token=token)["user"]
    api("resetEmail", status=400, ticket=key, code=code, password=PW)
    api("reset", status=400, username="Member", password=PW, code=member["recovery"])
    api("login", status=401, username="Member", password=PW)
    assert api("login", username=recipient, password=new)["token"]
    api("mailRemove", root, current=PW)
    assert not api()["mail"] and secret not in memory_keyring.store.values()


def test_recovery_email_expiry_attempt_limit_and_address_change(api, monkeypatch):
    sent = []
    monkeypatch.setenv("AURA_SMTP_HOST", "local.invalid")
    monkeypatch.setenv("AURA_SMTP_FROM", "mail@example.org")
    monkeypatch.setattr(route, "send_mail", lambda a, s, body: sent.append(body))
    address = "user@example.org"
    token = register(api, "User", email=address)["token"]

    def last_code():
        return re.search(r"\d{6}", sent[-1])[0]

    ticket = api("emailStart", token)["ticket"]
    api("verifyEmail", token, ticket=ticket, code=last_code())
    start = route.now()
    key = api("resetEmailStart", email=address)["ticket"]
    for _ in range(5):
        api("resetEmail", status=400, ticket=key, code="xxxxxx", password=PW)
    api("resetEmail", status=429, ticket=key, code=last_code(), password=PW)
    monkeypatch.setattr(route, "now", lambda: start + 700)
    key = api("resetEmailStart", email=address)["ticket"]
    monkeypatch.setattr(route, "now", lambda: start + 1400)
    api("resetEmail", status=400, ticket=key, code=last_code(), password=PW)
    key = api("resetEmailStart", email=address)["ticket"]
    api("email", token, current=PW, email="changed@example.org")
    api("resetEmail", status=400, ticket=key, code=last_code(), password=PW)
    assert api(token=token)["user"]


def test_upgrade_existing_account_permissions(app_env):
    settings = db.get_settings()
    settings.ensure_dirs()
    config = Config(str(db.BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(db.BACKEND_DIR / "migrations"))
    config.set_main_option("sqlalchemy.url", db.sync_url(settings.db_path))
    command.upgrade(config, "0008")
    with sqlite3.connect(settings.db_path) as connection:
        connection.execute("""INSERT INTO accounts(id, username,nickname,role,password,created,disabled)
            VALUES ('legacy','Local','Local','Member','fixture',1,1)""")
        connection.execute(
            "INSERT INTO conversations(id,title,mode,created_at,updated_at,pinned,model_name) VALUES ('old','old','chat',1,1,0,'')"
        )
    db.migrate(settings)
    db.migrate(settings)
    with route.database() as connection:
        row = route.user(connection, "legacy")
        assert (
            row["username"] == "Local"
            and route.control.restriction(connection, row)["state"] == "disabled"
        )
        assert (
            connection.execute(
                "SELECT title FROM conversations WHERE id='old'"
            ).fetchone()[0]
            == "old"
        )
