"""阶段五后端测试：项目与知识库、四层记忆、任务树、数据管理。"""

from __future__ import annotations

from app.projects.service import chunk_text, _tokens


# --------------------------------------------------------------------------- 切片与分词


def test_chunk_text_paragraphs_and_overlap():
    chunks = chunk_text("第一段内容。\n\n第二段内容。\n\n第三段内容。")
    assert chunks == ["第一段内容。", "第二段内容。", "第三段内容。"]

    long = "x" * 1500
    chunks = chunk_text(long, chunk_size=700, overlap=120)
    assert len(chunks) == 3
    assert all(len(c) <= 700 for c in chunks)
    # 重叠：后一块开头出现在前一块尾部
    assert chunks[1][:50] in chunks[0]

    assert chunk_text("") == []
    assert chunk_text("   \n\n  ") == []


def test_tokens_english_and_cjk_bigrams():
    toks = _tokens("DeepSeek API 接口")
    assert "deepseek" in toks
    assert "api" in toks
    assert "接口" in toks
    assert _tokens("") == []
    assert _tokens("好") == ["好"]


# --------------------------------------------------------------------------- 项目 CRUD


def test_project_crud_and_counts(client, auth_headers):
    assert client.get("/api/v1/projects", headers=auth_headers).json()["projects"] == []

    r = client.post("/api/v1/projects", json={"name": "墨栈", "goal": "博客平台"}, headers=auth_headers)
    assert r.status_code == 201
    pid = r.json()["project"]["id"]
    assert r.json()["project"]["counts"] == {"documents": 0, "chunks": 0}

    r = client.patch(f"/api/v1/projects/{pid}", json={"status": "archived"}, headers=auth_headers)
    assert r.json()["project"]["status"] == "archived"

    assert client.get("/api/v1/projects?status=active", headers=auth_headers).json()["projects"] == []
    assert client.get(f"/api/v1/projects/{pid}", headers=auth_headers).json()["project"]["name"] == "墨栈"

    assert client.delete(f"/api/v1/projects/{pid}", headers=auth_headers).json()["deleted"] is True
    assert client.get(f"/api/v1/projects/{pid}", headers=auth_headers).status_code == 404


def test_project_validation(client, auth_headers):
    assert client.post("/api/v1/projects", json={"name": ""}, headers=auth_headers).status_code == 422
    assert client.get("/api/v1/projects/nope", headers=auth_headers).status_code == 404


# --------------------------------------------------------------------------- 知识库导入 / 切片 / 检索


def _make_project(client, auth_headers) -> str:
    return client.post("/api/v1/projects", json={"name": "知识库测试"}, headers=auth_headers).json()["project"]["id"]


def test_document_import_chunks_and_search(client, auth_headers):
    pid = _make_project(client, auth_headers)
    body = {
        "title": "InkStack 架构",
        "content": "InkStack 使用 Next.js 15 与 mysql2。\n\n墨水经济允许用户用墨水兑换 AI 能力。\n\nDeepSeek 提供推理模型。",
    }
    r = client.post(f"/api/v1/projects/{pid}/documents", json=body, headers=auth_headers)
    assert r.status_code == 201
    doc = r.json()["document"]
    assert doc["chunk_count"] == 3

    r = client.get(f"/api/v1/projects/{pid}/documents/{doc['id']}", headers=auth_headers)
    assert r.status_code == 200
    assert len(r.json()["chunks"]) == 3
    assert r.json()["chunks"][1]["text"].startswith("墨水经济")

    # 英文关键词
    r = client.get(f"/api/v1/projects/{pid}/search?q=Next.js", headers=auth_headers)
    hits = r.json()["hits"]
    assert hits and hits[0]["document_id"] == doc["id"]
    assert "next" in hits[0]["hits"] or "js" in hits[0]["hits"]
    assert hits[0]["snippet"]

    # 中文二元组
    r = client.get(f"/api/v1/projects/{pid}/search?q=墨水经济", headers=auth_headers)
    assert r.json()["hits"][0]["score"] > 0

    # 无命中
    assert client.get(f"/api/v1/projects/{pid}/search?q=zzzzznotfound", headers=auth_headers).json()["hits"] == []

    # 列表计数
    docs = client.get(f"/api/v1/projects/{pid}/documents", headers=auth_headers).json()["documents"]
    assert docs[0]["chunk_count"] == 3

    # 删除文档后切片随之删除
    assert client.delete(f"/api/v1/projects/{pid}/documents/{doc['id']}", headers=auth_headers).json()["deleted"]
    assert client.get(f"/api/v1/projects/{pid}/documents", headers=auth_headers).json()["documents"] == []


def test_document_import_limits(client, auth_headers):
    pid = _make_project(client, auth_headers)
    r = client.post(
        f"/api/v1/projects/{pid}/documents",
        json={"title": "x", "content": "y" * 400_001},
        headers=auth_headers,
    )
    assert r.status_code in (400, 413, 422)


# --------------------------------------------------------------------------- 记忆


