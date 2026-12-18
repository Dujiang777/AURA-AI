"""阶段六：环境检测（WebView2 / 数据目录 / 打包形态）与首次启动向导支撑接口。"""

from __future__ import annotations

from app.core.environment import detect_webview2, environment_snapshot


def test_environment_endpoint(client, auth_headers):
    res = client.get("/api/v1/system/environment", headers=auth_headers)
    assert res.status_code == 200
    body = res.json()
    assert body["webview2"]["status"] in {"installed", "missing", "unknown", "not_applicable"}
    assert body["webview2"]["hint"]
    assert body["runtime"]["python"]
    assert body["paths"]["data_dir"]
    assert body["paths"]["db_exists"] is True
    assert body["network"]["loopback_only"] is True
    assert body["credentials"]["service"] == "AURA-AI"
    assert "tables" in body["database"]


def test_environment_requires_auth(client):
    assert client.get("/api/v1/system/environment").status_code == 401


def test_detect_webview2_never_bluffs():
    info = detect_webview2()
    assert info["status"] in {"installed", "missing", "unknown", "not_applicable"}
    if info["status"] != "installed":
        assert info["version"] is None


def test_snapshot_shape(client, auth_headers):
    res = client.get("/api/v1/system/environment", headers=auth_headers)
    body = res.json()
    assert set(body) >= {"webview2", "runtime", "paths", "network", "credentials", "database"}
    assert body["runtime"]["packaged"] is False  # 测试跑在源码环境


def test_packaging_feature_is_partial_not_fake_ready(client, auth_headers):
    res = client.get("/api/v1/system/features", headers=auth_headers)
    statuses = {f["key"]: f["status"] for f in res.json()["features"]}
    assert statuses["wizard"] == "ready"
    assert statuses["sidecar"] == "ready"
    # 安装包编译在本机无 Rust/MSVC，必须如实标 partial
    assert statuses["packaging"] == "partial"


def test_agent_prompt_patch_and_reset(client, auth_headers):
    agents = client.get("/api/v1/agents", headers=auth_headers).json()["agents"]
    target = next(a for a in agents if a["key"] == "analyst")
    new_prompt = "你是分析师：只输出文字分析；更严格地标注每条结论的证据强度。" * 2
    res = client.patch(f"/api/v1/agents/{target['id']}", json={"system_prompt": new_prompt}, headers=auth_headers)
    assert res.status_code == 200
    assert res.json()["agent"]["system_prompt"] == new_prompt

    # 太短/太长都要拒
    assert client.patch(f"/api/v1/agents/{target['id']}", json={"system_prompt": "短"}, headers=auth_headers).status_code == 400
    assert client.patch(f"/api/v1/agents/{target['id']}", json={"system_prompt": "x" * 8001}, headers=auth_headers).status_code in (400, 422)

    # 恢复默认
    res = client.patch(f"/api/v1/agents/{target['id']}", json={"reset": True}, headers=auth_headers)
    assert res.status_code == 200
    assert res.json()["agent"]["system_prompt"] == target["system_prompt"]

    assert client.patch("/api/v1/agents/nope", json={"reset": True}, headers=auth_headers).status_code == 404


def test_workspace_overview(client, auth_headers):
    res = client.get("/api/v1/workspace", headers=auth_headers)
    assert res.status_code == 200
    body = res.json()
    assert body["root"].endswith("workspace")
    assert "entries" in body and "backups" in body and "file_tool_calls" in body
    assert body["note"]
    # 未写入过文件时目录树可为空，但字段结构必须在
    for e in body["entries"]:
        assert e["type"] in ("dir", "file") and e["depth"] >= 1
