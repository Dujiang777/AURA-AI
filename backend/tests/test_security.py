from __future__ import annotations

from .conftest import TEST_TOKEN

ALLOWED_ORIGIN = "http://localhost:1420"


def test_healthz_is_open_and_leaks_nothing(client):
    res = client.get("/healthz")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_api_requires_token(client):
    res = client.get("/api/v1/system/status")
    assert res.status_code == 401
    body = res.json()
    assert body["error"]["code"] == "unauthorized"
    assert "database" not in res.text


def test_api_rejects_wrong_token(client):
    res = client.get("/api/v1/system/status", headers={"Authorization": "Bearer wrong-token"})
    assert res.status_code == 401


def test_api_accepts_correct_token_and_hides_token(client, auth_headers):
    res = client.get("/api/v1/system/status", headers=auth_headers)
    assert res.status_code == 200
    body = res.json()
    assert body["app"]["name"] == "AURA AI"
    assert body["security"]["auth"] == "bearer"
    # 令牌绝不能出现在任何响应里
    assert TEST_TOKEN not in res.text
    assert TEST_TOKEN not in str(body)


def test_cors_rejects_unknown_origin(client, auth_headers):
    res = client.get(
        "/api/v1/system/status",
        headers={**auth_headers, "Origin": "https://evil.example"},
    )
    # 即使带令牌，陌生来源也拿不到 CORS 放行头
    assert res.headers.get("access-control-allow-origin") is None


def test_cors_allows_tauri_and_dev_origins(client, auth_headers):
    res = client.get(
        "/api/v1/system/status",
        headers={**auth_headers, "Origin": ALLOWED_ORIGIN},
    )
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") == ALLOWED_ORIGIN

    res2 = client.get("/healthz", headers={"Origin": "http://tauri.localhost"})
    assert res2.headers.get("access-control-allow-origin") == "http://tauri.localhost"


def test_cors_preflight_blocks_unknown_origin(client):
    ok = client.options(
        "/api/v1/system/status",
        headers={
            "Origin": ALLOWED_ORIGIN,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization",
        },
    )
    assert ok.status_code == 200
    assert ok.headers.get("access-control-allow-origin") == ALLOWED_ORIGIN

    bad = client.options(
        "/api/v1/system/status",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
    )
    assert bad.status_code == 400


def test_write_requests_must_be_json(client, auth_headers):
    res = client.post(
        "/api/v1/system/status",
        headers={**auth_headers, "Content-Type": "text/plain"},
        content="drop table x",
    )
    assert res.status_code == 415
    assert res.json()["error"]["code"] == "unsupported_media_type"


def test_auth_via_alt_header(client):
    res = client.get("/api/v1/system/status", headers={"X-AURA-Token": TEST_TOKEN})
    assert res.status_code == 200
