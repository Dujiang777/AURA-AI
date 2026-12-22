"""End-to-end gateway tests use the project's isolated database and local HTTP transport."""

import json
import sqlite3
import time

import pytest

from app.core.config import get_settings
from tests.test_debate import make_provider
from tests.test_tasks import (
    SIMPLE_ANALYZE,
    create_task,
    make_plan,
    push_complex_run,
    wait_task,
)

T = "/api/v1/tower"
SECRET = "sk-tower-secret-only-for-tests"


def model(client, headers):
    return make_provider(
        client,
        headers,
        name="Model A",
        model="tower-a",
        key=SECRET,
        pricing={"currency": "CNY", "input_per_mtok": 3, "output_per_mtok": 10},
    )


def snapshot(client, h):
    r = client.get(T + "/snapshot", headers=h)
    assert r.status_code == 200, r.text
    return r.json()


def action(client, h, task, cmd, mode="task"):
    r = client.post(
        T + "/action",
        headers=h,
        json={"task_id": task, "mode": mode, "action": cmd, "confirm": True},
    )
    assert r.status_code == 200, r.text
    return r.json()


def test_meter_budget_events_and_tools(client, auth_headers, memory_keyring, fake_llm):
    h = auth_headers
    p = model(client, h)
    state = snapshot(client, h)
    assert state["counts"]["running"] == 0 and state["counts"]["agents"] == 6
    assert client.get(T + "/stream").status_code == 401
    assert client.post(T + "/clear", headers=h, json={"through": 99}).status_code == 422
    fake_llm.push(["reply"], usage=(11, 7))
    url = "/api/v1/providers/" + p["id"] + "/test"
    assert client.post(url, headers=h, json={}).json()["ok"]
    s = snapshot(client, h)
    assert s["today"]["tokens"] == 18
    assert s["today"]["estimated"]["CNY"] == pytest.approx(103 / 1e6)
    assert s["models"][0]["probe"]["status"] == "completed"
    assert s["models"][0]["successes"] == 1
    for group in ("model", "provider", "agent", "project", "task", "day"):
        data = client.get(T + "/usage?group=" + group, headers=h).json()
        assert data["items"][0]["tokens"] == 18
    r = client.post(
        T + "/budgets",
        headers=h,
        json={"scope": "daily", "token_limit": 18, "confirm": True},
    )
    assert r.status_code == 200, r.text
    assert client.post(url, headers=h, json={}).json()["code"] == "budget_exhausted"
    assert len(fake_llm.requests) == 1
    assert snapshot(client, h)["budgets"][0]["state"] == "blocked"
    client.post(
        T + "/budgets/" + r.json()["id"] + "/remove", headers=h, json={"confirm": True}
    )
    assert client.post(
        T + "/model",
        headers=h,
        json={
            "provider_id": p["id"],
            "model_id": "tower-a",
            "disabled": True,
            "confirm": True,
        },
    ).is_success
    assert client.post(url, headers=h, json={}).json()["code"] == "model_disabled"
    assert len(fake_llm.requests) == 1
    res = client.post(
        "/api/v1/tools/execute",
        headers=h,
        json={
            "tool": "write_file",
            "args": {"path": "note.md", "content": "SENSITIVE_BODY"},
        },
    )
    assert res.json()["ok"]
    events = client.get(T + "/events?after=" + str(state["cursor"]), headers=h).json()[
        "events"
    ]
    kinds = [r["event_type"] for r in events]
    for name in [
        "model.request",
        "model.streaming",
        "model.response",
        "model.blocked",
        "tool.started",
        "tool.done",
    ]:
        assert name in kinds
    assert kinds.index("tool.started") < kinds.index("tool.done")
    with sqlite3.connect(get_settings().db_path) as db:
        log = str(db.execute("select * from execution_events").fetchall())
        assert SECRET not in log and "SENSITIVE_BODY" not in log
    old = snapshot(client, h)["cursor"]
    assert client.post(
        T + "/clear", headers=h, json={"through": old, "confirm": True}
    ).json()["count"]
    after = snapshot(client, h)
    assert after["cursor"] > old and after["today"]["tokens"] == 18


