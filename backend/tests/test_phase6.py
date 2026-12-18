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
