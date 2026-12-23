"""Panel data is derived from persisted activity, not an active browser tab."""

import json

import pytest
from app.api.routes.accounts import database

from tests.test_tasks import (
    SIMPLE_ANALYZE,
    create_task,
    make_plan,
    provider,  # noqa: F401 - pytest fixture
    wait_task,
)

PANEL = "/api/v1/task-panel"
TASKS = "/api/v1/tasks"
TOOLS = "/api/v1/tools/approvals"


@pytest.mark.usefixtures("provider")
def test_panel_approval_and_renewal(client, auth_headers, fake_llm):
    h = auth_headers
    assert client.get(PANEL).status_code == 401
    assert (
        client.get(
            PANEL + "/stream", headers={**h, "x-aura-session": "expired"}
        ).status_code
        == 401
    )
    initial = client.get(PANEL, headers=h).json()
    assert not initial["items"] and len(initial["agents"]) == 6
    assert set(initial["agents"][0]) == {"key", "name", "role"}
    fake_llm.push([SIMPLE_ANALYZE])
    fake_llm.push([make_plan("本地测试")])
    task = create_task(client, h, "计划 token=private-only")["task"]
    key = task["id"]
    path = f"{TASKS}/{key}"
    approval = wait_task(client, h, key, {"awaiting_approval"})["approval"]["id"]
    item = client.get(PANEL, headers=h).json()["items"][0]
    assert item["id"] == key and item["bucket"] == "waiting"
    assert "private-only" not in item["goal"] and "plan" not in item
    assert client.get(TOOLS, headers=h).json()["items"] == []
    assert (
        client.post(
            f"{TOOLS}/{approval}/decide", headers=h, json={"decision": "approve"}
        ).status_code
        == 409
    )
    first = client.get(path + "?after=0", headers=h).json()
    assert first["events"][0]["seq"] == 1 and not first["more"]
    cursor = first["events"][-1]["seq"]
    assert (
        client.post(
            path + "/approve", headers=h, json={"decision": "approve", "updated_at": 0}
        ).status_code
        == 409
    )
    assert (
        client.post(
            path + "/approve",
            headers=h,
            json={"decision": "reject", "approval_id": approval},
        ).status_code
        == 200
    )
    delta = client.get(path + f"?after={cursor}", headers=h).json()
    assert delta["events"][-1]["type"] == "task.rejected"
    assert all(e["seq"] > cursor for e in delta["events"])
    assert client.get(PANEL, headers=h).json()["items"][0]["bucket"] == "recent"


def test_panel_all_open_jobs_and_permissions(client, auth_headers):
    with database() as db:
        db.execute("""INSERT INTO projects(id,name,goal,description,workspace_dir,status,created_at,updated_at)
                      VALUES ('p','p','','','','active',1,1)""")
        db.execute("INSERT INTO account_groups(id,kind,name) VALUES ('g','团队','g')")
        db.execute("INSERT INTO project_access(project,gid) VALUES ('p','g')")
        db.execute("""INSERT INTO conversations (id,mode,title,project_id,model_name,pinned,created_at,updated_at)
                      VALUES ('secret','task','private','p','local',0,1,2)""")
        for i in range(12):
            db.execute(
                """INSERT INTO tasks(id,conversation_id,goal,complexity,status,cost,error,created_at,updated_at)
                        VALUES (?,?,?,'unknown',?,'{}','',?,?)""",
                (
                    str(i),
                    "secret" if i == 0 else None,
                    str(i),
                    ["discussing", "paused", "analyzing"][i] if i < 3 else "completed",
                    i,
                    i,
                ),
            )
    items = client.get(PANEL, headers=auth_headers).json()["items"]
    assert {i["id"] for i in items} == {"1", "2", "7", "8", "9", "10", "11"}
    assert (
        len(client.get(PANEL + "?watch=3", headers=auth_headers).json()["items"]) == 8
    )
    assert client.get(TASKS, headers=auth_headers).json()["total"] == 11
    for end in ("", "/events", "/tree"):
        assert client.get(TASKS + "/0" + end, headers=auth_headers).status_code == 404
    assert client.post(TASKS + "/0/pause", headers=auth_headers).status_code == 404


def test_rejected_tool_does_not_stay_pending(client, auth_headers):
    with database() as db:
        body = json.dumps(
            {
                "execution": {
                    "pending_approval_id": "a",
                    "steps": [{"status": "awaiting_approval"}],
                }
            }
        )
        db.execute(
            """INSERT INTO tasks(id,goal,complexity,status,result,cost,error,created_at,updated_at)
                      VALUES ('t','demo','unknown','awaiting_tool_approval',?,'{}','',1,1)""",
            (body,),
        )
        from app.storage.models import now_ms

        db.execute(
            """INSERT INTO approvals(id,task_id,tool_call_id,risk_level,action,target,reason,requested_by,
                      status,decided_by,decision_note,created_at,updated_at)
                      VALUES ('a','t','call','high','tool.test','','','executor','pending','','',?,1)""",
            (now_ms(),),
        )
    assert (
        client.post(
            TOOLS + "/a/decide", headers=auth_headers, json={"decision": "reject"}
        ).status_code
        == 200
    )
    item = client.get(PANEL, headers=auth_headers).json()["items"][0]
    assert item["status"] == "rejected" and item["bucket"] == "recent"


def test_panel_debate_workflow_and_cursor(client, auth_headers):
    with database() as db:
        db.execute("""INSERT INTO debate_sessions
          (id,goal,status,stage,round_no,rounds,options,cost,error,created_at,updated_at)
          VALUES ('d','compare','running','cross_review',2,3,'{}','{}','',1,2)""")
        db.execute("""INSERT INTO workflows(id,name,description,steps,builtin,created_at,updated_at)
                      VALUES ('w','test','','[]',0,1,1)""")
        db.execute("""INSERT INTO workflow_runs(id,workflow_id,goal,status,error,result,created_at,updated_at)
                      VALUES ('run','w','flow','running','','{}',1,2)""")
        for i, status in enumerate(("completed", "running")):
            db.execute(
                """INSERT INTO workflow_run_steps
              (id,run_id,step_key,ordinal,name,agent_key,status,output,error,prompt)
              VALUES (?,'run',?,?,'stage','planner',?,'hidden','','')""",
                (str(i), str(i), i, status),
            )
        db.execute("""INSERT INTO tasks(id,goal,complexity,status,cost,error,created_at,updated_at)
                      VALUES ('t','demo','unknown','paused','{}','',1,1)""")
        db.executemany(
            """INSERT INTO task_events(id,task_id,seq,type,payload,created_at)
                    VALUES (?,'t',?,'agent.spoke','{}',1)""",
            [(str(i), i) for i in range(1, 204)],
        )
    jobs = {
        job["kind"]: job
        for job in client.get(PANEL, headers=auth_headers).json()["items"]
    }
    assert jobs["task"]["seq"] == 203
    assert jobs["debate"]["round_no"] == 2 and jobs["debate"]["rounds"] == 3
    assert (
        jobs["workflow"]["done"] == 1
        and jobs["workflow"]["total"] == 2
        and jobs["workflow"]["step"] == "stage"
    )
    assert "hidden" not in str(jobs)
    first = client.get(TASKS + "/t?after=0", headers=auth_headers).json()
    assert first["more"] and len(first["events"]) == 200
    second = client.get(TASKS + "/t?after=200", headers=auth_headers).json()
    assert not second["more"] and [e["seq"] for e in second["events"]] == [
        201,
        202,
        203,
    ]
