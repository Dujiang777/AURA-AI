"""Exercise the skill lifecycle via FastAPI, a real SQLite file and offline model transport."""

import base64
import io
import json
import zipfile

from tests.test_phase7 import wait_run
from tests.test_tower import model, snapshot

S = "/api/v1/skills"


def post(c, h, endpoint, data, code=200):
    r = c.post(S + "/" + endpoint, json=data, headers=h)
    assert r.status_code == code, r.text[:360]
    return r.json()


def get(c, h, path=""):
    res = c.get(S + path, headers=h)
    assert res.is_success, res.text
    return res.json()


def install(c, h, p, **kw):
    review = post(c, h, "review", p)
    assert not review["issues"], review["issues"]
    post(
        c,
        h,
        "install",
        {"bundle": p, "digest": review["digest"], "confirm": True, **kw},
    )
    return review


def manage(c, h, name, action, **kw):
    post(c, h, "manage", {"name": name, "action": action, "confirm": True, **kw})


def custom(name="demo"):
    return {
        "name": name,
        "title": "Notes",
        "description": "Review staff notes",
        "instructions": "Write one paragraph.",
    }


def test_market_run_export_and_compare(client, auth_headers, memory_keyring, fake_llm):
    c, h = client, auth_headers
    model(c, h)
    catalog = get(c, h)["catalog"]
    for p in catalog:
        install(c, h, p)
    for p in catalog[:5]:
        fake_llm.push(["Summary\nResults | Ready\nNext | Share"], usage=(11, 7))
        res = post(
            c, h, "run", {"steps": [{"name": p["name"]}], "input": {}, "case": 0}
        )
        step = res["steps"][0]
        assert (
            res["usage"][0]["prompt"] == 11
            and res["usage"][0]["cost_source"] == "estimated"
        )
        if p["artifact"]:
            raw = base64.b64decode(step["file"]["base64"])
            if p["artifact"] == "html":
                assert b"<h1>Summary" in raw
            else:
                assert zipfile.is_zipfile(io.BytesIO(raw))
        if p["analysis"] == "data":
            assert "450" in step["output"]["text"]
        if p["analysis"] == "python":
            assert "分母" in step["output"]["text"]
        exported = get(c, h, "/export?name=" + p["name"])
        assert post(c, h, "import", {"zip": exported["base64"]})["bundles"] == [p]
    for i in range(4):
        fake_llm.push([f"analysis {i}"], usage=(3, 4))
    names = ["market-research", "data-analysis", "document-writer", "quality-check"]
    chain = post(
        c,
        h,
        "run",
        {"input": {"text": "market"}, "steps": [{"name": k} for k in names]},
    )
    assert len(chain["steps"]) == 4 and len(chain["usage"]) == 4
    assert "analysis 2" in str(fake_llm.requests[-1])
    assert chain["steps"][2]["file"]["filename"].endswith(".docx")
    assert snapshot(c, h)["health"]["extensions"]["skill"]["status"] == "completed"
    assert any(e["event_type"] == "skill.completed" for e in snapshot(c, h)["events"])
    assert len(get(c, h)["logs"]) == 9
    updated = {**catalog[0], "version": "1.1.0", "instructions": "New review"}
    review = install(c, h, updated)
    assert review["previous"] == "1.0.0" and any(
        x["file"] == "SKILL.md" for x in review["changes"]
    )
    fake_llm.push(["older"])
    post(
        c,
        h,
        "run",
        {
            "input": {"text": "print(1)"},
            "steps": [{"name": "python-review", "version": "1.0.0"}],
        },
    )
    assert get(c, h, "/version?name=python-review&version=1.0.0") == catalog[0]
    manage(c, h, "python-review", "disable")
    post(
        c,
        h,
        "run",
        {"steps": [{"name": "python-review"}], "input": {"text": "demo"}},
        409,
    )
    manage(c, h, "python-review", "enable")
    manage(c, h, "python-review", "uninstall")
    assert not any(p["name"] == "python-review" for p in get(c, h)["installed"])


