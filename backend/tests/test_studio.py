import json
import time

import pytest

from tests.test_debate import (
    conclusion_json,
    create_debate,
    make_provider,
    participants_of,
    wait_status,
)

BASE = "/api/v1/studio"


def dispatch(c, target, scope="shared", headers=None):
    profile = {
        "name": "June",
        "role": "editor",
        "target": target,
        "instructions": "prepare a checklist",
    }
    key = c.post(
        BASE + "/staff", headers=headers, json={"scope": scope, "profile": profile}
    ).json()["id"]
    employee = c.get(BASE, headers=headers).json()["employees"][0]
    return {
        "scope": scope,
        "staff": key,
        "updated": employee["updated"],
        "prompt": "check facts",
    }


def test_relay(desk, fake_llm):
    c, t, _ = desk
    url = BASE + "/jobs"
    body = dispatch(c, t[0])
    fake_llm.push(["answer"])
    fake_llm.push(["alternative"])
    key = c.post(
        url, json={"targets": t, "scope": "shared", "prompt": "写一段文案"}
    ).json()["id"]
    source = wait(c, key)
    relay = {
        "kind": "arena",
        "id": key,
        "seat": 1,
        "receipt": "a" * 32,
        "excerpt": source["items"][1]["answer"],
    }
    order = {**body, "relay": relay}
    assert c.post(url, json=order).status_code == 409
    assert c.post(f"{url}/{key}/score", json={"scores": [1, 5]}).is_success
    assert c.get(BASE).json()["categories"]["写作"][0]["score"] == 5
    for prompt, expected in [
        ("润色", True),
        ("Write a story", True),
        ("python", False),
    ]:
        choices = c.post(
            BASE + "/route", json={"prompt": prompt, "policy": "quality"}
        ).json()["choices"]
        assert ("写作个人评分" in str(choices)) == expected
    for invalid in [
        {"seat": 3},
        {"kind": "employee"},
        {"excerpt": "password=not-a-credential"},
    ]:
        assert c.post(
            url, json={**body, "relay": {**relay, **invalid}}
        ).status_code in (400, 409)
    fake_llm.push(["Deliverable"])
    child = c.post(url, json=order).json()["id"]
    assert c.post(url, json=order).json()["id"] == child
    assert wait(c, child)["source"]["id"] == key
    messages = fake_llm.requests[-1]["body"]["messages"]
    assert json.loads(messages[-1]["content"]) == {
        "assignment": "check facts",
        "reference": relay["excerpt"],
    }
    assert len(fake_llm.requests) == 3
    assert wait(c, key)["children"][0]["id"] == child
    query = url + "?kind=employee&q=DELIVER&state="
    assert c.get(query + "completed").json()["items"][0]["id"] == child
    assert c.get(query + "active").json()["items"] == []
    fake_llm.push(["final"])
    step = {
        **relay,
        "id": child,
        "kind": "employee",
        "seat": 0,
        "receipt": "b" * 32,
        "excerpt": "Deliverable",
    }
    final = c.post(url, json={**body, "relay": step}).json()["id"]
    assert wait(c, final)["source"]["id"] == child
    assert c.delete(url + "/" + key).is_success
    assert wait(c, child)["source"]["id"] is None
    assert wait(c, child)["source"]["excerpt"] == relay["excerpt"]


def test_real_elimination_changes_reviewer(desk, fake_llm, auth_headers):
    c, _, providers = desk
    providers.append(make_provider(c, auth_headers, name="Third", model="third"))
    for p, vote in zip(providers, ["P2", "P3", "P2"], strict=True):
        model = p["default_model"]
        fake_llm.push(["draft"], match_model=model)
        fake_llm.push(
            [json.dumps({"reviews": [], "opinions": [], "vote": vote})],
            match_model=model,
        )
        fake_llm.push([conclusion_json()], match_model=model)
    key = create_debate(
        c,
        auth_headers,
        "Discuss",
        participants_of(*providers),
        strategy="tournament",
        reviewer_index=0,
    )["session"]["id"]
    result = wait_status(c, auth_headers, key, {"completed", "failed"})
    assert result["session"]["status"] == "completed"
    assert result["session"]["options"]["tallies"][0]["out"] == ["P1"]
    assert fake_llm.requests[-1]["body"]["model"] == "sapphire"


