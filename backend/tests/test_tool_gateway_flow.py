"""阶段四集成：方案批准后经 Tool Gateway 执行；工具中心 API。"""

from __future__ import annotations

import json
import time

import pytest

API = "/api/v1/tasks"
PROVIDERS = "/api/v1/providers"
TOOLS = "/api/v1/tools"
KEY = "sk-task-test-key-123456"

SIMPLE_ANALYZE = json.dumps({"complexity": "simple", "reason": "单步", "focus": "", "seats": []}, ensure_ascii=False)


def _plan_with_tools() -> str:
    return json.dumps(
        {
            "summary": "写一份笔记",
            "steps": [
                {
                    "id": "s1",
                    "title": "写入笔记",
                    "detail": "在工作区创建 notes.md，内容为 hello",
                    "owner": "executor",
                    "depends_on": [],
                    "tools": ["write_files"],
                    "risk": "medium",
                },
            ],
            "deliverables": ["notes.md"],
            "risks": [],
            "required_permissions": ["write_files"],
            "open_disagreements": [],
        },
        ensure_ascii=False,
    )


@pytest.fixture()
def provider(client, auth_headers, memory_keyring):
    res = client.post(
        PROVIDERS,
        json={
            "name": "DeepSeek",
            "kind": "openai_compatible",
            "base_url": "https://api.deepseek.com/v1",
            "default_model": "deepseek-chat",
            "fallback_models": [],
            "api_key": KEY,
        },
        headers=auth_headers,
    )
    assert res.status_code == 201, res.text
    return res.json()


def wait_status(client, auth_headers, task_id: str, statuses: set[str], timeout: float = 12.0) -> dict:
    deadline = time.time() + timeout
    last = {}
    while time.time() < deadline:
        res = client.get(f"{API}/{task_id}", headers=auth_headers)
        last = res.json()
        if last["task"]["status"] in statuses:
            return last
        time.sleep(0.05)
    raise AssertionError(f"任务未进入 {statuses}，最后 {last.get('task', {}).get('status')}")


def test_tool_catalog_and_approvals_api(client, auth_headers):
    res = client.get(f"{TOOLS}/catalog", headers=auth_headers)
    assert res.status_code == 200
    body = res.json()
    names = {t["name"] for t in body["tools"]}
    assert "read_file" in names and "run_command" in names and "http_fetch" in names and "mcp_call" in names
    planned = {p["key"] for p in body["permissions"] if p.get("status") == "planned"}
    assert planned == {"browser"}
    assert "network" not in planned and "mcp" not in planned
    assert body["approval_ttl_minutes"] == 15

    res2 = client.get(f"{TOOLS}/approvals", headers=auth_headers)
    assert res2.status_code == 200
    res3 = client.get(f"{TOOLS}/calls", headers=auth_headers)
    assert res3.status_code == 200 and "items" in res3.json()

    # 未鉴权
    assert client.get(f"{TOOLS}/catalog").status_code == 401


