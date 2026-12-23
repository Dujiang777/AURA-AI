"""Offline checks for the finder, pagination and project access boundaries."""
from app.api.routes.accounts import project_guard
from app.storage.db import get_sessionmaker
from app.storage.models import Conversation, Message, Project, Task, Workflow

URL = "/api/v1/search"


async def seed():
    async with get_sessionmaker()() as session:
        session.add_all([Project(id="visible", name="报告"), Project(id="private", name="报告")])
        await session.flush()
        session.add_all(Conversation(id=f"c{i}", title=f"记录 {i}", updated_at=i) for i in range(110))
        session.add_all([
            Conversation(id="pin", title="报告", mode="debate", pinned=True),
            Conversation(id="hidden", title="报告", project_id="private"),
            Workflow(id="outline", name="报告初稿"),
            Task(id="draft", project_id="visible", goal="撰写报告"),
            Task(id="secret", project_id="private", goal="校对报告"),
        ])
        await session.flush()
        session.add_all([
            Message(conversation_id="c0", role="user", content="文" * 400 + "term%_tag", created_at=1),
            Message(conversation_id="c0", role="assistant", content="结束", created_at=2),
            Message(conversation_id="c1", role="user", content="termABCtag"),
            Message(conversation_id="c2", role="system", content="term%_tag"),
        ])
        await session.commit()


def test_local_search_paging_and_literal_message_match(client, auth_headers):
    client.portal.call(seed)
    assert client.post(URL, json={}).status_code == 401
    assert client.post(URL, headers=auth_headers, json={"mode": "unknown"}).status_code == 422
    assert client.post(URL, headers=auth_headers, json={"q": "x" * 201}).status_code == 422

    def find(**params):
        res = client.post(URL, headers=auth_headers, json=params)
        assert res.status_code == 200
        return res.json()

    r = find(q="TERM%_tag", mode="chat")
    assert r["total"] == 1
    item = r["conversations"][0]
    assert item["id"] == "c0" and item["message_count"] == 2
    assert "term%_tag" in item["last_message_preview"]
    assert not find(q="term%_tag", pinned=True)["total"]
    assert find(mode="debate", pinned=True)["conversations"][0]["id"] == "pin"
    assert find(mode="chat", limit=2, offset=109)["conversations"][-1]["id"] == "c0"
    assert client.get("/api/v1/conversations", params={"q": "term%_tag"}, headers=auth_headers).json()["total"] == 0


def test_finder_respects_restricted_projects(client, auth_headers):
    client.portal.call(seed)
    client.app.dependency_overrides[project_guard] = lambda: {"private"}
    try:
        body = {"q": "报告", "workspace": True}
        r = client.post(URL, headers=auth_headers, json=body).json()
        assert {x["id"] for x in r["resources"]} == {"visible", "outline", "draft"}
        assert [x["id"] for x in r["conversations"]] == ["pin"]
        listing = client.get("/api/v1/conversations", params={"q": "报告"}, headers=auth_headers).json()
        assert listing["total"] == 1 and listing["conversations"][0]["id"] == "pin"
    finally:
        client.app.dependency_overrides.pop(project_guard)