def test_owner_isolation(desk, fake_llm):
    c, targets, _ = desk
    owners = []
    for name in ["Alice", "Bob"]:
        account = c.post(
            "/api/v1/account/register",
            json={"username": name, "password": "Example-082", "agree": True},
        )
        owners.append({"X-Aura-Session": account.json()["token"]})
    a, b = owners
    scope = c.get(BASE, headers=a).json()["scope"]
    fake_llm.push(["one"])
    fake_llm.push(["two"])
    key = c.post(
        BASE + "/jobs",
        headers=a,
        json={"targets": targets, "scope": scope, "prompt": "private"},
    ).json()["id"]
    assert c.get(BASE + "/jobs/" + key, headers=a).status_code == 200
    wait_status_url = BASE + "/jobs/" + key
    second = dispatch(c, targets[0], c.get(BASE, headers=b).json()["scope"], b)
    second["relay"] = {
        "kind": "arena",
        "id": key,
        "receipt": "c" * 32,
        "excerpt": "sample",
    }
    assert c.post(BASE + "/jobs", json=second, headers=b).status_code == 404
    assert c.get(wait_status_url, headers=a).json()["children"] == []
    for headers in [b, {}]:
        assert c.get(BASE + "/jobs/" + key, headers=headers).status_code == 404
        assert (
            c.post(BASE + "/jobs/" + key + "/cancel", headers=headers).status_code
            == 404
        )
        assert c.get(BASE + "/jobs?kind=arena", headers=headers).json()["items"] == []


def test_batch_uses_real_queue(desk, fake_llm):
    c, t, _ = desk
    payload = {
        "targets": t,
        "prompt": "first",
        "extra": ["second"],
        "scope": "shared",
        "blind": False,
    }
    for text in ["first", "first", "second", "second"]:
        fake_llm.push([text], delay=0.08)
    keys = c.post(BASE + "/jobs", json=payload).json()["ids"]
    assert len(keys) == 2
    assert wait(c, keys[1])["status"] == "completed"
    assert [r["body"]["messages"][-1]["content"] for r in fake_llm.requests] == [
        "first",
        "first",
        "second",
        "second",
    ]
    assert (
        c.post(BASE + "/jobs", json={**payload, "scope": "outdated"}).status_code == 409
    )
    assert (
        c.post(
            BASE + "/jobs", json={**payload, "prompt": "password=not-a-credential"}
        ).status_code
        == 400
    )
    assert c.post(BASE + "/jobs", json={**payload, "extra": [" "]}).status_code == 400


def test_blocked_model_and_endpoint_changes(desk, fake_llm):
    from app.tower import bus

    c, t, _ = desk
    with bus.connection(True) as db:
        db.execute(
            "UPDATE model_providers SET base_url='https://example.org/api' WHERE id=?",
            (t[1]["provider"],),
        )
    assert (
        c.post(
            BASE + "/jobs", json={"targets": t, "scope": "shared", "prompt": "hello"}
        ).status_code
        == 409
    )
    assert not c.post(
        BASE + "/route", json={"policy": "private", "prompt": "hello"}
    ).json()["choices"]
    with bus.connection(True) as db:
        db.execute(
            "UPDATE model_providers SET enabled=0 WHERE id=?", (t[1]["provider"],)
        )
    assert len(c.get(BASE).json()["models"]) == 1
    assert not fake_llm.requests


def test_blind_debate_labels(desk, fake_llm, auth_headers):
    c, targets, providers = desk
    for p in providers:
        for text in ("draft", '{"reviews":[],"opinions":[]}', conclusion_json()):
            fake_llm.push([text], match_model=p["default_model"])
    key = create_debate(
        c, auth_headers, "Discuss", participants_of(*providers), strategy="blind"
    )["session"]["id"]
    assert (
        wait_status(c, auth_headers, key, {"completed", "failed"})["session"]["status"]
        == "completed"
    )
    for call in fake_llm.requests:
        body = json.dumps(call["body"]["messages"])
        assert "sapphire" not in body and "ruby-coder" not in body
    order = dispatch(c, targets[0])
    order["relay"] = {
        "kind": "debate",
        "id": key,
        "receipt": "d" * 32,
        "excerpt": "confirmed summary",
    }
    fake_llm.push(["finished"], match_model=targets[0]["model"])
    child = c.post(BASE + "/jobs", json=order).json()["id"]
    assert wait(c, child)["source"]["id"] == key


@pytest.fixture()
def desk(client, auth_headers, memory_keyring, fake_llm):
    client.headers.update(auth_headers)
    a = make_provider(
        client,
        auth_headers,
        name="One",
        model="ruby-coder",
        pricing={"input_per_mtok": 1, "output_per_mtok": 2, "currency": "CNY"},
    )
    b = make_provider(
        client,
        auth_headers,
        name="Two",
        model="sapphire",
        base_url="http://127.0.0.1:30001/v1",
    )
    state = client.get(BASE).json()
    targets = [
        {k: m[k] for k in ("provider", "model", "endpoint")} for m in state["models"]
    ]
    return client, targets, [a, b]


def wait(c, key):
    for _ in range(200):
        row = c.get(f"{BASE}/jobs/{key}").json()
        if row["status"] not in {"running", "queued"}:
            return row
        time.sleep(0.03)
    raise AssertionError("timeout")


def test_route(desk, fake_llm):
    c, targets, _ = desk

    def route(policy, **opts):
        return c.post(
            BASE + "/route",
            json={"policy": policy, "prompt": "检查 python 代码", **opts},
        ).json()["choices"]

    assert route("quality")[0]["model"] == "ruby-coder"
    assert [m["model"] for m in route("private")] == ["sapphire"]
    assert not route("private", providers=[targets[0]["provider"]])
    assert len(route("cost")) == 1 and route("cost", currency="USD") == []
    assert not fake_llm.requests
    opts = {
        "provider_id": targets[1]["provider"],
        "model": "sapphire",
        "route_lock": "1" * 64,
    }
    assert c.post("/api/v1/conversations", json=opts).status_code >= 400
    opts["route_lock"] = targets[1]["endpoint"]
    assert c.post("/api/v1/conversations", json=opts).status_code == 201


