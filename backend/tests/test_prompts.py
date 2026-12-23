"""Real SQLite and HTTP. No model requests."""

import pytest

API = "/api/v1/prompts"
ACCOUNT = "/api/v1/account"


@pytest.fixture
def prompts(client, auth_headers):
    def call(action="", token="", status=200, **payload):
        headers = dict(auth_headers)
        if token:
            headers["X-Aura-Session"] = token
        if action:
            res = client.post(API + "/" + action, headers=headers, json=payload)
        else:
            res = client.get(API, headers=headers)
        assert res.status_code == status
        return res.json()

    return call


def test_crud_and_concurrent_edits(prompts):
    assert prompts() == {"scope": "shared", "custom": [], "stars": []}
    new = prompts("save", scope="shared", body="说明 {{主题}}", title="说明")
    item = new["custom"][0]
    assert item["id"] == new["id"]
    key = dict(id=item["id"], version=item["version"], scope="shared")
    star = prompts("star", **key, favorite=True)["custom"][0]
    assert star["favorite"]
    prompts("save", **key, title="旧", body="旧", status=409)
    prompts("delete", **key, status=409)
    key["version"] = star["version"]
    edit = prompts("save", **key, title="新", body="新内容")["custom"][0]
    assert edit["title"] == "新" and edit["body"] == "新内容" and edit["favorite"]
    key["version"] = edit["version"]
    assert prompts("delete", **key)["custom"] == []
    prompts("delete", **key, status=404)


def test_personal_libraries_and_revocation(client, auth_headers, prompts):
    guest = prompts("save", scope="shared", title="Guest", body="Guest")["custom"][0]
    tokens = []
    for name in ("Alice", "Bob"):
        res = client.post(
            ACCOUNT + "/register",
            headers=auth_headers,
            json={"username": name, "password": "Example-082", "agree": True},
        )
        tokens.append(res.json()["token"])
    a, b = tokens
    scope = prompts(token=a)["scope"]
    other = prompts(token=b)["scope"]
    assert scope != other and not prompts(token=a)["custom"]
    prompts("save", a, scope="shared", body="x", title="y", status=409)
    item = prompts("save", a, scope=scope, body="private", title="Private")["custom"][0]
    for actor, area in [(b, other), ("", "shared")]:
        prompts(
            "delete",
            actor,
            scope=area,
            id=item["id"],
            version=item["version"],
            status=404,
        )
        prompts(
            "star",
            actor,
            scope=area,
            id=item["id"],
            version=item["version"],
            favorite=True,
            status=404,
        )
    assert prompts()["custom"] == [guest]
    assert prompts(token=b)["custom"] == []
    client.post(
        ACCOUNT + "/logout", headers={**auth_headers, "X-Aura-Session": a}, json={}
    )
    prompts(token=a, status=401)
    prompts("save", a, scope="shared", body="x", title="x", status=401)


def test_builtin_favorites_and_limits(prompts):
    args = dict(id="base-brief", scope="shared")
    for _ in range(2):
        assert prompts("star", **args, favorite=True)["stars"] == ["base-brief"]
    assert prompts("star", **args, favorite=False)["stars"] == []
    prompts("save", **args, title="a", body="b", status=404)
    prompts("save", scope="shared", title="  ", body="text", status=400)
    prompts("save", scope="shared", title="title", body="x" * 8001, status=400)
    prompts("delete", scope="shared", status=400)
    prompts("star", **args, favorite="false", status=400)