def test_generator_workflow_validation(client, auth_headers, memory_keyring, fake_llm):
    c, h = client, auth_headers
    model(c, h)
    p = {
        **custom(),
        "workflow": ["整理", "复核"],
        "tests": [{"input": {"text": "test"}}],
        "transform": ["upper", "unique-lines"],
    }
    fake_llm.push([json.dumps(p)])
    generated = post(c, h, "generate", {"prompt": "review notes"})["bundle"]
    assert not get(c, h)["installed"]
    fake_llm.push(["ok\nok"])
    result = post(c, h, "run", {"draft": generated, "input": {"text": "text"}})
    assert result["steps"][0]["output"]["text"] == "OK"
    install(c, h, generated)
    wf = c.post(
        "/api/v1/workflows",
        headers=h,
        json={
            "name": "review",
            "steps": [
                {"name": "notes", "prompt": "{goal}", "key": "one", "skill": "demo"}
            ],
        },
    ).json()["workflow"]
    fake_llm.push(["proof"])
    r = c.post(
        "/api/v1/workflows/" + wf["id"] + "/runs", headers=h, json={"goal": "test"}
    )
    assert wait_run(c, h, r.json()["run"]["id"])["steps"][0]["output"] == "PROOF"
    assert get(c, h)["logs"][0]["mode"] == "workflow"
    post(c, h, "run", {"steps": [{"name": "demo"}], "input": {"no": "text"}}, 422)
    fake_llm.push(["invalid"])
    post(
        c,
        h,
        "run",
        {
            "draft": {
                **custom(),
                "output_schema": {"type": "object", "required": ["score"]},
            },
            "input": {"text": "test"},
        },
        422,
    )
    assert get(c, h)["logs"][0]["status"] == "failed"


def test_import_approval_permissions_and_safety(
    client, auth_headers, memory_keyring, fake_llm
):
    c, h = client, auth_headers
    model(c, h)
    doc = "---\nname: demo\ndescription: Review staff notes\nallowed-tools: Bash(*)\n---\n\nReview."
    files = {"demo/SKILL.md": doc, "demo/references/context.md": "sample"}
    p = post(c, h, "import", {"files": files})["bundles"][0]
    assert not p["permissions"] and p["resources"]
    assert post(c, h, "import", {"json": custom()})["bundles"][0]["title"] == "Notes"
    for bad in [
        "demo/scripts/test.py",
        "demo/../evil",
        "demo/secret.exe",
        "C:/unsafe",
        "demo/.env",
    ]:
        post(c, h, "import", {"files": {**files, bad: "content"}}, 400)
    post(c, h, "import", {"zip": "invalid"}, 400)
    post(c, h, "review", {**custom(), "tools": ["run_command"]}, 400)
    post(
        c,
        h,
        "review",
        {**custom(), "input_schema": {"type": "object", "$ref": "https://example.org"}},
        400,
    )
    review = post(c, h, "review", p)
    body = {"digest": review["digest"], "bundle": p}
    post(c, h, "install", body, 422)
    post(c, h, "install", {**body, "bundle": custom(), "confirm": True}, 409)
    post(c, h, "install", {**body, "grants": ["mcp"], "confirm": True}, 403)
    p.update(tools=["list_dir"], permissions=["workspace.read"])
    install(c, h, p)
    data = {
        "input": {"text": "notes"},
        "steps": [{"name": "demo"}],
        "tool": "list_dir",
        "arguments": {"path": "."},
    }
    post(c, h, "run", data, 403)
    assert not fake_llm.requests
    manage(c, h, "demo", "configure", settings={"grants": ["workspace.read"]})
    fake_llm.push(["ok"])
    post(c, h, "run", data)
    assert any(
        t["tool_name"] == "list_dir" and t["status"] == "done"
        for t in snapshot(c, h)["tools"]
    )
    post(c, h, "run", {**data, "tool": "read_file"}, 403)
    install(c, h, {**custom("extra"), "dependencies": ["demo>=1.0"]})
    post(c, h, "manage", {"name": "demo", "action": "uninstall", "confirm": True}, 409)
    assert (
        len(
            post(c, h, "import", {"zip": get(c, h, "/export?custom=true")["base64"]})[
                "bundles"
            ]
        )
        == 2
    )
    assert c.get(S).status_code == 401


