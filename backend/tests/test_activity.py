from datetime import date, timedelta

from app.api.routes.accounts import database
from app.api.routes.task_panel import local_midnight
from app.storage.db import get_sessionmaker
from app.storage.models import Conversation, Message, Project, Task, Workflow

URL = "/api/v1/task-panel/activity"
SEARCH = "/api/v1/search"


async def seed(midnight):
    async with get_sessionmaker()() as session:
        session.add(Project(id="closed", name="restricted"))
        await session.flush()
        session.add_all(
            [
                Conversation(id="before", title="before", created_at=midnight - 1),
                Conversation(
                    id="hidden",
                    title="hidden",
                    created_at=midnight,
                    project_id="closed",
                ),
                Conversation(id="today", title="today", created_at=midnight),
                Workflow(id="w", name="recent"),
            ]
        )
        await session.flush()
        session.add_all(
            [
                Message(
                    conversation_id="hidden",
                    role="user",
                    content="private",
                    created_at=midnight,
                ),
                Message(
                    conversation_id="before",
                    role="user",
                    content="yesterday",
                    created_at=midnight - 1,
                ),
                Message(
                    conversation_id="before",
                    role="user",
                    content="current",
                    created_at=midnight,
                ),
                Message(
                    conversation_id="today",
                    role="system",
                    content="system",
                    created_at=midnight,
                ),
                Task(id="t", conversation_id="hidden", goal="restricted"),
            ]
        )
        await session.commit()
    with database() as db:
        db.execute("INSERT INTO account_groups(id,kind,name) VALUES ('g','团队','g')")
        db.execute("INSERT INTO project_access(project,gid) VALUES ('closed','g')")


def test_daily_counts_and_scoped_search(client, auth_headers):
    today = date.today()
    client.portal.call(seed, local_midnight(today))
    assert client.get(URL).status_code == 401
    assert (
        client.get(
            URL, headers={**auth_headers, "x-aura-session": "expired"}
        ).status_code
        == 401
    )
    assert client.get(URL + "?period=999", headers=auth_headers).status_code == 422
    for period in (7, 30):
        days = client.get(URL + f"?period={period}", headers=auth_headers).json()[
            "days"
        ]
        assert len(days) == period
        assert days[0] == {
            "day": str(today - timedelta(days=period - 1)),
            "created": 0,
            "messages": 0,
        }
        assert days[-1] == {"day": str(today), "created": 1, "messages": 1}
        assert days[-2] == {
            "day": str(today - timedelta(days=1)),
            "created": 1,
            "messages": 1,
        }

    def find(**params):
        result = client.post(
            SEARCH, headers=auth_headers, json={"workspace": True, **params}
        )
        assert result.status_code == 200
        return result.json()

    assert find(scope="history")["resources"] == []
    assert find(scope="projects")["resources"] == []
    assert find(q="restricted")["resources"] == []
    workflows = find(scope="workflows")
    assert workflows["resources"][0]["id"] == "w" and not workflows["conversations"]
    assert find(scope="chats")["total"] == 2
    assert not find(day=str(today), q="yesterday")["total"]
    assert find(day=str(today), metric="created")["conversations"][0]["id"] == "today"
    hit = find(day=str(today))["conversations"][0]
    assert (
        hit["id"] == "before"
        and hit["message_count"] == 1
        and hit["last_message_preview"] == "current"
    )
    for params in [{"day": "2026-02-30"}, {"metric": "secret"}, {"scope": "invalid"}]:
        assert client.post(SEARCH, headers=auth_headers, json=params).status_code == 422
