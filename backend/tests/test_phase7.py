"""阶段七测试：PDF / DOCX 导入提取、BM25 检索、任务树编辑、数据导入恢复、工作流。

模型调用全部通过 FakeLLM；PDF / DOCX 用最小合法文件构造，确定性验证提取与入库。
"""

from __future__ import annotations

import base64
import io
import json
import time

import pytest

API_TASKS = "/api/v1/tasks"
API_PROJECTS = "/api/v1/projects"
API_DATA = "/api/v1/data"
API_WF = "/api/v1/workflows"
KEY = "sk-phase7-test-key-123456"


# --------------------------------------------------------------------------- 文件构造


def make_pdf(text: str) -> bytes:
    """单页合法 PDF（带 xref），内容为一行 Helvetica 文本。"""
    stream = f"BT /F1 24 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objs, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref_pos = len(out)
    out += f"xref\n0 {len(objs) + 1}\n".encode()
    out += b"0000000000 65535 f \n"
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF".encode()
    return bytes(out)


def make_docx(*paragraphs: str) -> bytes:
    from docx import Document as DocxDocument

    buf = io.BytesIO()
    doc = DocxDocument()
    for p in paragraphs:
        doc.add_paragraph(p)
    doc.save(buf)
    return buf.getvalue()


def b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