def test_manual_execute_write_file_and_high_risk_approval(client, auth_headers):
    res = client.post(
        f"{TOOLS}/execute",
        json={"tool": "write_file", "args": {"path": "hello.md", "content": "# hi"}},
        headers=auth_headers,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["ok"] is True and body["needs_approval"] is False

    res2 = client.post(
        f"{TOOLS}/execute",
        json={"tool": "delete_file", "args": {"path": "hello.md"}},
        headers=auth_headers,
    )
    assert res2.status_code == 200
    body2 = res2.json()
    assert body2["needs_approval"] is True and body2["approval_id"]

    # 批准后继续
    dec = client.post(
        f"{TOOLS}/approvals/{body2['approval_id']}/decide",
        json={"decision": "approve", "note": "ok"},
        headers=auth_headers,
    )
    assert dec.status_code == 200
    assert dec.json()["approval"]["status"] == "approved"

    # 一次性：再次决策 409
    dec2 = client.post(
        f"{TOOLS}/approvals/{body2['approval_id']}/decide",
        json={"decision": "reject"},
        headers=auth_headers,
    )
    assert dec2.status_code == 409


def test_approve_task_runs_executor_through_gateway(client, auth_headers, provider, fake_llm):
    fake_llm.push([SIMPLE_ANALYZE])
    fake_llm.push([_plan_with_tools()])
    # 执行器：翻译步骤为工具调用
    fake_llm.push(
        [
            json.dumps(
                {
                    "calls": [{"tool": "write_file", "args": {"path": "notes.md", "content": "hello"}, "reason": "写笔记"}],
                    "done": True,
                    "note": "已写入",
                },
                ensure_ascii=False,
            )
        ]
    )

    created = client.post(API, json={"goal": "写一份笔记"}, headers=auth_headers).json()
    task_id = created["task"]["id"]
    wait_status(client, auth_headers, task_id, {"awaiting_approval"})

    res = client.post(f"{API}/{task_id}/approve", json={"decision": "approve"}, headers=auth_headers)
    assert res.status_code == 200, res.text

    final = wait_status(client, auth_headers, task_id, {"completed", "failed", "awaiting_tool_approval"}, timeout=15)
    status = final["task"]["status"]
    assert status == "completed", final["task"].get("error")

    execution = (final["task"].get("result") or {}).get("execution") or {}
    assert execution.get("status") == "completed"
    steps = execution.get("steps") or []
    assert steps and steps[0]["status"] == "completed"
    assert steps[0]["tool_calls"] and steps[0]["tool_calls"][0]["tool"] == "write_file"

    # 工具调用已审计
    calls = client.get(f"{TOOLS}/calls?task_id={task_id}", headers=auth_headers).json()
    assert calls["total"] >= 1
    assert any(c["tool_name"] == "write_file" and c["status"] == "done" for c in calls["items"])

    # 执行事件（与 test_tasks 相同的 SSE 解析）
    def parse_sse(text: str) -> list[dict]:
        events: list[dict] = []
        for block in text.strip().split("\n\n"):
            data_lines = [ln[5:].strip() for ln in block.splitlines() if ln.startswith("data:")]
            if data_lines:
                events.append(json.loads("\n".join(data_lines)))
        return events

    ev = client.get(f"{API}/{task_id}/events", params={"after": 0}, headers=auth_headers)
    events = parse_sse(ev.text)
    types = [e["type"] for e in events]
    assert events, f"SSE 为空 status={final['task']['status']} text_len={len(ev.text)}"
    assert "execution.started" in types or "execution.completed" in types or any(t.startswith("step.") or t.startswith("tool.") for t in types), types[:20]


def test_executor_skips_steps_without_tools(client, auth_headers, provider, fake_llm):
    plan = json.dumps(
        {
            "summary": "纯分析",
            "steps": [{"id": "s1", "title": "分析", "detail": "给出结论", "owner": "planner", "tools": [], "risk": "low"}],
            "deliverables": [],
            "risks": [],
            "required_permissions": [],
            "open_disagreements": [],
        },
        ensure_ascii=False,
    )
    fake_llm.push([SIMPLE_ANALYZE])
    fake_llm.push([plan])
    created = client.post(API, json={"goal": "分析问题"}, headers=auth_headers).json()
    task_id = created["task"]["id"]
    wait_status(client, auth_headers, task_id, {"awaiting_approval"})
    assert client.post(f"{API}/{task_id}/approve", json={"decision": "approve"}, headers=auth_headers).status_code == 200
    final = wait_status(client, auth_headers, task_id, {"completed", "failed"}, timeout=12)
    execution = (final["task"].get("result") or {}).get("execution") or {}
    steps = execution.get("steps") or []
    assert steps and steps[0]["status"] == "skipped"
    # 无工具步骤不再额外调用模型
    assert len(fake_llm.requests) == 2