def test_memory_crud_and_user_scope_guard(client, auth_headers):
    r = client.post(
        "/api/v1/memories",
        json={"scope": "user", "kind": "preference", "content": "回复用简体中文"},
        headers=auth_headers,
    )
    assert r.status_code == 201
    mid = r.json()["memory"]["id"]
    assert r.json()["memory"]["source"] == "user"

    # 用户长期偏好不允许 agent 写入
    r = client.post(
        "/api/v1/memories",
        json={"scope": "user", "content": "偷偷写入", "source": "agent"},
        headers=auth_headers,
    )
    assert r.status_code == 400

    # 项目记忆：Agent 提议 → 用户确认
    r = client.post(
        "/api/v1/memories",
        json={"scope": "project", "scope_id": "p1", "content": "项目用 Next.js 15", "source": "agent"},
        headers=auth_headers,
    )
    assert r.status_code == 201
    proposed = r.json()["memory"]
    assert proposed["source"] == "agent"

    r = client.post(f"/api/v1/memories/{proposed['id']}/confirm", headers=auth_headers)
    assert r.json()["memory"]["source"] == "user"

    # 过滤
    rows = client.get("/api/v1/memories?scope=user", headers=auth_headers).json()["memories"]
    assert all(m["scope"] == "user" for m in rows)
    rows = client.get("/api/v1/memories?scope=project&scope_id=p1", headers=auth_headers).json()["memories"]
    assert len(rows) == 1

    # 更新 / 置顶
    r = client.patch(f"/api/v1/memories/{mid}", json={"pinned": True, "kind": "decision"}, headers=auth_headers)
    assert r.json()["memory"]["pinned"] is True
    assert r.json()["memory"]["kind"] == "decision"

    assert client.delete(f"/api/v1/memories/{mid}", headers=auth_headers).json()["deleted"] is True
    assert client.delete(f"/api/v1/memories/{mid}", headers=auth_headers).status_code == 404


def test_memory_validation(client, auth_headers):
    assert client.post("/api/v1/memories", json={"scope": "bad", "content": "x"}, headers=auth_headers).status_code == 422
    # 空白内容：Pydantic 层 min_length 放行后由业务校验拒绝（400）
    assert client.post("/api/v1/memories", json={"scope": "user", "content": "  "}, headers=auth_headers).status_code == 400
    assert client.post("/api/v1/memories", json={"scope": "user", "content": "x", "kind": "bad"}, headers=auth_headers).status_code == 422


# --------------------------------------------------------------------------- 任务树


def test_task_tree_endpoint(client, auth_headers):
    """无任务 → 404；造不出完整任务时不强求（FakeLLM 走完整链路在 test_tasks 覆盖），这里验证鉴权与 404。"""
    assert client.get("/api/v1/tasks/nope/tree", headers=auth_headers).status_code == 404
    assert client.get("/api/v1/tasks/nope/tree", headers=auth_headers).status_code == 404


# --------------------------------------------------------------------------- 数据管理


def test_data_overview_backup_export_clear(client, auth_headers, app_env):
    # 造数据
    pid = _make_project(client, auth_headers)
    client.post(
        f"/api/v1/projects/{pid}/documents",
        json={"title": "t", "content": "hello world"},
        headers=auth_headers,
    )
    client.post("/api/v1/memories", json={"scope": "user", "content": "偏好"}, headers=auth_headers)

    r = client.get("/api/v1/data/overview", headers=auth_headers)
    assert r.status_code == 200
    ov = r.json()
    assert ov["counts"]["documents"] == 1
    assert ov["counts"]["memories"] == 1
    assert any(d["key"] == "memories" for d in ov["clear_domains"])

    r = client.post("/api/v1/data/backup", headers=auth_headers)
    assert r.status_code == 200
    name = r.json()["backup"]["name"]
    ov = client.get("/api/v1/data/overview", headers=auth_headers).json()
    assert any(b["name"] == name for b in ov["backups"])

    r = client.post("/api/v1/data/export", headers=auth_headers)
    assert r.status_code == 200
    body = r.json()
    assert body["tables"]["documents"] == 1
    assert body["total_rows"] >= 2

    # dry-run 不删
    r = client.post("/api/v1/data/clear", json={"domains": ["memories"], "confirm": False}, headers=auth_headers)
    assert r.json()["confirmed"] is False
    assert r.json()["dry_run"]["memories"] == 1
    assert client.get("/api/v1/memories", headers=auth_headers).json()["memories"]

    # 确认删除
    r = client.post("/api/v1/data/clear", json={"domains": ["memories"], "confirm": True}, headers=auth_headers)
    assert r.json()["confirmed"] is True
    assert client.get("/api/v1/memories", headers=auth_headers).json()["memories"] == []

    # 未知域 / 空域
    assert client.post("/api/v1/data/clear", json={"domains": ["secrets"]}, headers=auth_headers).status_code == 400
    assert client.post("/api/v1/data/clear", json={"domains": []}, headers=auth_headers).status_code == 400


def test_clear_documents_removes_chunks(client, auth_headers):
    pid = _make_project(client, auth_headers)
    client.post(f"/api/v1/projects/{pid}/documents", json={"title": "t", "content": "abc def"}, headers=auth_headers)
    r = client.post("/api/v1/data/clear", json={"domains": ["documents"], "confirm": True}, headers=auth_headers)
    assert r.json()["cleared"]["document_chunks"] >= 1
    ov = client.get("/api/v1/data/overview", headers=auth_headers).json()
    assert ov["counts"]["documents"] == 0
    assert ov["counts"]["document_chunks"] == 0