def test_live_multi_agent_and_approval(client, auth_headers, memory_keyring, fake_llm):
    h = auth_headers
    model(client, h)
    push_complex_run(fake_llm)
    uid = create_task(client, h, "目标 password=PRIVATE123")["task"]["id"]
    wait_task(client, h, uid, {"awaiting_approval"})
    s = snapshot(client, h)
    assert s["counts"]["waiting"] == 1 and s["approvals"]
    assert "PRIVATE123" not in json.dumps(s)
    assert s["today"]["calls"] == 8
    assert len([a for a in s["agents"] if a.get("task_id") == uid]) >= 4
    detail = client.get(T + "/detail?task=" + uid, headers=h).json()
    assert detail["output"] and detail["calls"][0]["pricing"]["source"] in (
        "model",
        "provider",
    )
    assert (
        client.post(
            T + "/action",
            headers=h,
            json={"mode": "task", "task_id": uid, "action": "resume", "confirm": True},
        ).status_code
        == 409
    )


def test_pause_resume_failure_retry_cancel(
    client, auth_headers, memory_keyring, fake_llm
):
    h = auth_headers
    model(client, h)
    fake_llm.push([SIMPLE_ANALYZE], delay=0.55)
    fake_llm.push([make_plan()])
    uid = create_task(client, h, "pause")["task"]["id"]
    for _ in range(100):
        if fake_llm.requests:
            break
        time.sleep(0.02)
    assert snapshot(client, h)["counts"]["running_agents"] == 1
    action(client, h, uid, "pause")
    wait_task(client, h, uid, {"paused"})
    assert len(fake_llm.requests) == 1
    action(client, h, uid, "resume")
    wait_task(client, h, uid, {"awaiting_approval"})
    fake_llm.push([], status=429)
    failed = create_task(client, h, "failure")["task"]["id"]
    wait_task(client, h, failed, {"failed"})
    assert any(e["code"] == "rate_limited" for e in snapshot(client, h)["errors"])
    fake_llm.push([SIMPLE_ANALYZE], delay=3)
    action(client, h, failed, "retry")
    wait_task(client, h, failed, {"analyzing"})
    action(client, h, failed, "terminate")
    wait_task(client, h, failed, {"cancelled"})
    assert snapshot(client, h)["counts"]["running"] == 0


def test_tower_account_permissions(client, auth_headers, memory_keyring):
    def register(name):
        r = client.post(
            "/api/v1/account/register",
            headers=auth_headers,
            json={"username": name, "password": "Password!123", "agree": True},
        )
        return dict(auth_headers, **{"X-Aura-Session": r.json()["token"]})

    admin = register("Owner")
    member = register("Reader")
    assert snapshot(client, admin)["control"]
    for headers in (auth_headers, member):
        for uri in ("snapshot", "detail", "events", "stream", "usage"):
            assert client.get(T + "/" + uri, headers=headers).status_code == 403
        for uri in ("model", "action", "budgets", "clear"):
            assert (
                client.post(
                    T + "/" + uri, headers=headers, json={"confirm": True}
                ).status_code
                == 403
            )


def test_selective_termination_of_participant(
    client, auth_headers, memory_keyring, fake_llm
):
    from tests.test_debate import create_debate, participants_of, wait_status

    h = auth_headers
    a = model(client, h)
    b = make_provider(client, h, name="Model B", model="tower-b")
    for name in ("tower-a", "tower-b"):
        fake_llm.push(["ok"], match_model=name, delay=4)
    task = create_debate(client, h, "independent", participants_of(a, b), rounds=1)[
        "session"
    ]["id"]
    for _ in range(100):
        snap = snapshot(client, h)
        if len(snap["calls"]) == 2:
            break
        time.sleep(0.02)
    assert snap["counts"]["running_agents"] == 2
    actor = next(c["agent_id"] for c in snap["calls"] if c["model_id"] == "tower-a")
    r = client.post(
        T + "/action",
        headers=h,
        json={
            "task_id": task,
            "agent_id": actor,
            "mode": "debate",
            "action": "terminate",
            "confirm": True,
        },
    )
    assert r.status_code == 200, r.text
    for _ in range(100):
        live = snapshot(client, h)
        if len(live["calls"]) == 1:
            break
        time.sleep(0.02)
    assert [c["model_id"] for c in live["calls"]] == ["tower-b"]
    assert live["counts"]["running_agents"] == 1
    action(client, h, task, "cancel", "debate")
    wait_status(client, h, task, {"cancelled"})