def test_blind(desk, fake_llm):
    c, t, _ = desk
    req = {"targets": t, "prompt": "test", "scope": "shared"}
    assert (
        c.post(BASE + "/jobs", json={**req, "targets": [t[0], t[0]]}).status_code == 400
    )
    fake_llm.push(["alpha"], usage=(44, 55))
    fake_llm.push(["beta"], usage=(44, 55))
    key = c.post(BASE + "/jobs", json=req).json()["id"]
    data = wait(c, key)
    assert data["hidden"] and data["status"] == "completed"
    assert all("model" not in i and "provider" not in i for i in data["items"])
    assert (
        c.get(f"{BASE}/jobs/{key}", headers={"X-Aura-Session": "expired"}).status_code
        == 401
    )
    url = f"{BASE}/jobs/{key}/score"
    assert c.post(url, json={"scores": [6, 4]}).status_code == 400
    assert c.post(url, json={"scores": [5, 2]}).status_code == 200
    assert c.post(url, json={"scores": [4, 3]}).status_code == 409
    revealed = wait(c, key)
    assert (
        not revealed["hidden"] and revealed["items"][0]["metrics"]["completion"] == 55
    )
    assert c.get(BASE).json()["ranking"][0]["model"] == revealed["items"][0]["model"]
    assert c.delete(f"{BASE}/jobs/{key}").status_code == 200
    assert c.get(BASE).json()["ranking"] == []


def test_employee(desk, fake_llm):
    c, t, _ = desk
    profile = {
        "name": "Lin",
        "role": "editor",
        "target": t[0],
        "memory": "paperclips",
        "instructions": "only write text",
        "daily": 2,
    }
    create = {"profile": profile, "scope": "shared"}
    assert (
        c.post(
            BASE + "/staff",
            json={**create, "profile": {**profile, "skills": ["not-installed"]}},
        ).status_code
        == 409
    )
    emp = c.post(BASE + "/staff", json=create).json()["id"]
    updated = c.get(BASE).json()["employees"][0]["updated"]
    task = {"staff": emp, "updated": updated, "prompt": "job", "scope": "shared"}
    fake_llm.push(["ok"], delay=0.4)
    fake_llm.push(["ok2"])
    first = c.post(BASE + "/jobs", json=task).json()["id"]
    second = c.post(BASE + "/jobs", json=task).json()["id"]
    assert c.get(BASE + "/jobs/" + second).json()["status"] == "queued"
    assert c.post(BASE + "/jobs", json=task).status_code == 409
    assert wait(c, first)["items"][0]["answer"] == "ok"
    assert wait(c, second)["items"][0]["answer"] == "ok2"
    assert "paperclips" in fake_llm.requests[0]["body"]["messages"][0]["content"]
    assert c.delete(BASE + "/staff/" + emp).is_success
    assert c.get(BASE + "/jobs/" + first).status_code == 404


def test_debate_vote(desk, fake_llm, auth_headers):
    c, _, providers = desk
    for idx, p in enumerate(providers):
        model = p["default_model"]
        fake_llm.push(["Independent"], match_model=model, delay=0.35)
        fake_llm.push(
            [json.dumps({"reviews": [], "opinions": [], "vote": "P2"})],
            match_model=model,
        )
        fake_llm.push([conclusion_json()], match_model=model)
    key = create_debate(
        c, auth_headers, "proposal", participants_of(*providers), strategy="tournament"
    )["session"]["id"]
    url = "/api/v1/debates/" + key + "/intervene"
    assert c.post(url, json={"text": "focus-xyz"}).is_success
    result = wait_status(c, auth_headers, key, {"completed", "failed"})
    assert result["session"]["status"] == "completed"
    assert result["session"]["options"]["tallies"][0]["votes"] == {"P1": "P2"}
    assert "focus-xyz" in fake_llm.requests[-1]["body"]["messages"][-1]["content"]
    assert c.post(url, json={"text": "late"}).status_code == 409


def test_cancel_partial(desk, fake_llm):
    c, t, _ = desk
    payload = {"targets": t, "prompt": "test", "scope": "shared"}
    fake_llm.push(["fine"])
    fake_llm.push([], status=500)
    key = c.post(BASE + "/jobs", json=payload).json()["id"]
    assert wait(c, key)["status"] == "partial"
    fake_llm.push(["slow"], delay=4)
    fake_llm.push(["slow"], delay=4)
    key = c.post(BASE + "/jobs", json=payload).json()["id"]
    assert c.post(BASE + "/jobs/" + key + "/cancel").is_success
    assert wait(c, key)["status"] == "cancelled"