def test_real_local_mcp_requires_separate_approval(
    client, auth_headers, memory_keyring, fake_llm
):
    from tests.test_mcp import _create_and_test

    c, h = client, auth_headers
    model(c, h)
    server = _create_and_test(c, h)
    tool = "mcp:" + server["id"] + "/echo"
    p = {**custom(), "tools": [tool], "permissions": ["mcp"]}
    install(c, h, p, grants=["mcp"])
    req = {
        "input": {"text": "notes"},
        "steps": [{"name": "demo"}],
        "tool": tool,
        "arguments": {"text": "check 42"},
    }
    pending = post(c, h, "run", req)["pending"]
    assert not fake_llm.requests
    assert (
        c.post(
            "/api/v1/tools/approvals/" + pending + "/decide",
            headers=h,
            json={"decision": "approve"},
        ).status_code
        == 409
    )
    post(c, h, "run", {**req, "approve": pending, "arguments": {"text": "other"}}, 409)
    fake_llm.push(["done"])
    post(c, h, "run", {**req, "approve": pending})
    assert "check 42" in str(fake_llm.requests[0])
    post(c, h, "run", {**req, "approve": pending}, 409)
    old = post(c, h, "run", req)["pending"]
    manage(c, h, "demo", "disable")
    assert (
        c.get("/api/v1/tools/approvals/" + old, headers=h).json()["status"] == "expired"
    )


def test_opt_in_context_roles_and_limits(
    client, auth_headers, memory_keyring, fake_llm
):
    from tests.test_conversations import new_conv, send
    from tests.test_debate import (
        conclusion_json,
        create_debate,
        participants_of,
        plan_a,
        wait_status,
    )
    from tests.test_tasks import SIMPLE_ANALYZE, create_task, make_plan, wait_task

    c, h = client, auth_headers
    provider = model(c, h)
    p = {**custom(), "keywords": ["staff"], "instructions": "Focus on the audience."}
    install(c, h, p)
    chat = new_conv(c, h)["id"]
    fake_llm.push(["first"])
    send(c, h, chat, "staff notes")
    assert not get(c, h)["logs"]
    manage(c, h, "demo", "configure", settings={"modes": ["chat", "task", "debate"]})
    fake_llm.push(["second"])
    send(c, h, chat, "staff memo")
    assert "Focus on the audience." in str(fake_llm.requests[-1])
    fake_llm.push([SIMPLE_ANALYZE])
    fake_llm.push([make_plan()])
    task = create_task(c, h, "review staff")["task"]["id"]
    wait_task(c, h, task, {"awaiting_approval"})
    fake_llm.push([plan_a()])
    fake_llm.push([conclusion_json()])
    discussion = create_debate(c, h, "staff", participants_of(provider), rounds=1)
    wait_status(c, h, discussion["session"]["id"], {"completed"})
    assert {"task", "chat", "debate"} <= {r["mode"] for r in get(c, h)["logs"]}
    manage(c, h, "demo", "configure", settings={"agents": ["analyst"]})
    post(
        c,
        h,
        "run",
        {"steps": [{"name": "demo"}], "agent": "planner", "input": {"text": "staff"}},
        403,
    )
    fake_llm.push(["analysis"])
    res = post(c, h, "run", {"input": {"text": "staff"}, "agent": "analyst"})
    assert res["steps"][0]["name"] == "demo"
    assert c.post(
        "/api/v1/tower/budgets",
        headers=h,
        json={"scope": "daily", "token_limit": 1, "confirm": True},
    ).is_success
    before = len(fake_llm.requests)
    post(c, h, "run", {"input": {"text": "staff"}, "agent": "analyst"}, 409)
    assert len(fake_llm.requests) == before


def test_xlsx_and_incomplete_generation(client, auth_headers, memory_keyring, fake_llm):
    from openpyxl import Workbook, load_workbook

    c, h = client, auth_headers
    model(c, h)
    fake_llm.push(['{"name":"partial'])
    draft = post(c, h, "generate", {"prompt": "Excel 数据分析"})
    assert draft["issue"] and draft["bundle"]["artifact"] == "xlsx"
    book = Workbook()
    book.active.append(["Count"])
    book.active.append([10])
    book.active.append([23])
    stream = io.BytesIO()
    book.save(stream)
    fake_llm.push(["=1+2"])
    result = post(
        c,
        h,
        "run",
        {
            "draft": draft["bundle"],
            "input": {"text": "统计"},
            "workbook": base64.b64encode(stream.getvalue()).decode(),
        },
    )
    step = result["steps"][0]
    assert "合计 33" in step["output"]["text"]
    sheet = load_workbook(io.BytesIO(base64.b64decode(step["file"]["base64"]))).active
    assert all(cell.data_type != "f" for cell in sheet["A"])
