"""Reading actions never need a model provider."""

import pytest

from app.api.routes.accounts import database

API = "/api/v1/reading"
CHAT = "/api/v1/conversations/"


@pytest.fixture
def books(client, auth_headers):
    with database() as db:
        db.execute("""INSERT INTO conversations (id,mode,title,model_name,pinned,created_at,updated_at)
                      VALUES ('one','chat','一份计划','example',0,1,2)""")
        for i, role in enumerate(["user", "assistant", "user", "assistant"]):
            db.execute(
                """INSERT INTO messages
                (id,conversation_id,role,content,content_type,token_in,token_out,parent_id,created_at,updated_at)
                VALUES (?,'one',?,?,'markdown',3,4,?,?,?)""",
                (str(i), role, "Content " + str(i), str(i - 1) if i else None, i, i),
            )

    def call(path="", headers=None, status=200, **body):
        response = client.request(
            "POST" if body else "GET",
            API + path,
            headers=headers or auth_headers,
            json=body if body else None,
        )
        assert response.status_code == status, response.text[:200]
        return response.json()

    return call


def test_snapshots_and_edits(books, client, auth_headers):
    books("/save", source="0", status=404)
    key = books("/save", source="1", body="cannot override")["id"]
    assert books("/save", source="1")["id"] == key
    assert books()["counts"] == {"chat": 1}
    saved = books("/" + key)
    assert saved["body"] == "Content 1"
    updated = books(f"/{key}/note", note="补充：Budget", version=saved["version"])
    books(f"/{key}/remove", version=saved["version"], status=409)
    assert books("?q=budget")["items"][0]["id"] == key
    with database() as db:
        db.execute("DELETE FROM messages WHERE id='1'")
    assert books("/" + key)["body"] == "Content 1"
    books(f"/{key}/remove", version=updated["version"])
    assert not books()["items"]
    books("/save", source="3")
    assert client.delete(CHAT + "one", headers=auth_headers).status_code == 200
    assert not books()["items"]


def test_branch_context_and_links(books, client, auth_headers):
    args = dict(title="路线二", conversation="one")
    books("/branch", message="2", status=409, **args)
    target = books("/branch", message="1", **args)["id"]

    def read(key):
        return client.get(CHAT + key, headers=auth_headers).json()

    copied = read(target)
    assert copied["origin"] == {"id": "one", "message": "1", "title": "一份计划"}
    question, answer = copied["messages"]
    assert question["id"] not in {"0", "1"} and answer["parent_id"] == question["id"]
    assert answer["token_in"] == answer["token_out"] == 0
    assert [m["content"] for m in copied["messages"]] == ["Content 0", "Content 1"]
    assert len(read("one")["messages"]) == 4
    client.delete(CHAT + "one", headers=auth_headers)
    assert read(target)["origin"] is None and len(read(target)["messages"]) == 2


def test_personal_and_restricted(books, client, auth_headers, memory_keyring):
    item = books("/save", source="1")["id"]
    token = client.post(
        "/api/v1/account/register",
        headers=auth_headers,
        json={"username": "LocalOwner", "password": "LocalTest_92", "agree": True},
    ).json()["token"]
    owner = {**auth_headers, "X-Aura-Session": token}
    books("/" + item, headers=owner, status=404)
    assert not books(headers=owner)["items"]
    assert books("/save", source="1", headers=owner)["id"] != item
    books(headers={**auth_headers, "X-Aura-Session": "revoked"}, status=401)
    with database() as db:
        db.execute("""INSERT INTO projects(id,name,goal,description,workspace_dir,status,created_at,updated_at)
                   VALUES ('p','p','','','','active',1,1)""")
        db.execute("UPDATE conversations SET project_id='p' WHERE id='one'")
        db.execute("INSERT INTO account_groups(id,kind,name) VALUES ('g','团队','g')")
        db.execute("INSERT INTO project_access(project,gid) VALUES ('p','g')")
    assert not books()["items"]
    assert books(headers=owner)["items"]
    books("/" + item, status=404)
    books("/save", source="1", status=404)
    books("/branch", conversation="one", message="1", title="拒绝", status=404)
    assert client.get(CHAT + "one", headers=auth_headers).status_code == 404
    assert client.get(CHAT + "one", headers=owner).status_code == 200
