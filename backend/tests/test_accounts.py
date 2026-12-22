import pyotp


def test_password_length_limits(client, auth_headers, memory_keyring):
    def register(password):
        return client.post(
            "/api/v1/account/register",
            headers=auth_headers,
            json={"username": "boundary", "password": password, "agree": True},
        )

    for invalid in ("Aa1!xyz", " " * 8, "x" * 129):
        assert register(invalid).status_code == 400
    created = register("Aa1!xyzz")
    assert created.status_code == 200
    assert created.json()["user"]["role"] == "Super Admin"
    login = client.post(
        "/api/v1/account/login",
        headers=auth_headers,
        json={"username": "boundary", "password": "Aa1!xyzz"},
    )
    assert login.status_code == 200


def test_account_flow(client, auth_headers, memory_keyring, monkeypatch):
    api = "/api/v1/account"
    original = auth_headers.copy()

    def post(action, status=200, **body):
        r = client.post(api + "/" + action, json=body, headers=auth_headers)
        assert r.status_code == status, r.text
        return r.json()

    def state():
        return client.get(api, headers=auth_headers).json()

    pw = "local-test-password-42"
    assert state()["first"]
    result = post("register", username="owner", password=pw, agree=True)
    auth_headers["X-Aura-Session"] = result["token"]
    admin = auth_headers.copy()
    assert state()["user"]["role"] == "Super Admin"
    post("delete", 409, current=pw)
    post("saveRole", name="Editor", permissions="teams")
    post("group", kind="团队", name="Team")
    gid = state()["groups"][0]["id"]
    invite = post("invite", gid=gid)["invite"]
    project = client.post(
        "/api/v1/projects", headers=admin, json={"name": "Demo", "goal": "test"}
    ).json()
    pid = project.get("project", project)["id"]
    post("project", id=pid, gid=gid)
    assert client.get("/api/v1/projects/" + pid, headers=original).status_code == 403
    post("logout")
    assert not state()["user"]
    res = post("register", username="viewer", password=pw, agree=True)
    auth_headers["X-Aura-Session"] = res["token"]
    assert not state()["permissions"]
    post("createUser", 403, username="test", role="Super Admin", password=pw)
    post("project", 403, id=pid)
    post("join", code=invite)
    assert (
        client.get("/api/v1/projects/" + pid, headers=auth_headers).status_code == 200
    )
    post("join", 400, code=invite)
    post("email", current=pw, email="test@example.com")
    sent = []
    monkeypatch.setattr(
        "app.api.routes.accounts.send_mail", lambda a, s, t: sent.append(t)
    )
    t = post("emailStart")["ticket"]
    post("verifyEmail", ticket=t, code=sent[0].split()[1][:6])
    assert state()["user"]["verified"]
    post("logout")
    post("login", 401, username="viewer", password="wrong")
    post("reset", username="viewer", code=res["recovery"], password=pw)
    post("reset", 400, username="viewer", code=res["recovery"], password=pw)
    auth_headers["X-Aura-Session"] = post(
        "login", username="test@example.com", password=pw
    )["token"]
    setup = post("mfaStart", current=pw)
    otp = pyotp.TOTP(setup["seed"])
    post("mfaEnable", ticket=setup["ticket"], code=otp.now())
    t = post("login", username="viewer", password=pw)["ticket"]
    post("mfa", 400, ticket=t, code=otp.now())
    import time

    future = int(time.time()) + 31
    monkeypatch.setattr("app.api.routes.accounts.now", lambda: future)
    other = post("mfa", ticket=t, code=otp.at(future))["token"]
    post("mfa", 400, ticket=t, code=otp.at(future))
    assert len(state()["devices"]) == 2
    post("revoke", id="others")
    auth_headers["X-Aura-Session"] = other
    assert not state()["user"]
    auth_headers["X-Aura-Session"] = post("login", username="owner", password=pw)[
        "token"
    ]
    post("disableUser", id=res["user"]["id"])
    post("login", 401, username="viewer", password=pw)


def test_boundaries_and_credential_storage(client, auth_headers, memory_keyring):
    from app.api.routes.accounts import database

    path = "/api/v1/account"
    pw = "Independent-Account-Checks"

    def call(action, status=200, **payload):
        response = client.post(f"{path}/{action}", headers=auth_headers, json=payload)
        assert response.status_code == status
        return response.json()

    def me():
        return client.get(path, headers=auth_headers).json()

    call("createUser", 401)
    owner = call("register", username="root", password=pw, agree=True)
    auth_headers["X-Aura-Session"] = owner["token"]
    call("saveRole", name="People", permissions="users")
    call("createUser", username="staff", role="People", password=pw)
    call("saveRole", old="People", name="Personnel", permissions="users")
    call("deleteRole", 409, old="Personnel")
    staff = call("login", username="staff", password=pw)
    assert staff["user"]["role"] == "Personnel"
    auth_headers["X-Aura-Session"] = staff["token"]
    call("createUser", 403, username="newAdmin", role="Super Admin", password=pw)
    call("resetUser", 403, id=owner["user"]["id"], password=pw)
    call("saveRole", 403, name="All", permissions="roles")
    call("group", 403, name="A", kind="团队")
    call(
        "profile",
        nickname="Member A",
        username="staff",
        bio="Local",
        role="Super Admin",
    )
    assert me()["permissions"] == ["users"]
    with database() as db:
        assert all(
            row[0].startswith("$argon2id$")
            for row in db.execute("SELECT password FROM accounts")
        )
        stored = "".join(db.iterdump())
        for secret in [pw, owner["token"], owner["recovery"], staff["token"]]:
            assert secret not in stored
    call("password", current=pw, password="Some-Other-Password-99")
    assert me()["user"] is None
    call("login", 401, username="staff", password=pw)
    auth_headers["X-Aura-Session"] = owner["token"]
    call("deleteUser", id=staff["user"]["id"])
    call("deleteRole", old="Personnel")
    assert len(me()["users"]) == 1