@pytest.fixture()
def provider(client, auth_headers, memory_keyring):
    res = client.post(
        "/api/v1/providers",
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


def wait_run(client, auth_headers, run_id: str, timeout: float = 10.0) -> dict:
    deadline = time.time() + timeout
    last: dict | None = None
    while time.time() < deadline:
        res = client.get(f"{API_WF}/runs/{run_id}", headers=auth_headers)
        assert res.status_code == 200, res.text
        last = res.json()["run"]
        if last["status"] not in {"queued", "running", "cancelling"}:
            return last
        time.sleep(0.05)
    raise AssertionError(f"工作流运行未结束，最后状态：{last and last['status']}")


# --------------------------------------------------------------------------- 文档提取


def test_extract_pdf_docx_md_and_guards():
    from app.projects.extract import ExtractError, extract_text

    pdf = make_pdf("Hello AURA PDF world")
    r = extract_text("demo.pdf", pdf)
    assert "Hello AURA PDF world" in r["content"]
    assert r["mime"] == "application/pdf" and r["title"] == "demo"

    docx = make_docx("第一段：墨栈 InkStack。", "第二段：墨水经济。")
    r = extract_text("设计稿.docx", docx)
    assert "墨栈 InkStack" in r["content"] and "墨水经济" in r["content"]
    assert r["title"] == "设计稿"
    assert "wordprocessingml" in r["mime"]

    r = extract_text("笔记.md", "# 标题\n\n正文".encode("utf-8"))
    assert r["content"] == "# 标题\n\n正文" and r["mime"] == "text/markdown"

    with pytest.raises(ExtractError):
        extract_text("x.pdf", b"not a pdf and not text \x00\x01\x02")
    with pytest.raises(ExtractError):
        extract_text("empty.txt", b"")
    with pytest.raises(ExtractError):
        extract_text("big.txt", b"a" * (9 * 1024 * 1024))


def test_document_import_via_file_payload(client, auth_headers):
    res = client.post(API_PROJECTS, json={"name": "导入测试"}, headers=auth_headers)
    pid = res.json()["project"]["id"]

    r = client.post(
        f"{API_PROJECTS}/{pid}/documents",
        json={"filename": "spec.pdf", "content_b64": b64(make_pdf("AURA gateway policy"))},
        headers=auth_headers,
    )
    assert r.status_code == 201, r.text
    doc = r.json()["document"]
    assert doc["mime"] == "application/pdf" and doc["chunk_count"] >= 1

    r = client.post(
        f"{API_PROJECTS}/{pid}/documents",
        json={"filename": "notes.docx", "content_b64": b64(make_docx("结论：先做原型验证。"))},
        headers=auth_headers,
    )
    assert r.status_code == 201, r.text

    # 非法 Base64 / 空文本都被 400 拒绝
    r = client.post(
        f"{API_PROJECTS}/{pid}/documents",
        json={"filename": "x.pdf", "content_b64": "!!!not-base64!!!"},
        headers=auth_headers,
    )
    assert r.status_code == 400
    r = client.post(f"{API_PROJECTS}/{pid}/documents", json={"title": "t", "content": " "}, headers=auth_headers)
    assert r.status_code == 400
    r = client.post(f"{API_PROJECTS}/{pid}/documents", json={"title": "t"}, headers=auth_headers)
    assert r.status_code == 400


# --------------------------------------------------------------------------- BM25 检索


def test_bm25_search_ranks_and_title_boost(client, auth_headers):
    res = client.post(API_PROJECTS, json={"name": "检索测试"}, headers=auth_headers)
    pid = res.json()["project"]["id"]
    docs = [
        {"title": "无关文档", "content": "天气不错，适合出门散步。"},
        {"title": "架构说明", "content": "墨水经济允许用户用墨水兑换 AI 能力。"},
        {"title": "墨水经济专题", "content": "普通的一段话，没有关键词。"},
    ]
    for d in docs:
        r = client.post(f"{API_PROJECTS}/{pid}/documents", json=d, headers=auth_headers)
        assert r.status_code == 201, r.text

    hits = client.get(
        f"{API_PROJECTS}/{pid}/search", params={"q": "墨水经济"}, headers=auth_headers
    ).json()["hits"]
    assert len(hits) >= 2
    # 命中项分数是浮点 BM25 分
    assert all(h["score"] > 0 for h in hits)
    assert all(isinstance(h["score"], float) for h in hits)
    # 无关文档不应命中
    assert all("天气" not in h["title"] for h in hits)
    # 标题命中（墨水经济专题）与正文命中都在结果里；BM25 排序稳定（分数降序）
    titles = [h["title"] for h in hits]
    assert "墨水经济专题" in titles and "架构说明" in titles
    scores = [h["score"] for h in hits]
    assert scores == sorted(scores, reverse=True)


# --------------------------------------------------------------------------- 任务树编辑


def _simple_task(client, auth_headers, fake_llm, goal: str = "整理一份调研提纲"):
    fake_llm.push(['{"complexity": "simple", "reason": "单步", "focus": "", "seats": []}'])
    fake_llm.push(
        [
            json.dumps(
                {
                    "summary": "先调研再拆解。",
                    "steps": [
                        {"id": "s1", "title": "调研现状", "detail": "列情况", "owner": "researcher", "depends_on": [], "tools": ["read_files"], "risk": "low"},
                        {"id": "s2", "title": "拆解步骤", "detail": "出清单", "owner": "planner", "depends_on": ["s1"], "tools": [], "risk": "medium"},
                    ],
                    "deliverables": [], "risks": [], "required_permissions": ["read_files"], "open_disagreements": [],
                },
                ensure_ascii=False,
            )
        ]
    )
    res = client.post(API_TASKS, json={"goal": goal}, headers=auth_headers)
    assert res.status_code == 201, res.text
    task_id = res.json()["task"]["id"]
    deadline = time.time() + 10
    while time.time() < deadline:
        data = client.get(f"{API_TASKS}/{task_id}", headers=auth_headers).json()
        if data["task"]["status"] == "awaiting_approval":
            return task_id
        time.sleep(0.05)
    raise AssertionError("任务未进入待审批")


def test_task_tree_edit_crud(client, auth_headers, fake_llm, provider):
    task_id = _simple_task(client, auth_headers, fake_llm)

    # 重命名目标
    r = client.patch(f"{API_TASKS}/{task_id}", json={"goal": "改名后的目标"}, headers=auth_headers)
    assert r.status_code == 200
    assert r.json()["task"]["goal"] == "改名后的目标"

    # 改步骤
    r = client.patch(
        f"{API_TASKS}/{task_id}/steps/s1",
        json={"title": "调研现状（修订）", "risk": "medium"},
        headers=auth_headers,
    )
    assert r.status_code == 200
    assert r.json()["step"]["title"] == "调研现状（修订）"

    # 手动跳过标记
    r = client.patch(f"{API_TASKS}/{task_id}/steps/s2", json={"status": "skipped"}, headers=auth_headers)
    assert r.status_code == 200
    assert r.json()["step"]["manual_status"] == "skipped"

    # 新增步骤（依赖已有步骤）
    r = client.post(
        f"{API_TASKS}/{task_id}/steps",
        json={"id": "s3", "title": "验收", "detail": "检查交付", "depends_on": ["s2"], "tools": []},
        headers=auth_headers,
    )
    assert r.status_code == 201, r.text

    # 依赖不存在的步骤 → 400
    r = client.post(
        f"{API_TASKS}/{task_id}/steps",
        json={"title": "坏步骤", "depends_on": ["nope"]},
        headers=auth_headers,
    )
    assert r.status_code == 400

    # 删除步骤并级联清理依赖
    r = client.delete(f"{API_TASKS}/{task_id}/steps/s2", headers=auth_headers)
    assert r.status_code == 200
    tree = client.get(f"{API_TASKS}/{task_id}/tree", headers=auth_headers).json()["tree"]
    ids = [n["id"] for n in tree["nodes"]]
    assert ids == ["s1", "s3"]
    s3 = next(n for n in tree["nodes"] if n["id"] == "s3")
    assert s3["depends_on"] == []

    # 不存在的步骤 / 任务 → 404
    assert client.patch(f"{API_TASKS}/{task_id}/steps/nope", json={"title": "x"}, headers=auth_headers).status_code == 404
    assert client.delete(f"{API_TASKS}/nope/steps/s1", headers=auth_headers).status_code == 404


def test_task_tree_edit_guard_when_running(client, auth_headers, fake_llm, provider):
    fake_llm.push(['{"complexity": "simple", "reason": "x", "focus": "", "seats": []}'], delay=0.3)
    fake_llm.push(["暂不回答"])
    res = client.post(API_TASKS, json={"goal": "运行中的任务"}, headers=auth_headers)
    task_id = res.json()["task"]["id"]
    # 排队 / 讨论中属于运行态，编辑一律 409
    r = client.post(f"{API_TASKS}/{task_id}/steps", json={"title": "x"}, headers=auth_headers)
    assert r.status_code == 409
    r = client.patch(f"{API_TASKS}/{task_id}", json={"goal": "x"}, headers=auth_headers)
    assert r.status_code == 409


# --------------------------------------------------------------------------- 数据导入恢复


def test_export_import_roundtrip(client, auth_headers):
    # 造数据：项目 + 文档 + 记忆
    pid = client.post(API_PROJECTS, json={"name": "回环项目"}, headers=auth_headers).json()["project"]["id"]
    client.post(f"{API_PROJECTS}/{pid}/documents", json={"title": "d1", "content": "回环内容 hello"}, headers=auth_headers)
    client.post("/api/v1/memories", json={"scope": "user", "content": "偏好：中文回复"}, headers=auth_headers)

    exp = client.post(f"{API_DATA}/export", headers=auth_headers).json()
    assert exp["tables"]["documents"] == 1 and exp["total_rows"] >= 3

    # 清空后 dry-run 恢复
    client.post(f"{API_DATA}/clear", json={"domains": ["documents", "memories", "conversations"], "confirm": True}, headers=auth_headers)
    ov = client.get(f"{API_DATA}/overview", headers=auth_headers).json()
    assert ov["counts"]["documents"] == 0

    filename = exp["path"].replace("\\", "/").split("/")[-1]
    dry = client.post(f"{API_DATA}/import", json={"filename": filename, "confirm": False}, headers=auth_headers).json()
    assert dry["confirmed"] is False
    assert dry["dry_run"]["documents"]["insert"] == 1
    assert dry["dry_run"]["documents"]["skip_existing"] == 0

    done = client.post(f"{API_DATA}/import", json={"filename": filename, "confirm": True}, headers=auth_headers).json()
    assert done["confirmed"] is True
    assert done["imported"]["documents"] == 1
    ov = client.get(f"{API_DATA}/overview", headers=auth_headers).json()
    assert ov["counts"]["documents"] == 1 and ov["counts"]["memories"] >= 1

    # 重复导入：全部 skip_existing，不覆盖
    dry2 = client.post(f"{API_DATA}/import", json={"filename": filename, "confirm": False}, headers=auth_headers).json()
    assert dry2["dry_run"]["documents"]["insert"] == 0
    assert dry2["dry_run"]["documents"]["skip_existing"] == 1

    # 未知表与坏文件被拒
    r = client.post(
        f"{API_DATA}/import",
        json={"payload": {"evil_table": [{"id": "x"}]}, "confirm": False},
        headers=auth_headers,
    )
    assert r.status_code == 400
    r = client.post(f"{API_DATA}/import", json={"filename": "../secrets.json"}, headers=auth_headers)
    assert r.status_code in (400, 404)
    r = client.post(f"{API_DATA}/import", json={"confirm": False}, headers=auth_headers)
    assert r.status_code == 400


# --------------------------------------------------------------------------- 工作流


def test_workflow_seed_and_custom(client, auth_headers):
    res = client.get(API_WF, headers=auth_headers)
    assert res.status_code == 200
    wfs = res.json()["workflows"]
    assert len(wfs) == 2 and all(w["builtin"] for w in wfs)
    steps = wfs[0]["steps"]
    assert [s["key"] for s in steps] == ["research", "draft", "review"]

    # 自定义工作流：合法创建
    r = client.post(
        API_WF,
        json={
            "name": "自定义流水线",
            "description": "两步",
            "steps": [
                {"key": "a", "name": "第一步", "agent_key": "analyst", "prompt": "分析：{goal}", "depends_on": []},
                {"key": "b", "name": "第二步", "agent_key": "planner", "prompt": "方案：{goal} 基于 {output.a}", "depends_on": ["a"]},
            ],
        },
        headers=auth_headers,
    )
    assert r.status_code == 201, r.text
    wf = r.json()["workflow"]
    assert wf["builtin"] is False and len(wf["steps"]) == 2

    # 环依赖 / 重复 key / 未知依赖都被拒
    bad = [
        [{"key": "a", "name": "A", "prompt": "p", "depends_on": ["b"]}, {"key": "b", "name": "B", "prompt": "p", "depends_on": ["a"]}],
        [{"key": "a", "name": "A", "prompt": "p", "depends_on": []}, {"key": "a", "name": "A2", "prompt": "p", "depends_on": []}],
        [{"key": "a", "name": "A", "prompt": "p", "depends_on": ["zz"]}],
    ]
    for steps in bad:
        r = client.post(API_WF, json={"name": "坏的", "steps": steps}, headers=auth_headers)
        assert r.status_code == 400, r.text

    # 预置不可删，自定义可删
    assert client.delete(f"{API_WF}/{wfs[0]['id']}", headers=auth_headers).status_code == 400
    assert client.delete(f"{API_WF}/{wf['id']}", headers=auth_headers).json()["deleted"]


def test_workflow_run_executes_in_topo_order(client, auth_headers, provider, fake_llm):
    wfs = client.get(API_WF, headers=auth_headers).json()["workflows"]
    wf = next(w for w in wfs if w["name"] == "研究 → 初稿 → 评审")
    for text in ["研究结论：事实 A。", "初稿：内容 B。", "评审：通过。"]:
        fake_llm.push([text])

    r = client.post(f"{API_WF}/{wf['id']}/runs", json={"goal": "写一篇短文"}, headers=auth_headers)
    assert r.status_code == 201, r.text
    run_id = r.json()["run"]["id"]
    run = wait_run(client, auth_headers, run_id)
    assert run["status"] == "completed", run.get("error")
    assert [s["step_key"] for s in run["steps"]] == ["research", "draft", "review"]
    assert all(s["status"] == "completed" for s in run["steps"])
    assert "事实 A" in run["steps"][0]["output"]
    assert "内容 B" in run["steps"][1]["output"]
    # 依赖输出注入到下一步提示词
    assert "事实 A" in run["steps"][1]["prompt"] or "研究结论" in run["steps"][1]["prompt"]
    assert run["result"]["tokens"]["calls"] == 3

    # 运行列表接口：/runs 静态路由须先于 /{workflow_id} 匹配（回归：曾被动态段吞掉 404）
    listed = client.get(f"{API_WF}/runs", headers=auth_headers)
    assert listed.status_code == 200, listed.text
    assert any(x["id"] == run_id for x in listed.json()["runs"])


def test_workflow_run_cancel(client, auth_headers, provider, fake_llm):
    wfs = client.get(API_WF, headers=auth_headers).json()["workflows"]
    wf = next(w for w in wfs if w["name"] == "研究 → 初稿 → 评审")
    fake_llm.push(["慢速研究结论。"], delay=0.6)
    fake_llm.push(["不会被调用的初稿"])
    fake_llm.push(["不会被调用的评审"])

    r = client.post(f"{API_WF}/{wf['id']}/runs", json={"goal": "取消测试"}, headers=auth_headers)
    run_id = r.json()["run"]["id"]
    # 立即取消：首步在途，后续步骤在边界被跳过
    r = client.post(f"{API_WF}/runs/{run_id}/cancel", headers=auth_headers)
    assert r.status_code == 200
    run = wait_run(client, auth_headers, run_id)
    assert run["status"] == "cancelled"
    statuses = [s["status"] for s in run["steps"]]
    assert "skipped" in statuses and "completed" not in statuses[1:]

    # 已结束的运行不能再取消
    assert client.post(f"{API_WF}/runs/{run_id}/cancel", headers=auth_headers).status_code == 409


def test_workflow_run_requires_provider(client, auth_headers, fake_llm):
    wfs = client.get(API_WF, headers=auth_headers).json()["workflows"]
    fake_llm.push(["x"])  # 不会被调用（无 provider）
    r = client.post(f"{API_WF}/{wfs[0]['id']}/runs", json={"goal": "无模型"}, headers=auth_headers)
    run = wait_run(client, auth_headers, r.json()["run"]["id"])
    assert run["status"] == "failed"
    assert run["error"] and "模型" in run["error"] or "服务" in run["error"]


# --------------------------------------------------------------------------- 附件提取与工作区选择（反馈修复）


def test_extract_api(client, auth_headers):
    r = client.post(
        "/api/v1/extract",
        json={"filename": "note.docx", "content_b64": b64(make_docx("附件正文：墨栈。"))},
        headers=auth_headers,
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert "墨栈" in body["content"] and body["mime"].endswith("wordprocessingml.document")

    r = client.post(
        "/api/v1/extract",
        json={"filename": "s.pdf", "content_b64": b64(make_pdf("spec content"))},
        headers=auth_headers,
    )
    assert r.status_code == 200 and "spec content" in r.json()["content"]

    assert client.post("/api/v1/extract", json={"filename": "x", "content_b64": "!!!"}, headers=auth_headers).status_code == 400


def test_workspace_browse_and_conversation_binding(client, auth_headers, app_env, provider):
    r = client.get("/api/v1/workspace/browse", headers=auth_headers)
    assert r.status_code == 200
    body = r.json()
    assert body["quick"] and body["default_root"]

    # 在临时目录下造一个可选工作区
    target = app_env / "demo_ws"
    target.mkdir()
    (target / "a.txt").write_text("hello", encoding="utf-8")
    sub = target / "sub"
    sub.mkdir()

    r = client.get("/api/v1/workspace/browse", params={"path": str(target)}, headers=auth_headers)
    assert r.status_code == 200
    assert "sub" in r.json()["dirs"] and "a.txt" not in r.json()["dirs"]

    # 系统目录与盘符根被拒
    assert client.get("/api/v1/workspace/browse", params={"path": "C://Windows"}, headers=auth_headers).status_code == 400
    assert client.get("/api/v1/workspace/browse", params={"path": "C://"}, headers=auth_headers).status_code == 400

    # 会话绑定工作区 + 清除
    conv = client.post("/api/v1/conversations", json={"title": "ws测试"}, headers=auth_headers).json()["conversation"]
    r = client.patch(
        f"/api/v1/conversations/{conv['id']}",
        json={"workspace_dir": str(target)},
        headers=auth_headers,
    )
    assert r.status_code == 200, r.text
    assert r.json()["conversation"]["workspace_dir"] == str(target.resolve())

    r = client.patch(
        f"/api/v1/conversations/{conv['id']}",
        json={"workspace_dir": "C://Windows//System32"},
        headers=auth_headers,
    )
    assert r.status_code == 400

    r = client.patch(f"/api/v1/conversations/{conv['id']}", json={"workspace_dir": ""}, headers=auth_headers)
    assert r.status_code == 200 and r.json()["conversation"]["workspace_dir"] == ""


def test_task_create_carries_workspace(client, auth_headers, fake_llm, provider, app_env):
    target = app_env / "task_ws"
    target.mkdir()
    fake_llm.push(['{"complexity": "simple", "reason": "x", "focus": "", "seats": []}'])
    fake_llm.push(["方案：完成。"])
    r = client.post(
        "/api/v1/tasks",
        json={"goal": "带工作区的任务", "workspace_dir": str(target)},
        headers=auth_headers,
    )
    assert r.status_code == 201, r.text
    conv_id = r.json()["conversation"]["id"]
    conv = client.get(f"/api/v1/conversations/{conv_id}", headers=auth_headers).json()["conversation"]
    assert conv["workspace_dir"] == str(target.resolve())

    # 非法工作区直接拒绝
    r = client.post(
        "/api/v1/tasks",
        json={"goal": "坏工作区", "workspace_dir": "C://Windows"},
        headers=auth_headers,
    )
    assert r.status_code == 400