def test_pricing_unavailable_and_model_limits(
    client, auth_headers, memory_keyring, fake_llm
):
    h = auth_headers
    p = model(client, h)
    other = make_provider(client, h, name="Unknown price", model="tower-b")

    def probe(provider):
        return client.post(
            "/api/v1/providers/" + provider["id"] + "/test", headers=h, json={}
        ).json()

    rule = {
        "scope": "model",
        "target": "tower-a",
        "provider_id": p["id"],
        "cost_limit": 0.000103,
        "confirm": True,
    }
    assert client.post(T + "/budgets", headers=h, json=rule).is_success
    fake_llm.push(["reply"], usage=(11, 7))
    assert probe(p)["ok"]
    assert probe(p)["code"] == "budget_exhausted"
    fake_llm.push(["reply"], usage=(2, 1))
    assert probe(other)["ok"]
    assert snapshot(client, h)["today"]["unknown"] == 1
    assert client.post(
        T + "/budgets",
        headers=h,
        json={"scope": "monthly", "cost_limit": 1, "confirm": True},
    ).is_success
    assert probe(other)["code"] == "unpriced_budget"
    assert len(fake_llm.requests) == 2


def test_workflow_controls_and_output(client, auth_headers, memory_keyring, fake_llm):
    from tests.test_phase7 import wait_run

    h = auth_headers
    model(client, h)
    flows = client.get("/api/v1/workflows", headers=h).json()["workflows"]
    flow = next(f for f in flows if f["name"] == "研究 → 初稿 → 评审")
    for text in ["facts", "draft", "<think>HIDDEN</think>Review passed"]:
        fake_llm.push([text], usage=(12, 4), delay=0.35 if text == "facts" else 0)
    run = client.post(
        f"/api/v1/workflows/{flow['id']}/runs", headers=h, json={"goal": "local test"}
    ).json()["run"]
    task = run["id"]
    for _ in range(100):
        if fake_llm.requests:
            break
        time.sleep(0.02)
    action(client, h, task, "pause", "workflow")
    for _ in range(100):
        job = snapshot(client, h)["tasks"][0]
        if job["status"] == "paused":
            break
        time.sleep(0.02)
    assert job["status"] == "paused" and job["step"] and len(fake_llm.requests) == 1
    action(client, h, task, "resume", "workflow")
    assert wait_run(client, h, task)["status"] == "completed"
    data = snapshot(client, h)
    assert data["tasks"][0]["done"] == 3 and data["today"]["tokens"] == 48
    assert "HIDDEN" not in str(data)
    assert (
        client.get(T + "/detail?task=" + task, headers=h).json()["output"]
        == "Review passed"
    )


def test_optional_runtime_channel(client, auth_headers):
    from app.tower.bus import emit_extension

    assert not snapshot(client, auth_headers)["health"]["extensions"]
    for runtime in ("computer_use", "skill"):
        client.portal.call(emit_extension, runtime, "ready")
        client.portal.call(emit_extension, runtime, "running")
        client.portal.call(emit_extension, runtime, "completed")
        data = snapshot(client, auth_headers)
        assert data["health"]["extensions"][runtime]["status"] == "completed"
        assert data["events"][0]["event_type"] == runtime + ".completed"
    with pytest.raises(ValueError):
        client.portal.call(emit_extension, "unsupported", "ready")
