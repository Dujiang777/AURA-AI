from __future__ import annotations

import asyncio

from sqlalchemy import create_engine, inspect, select

from app.core.config import get_settings
from app.storage.db import dispose_engine, get_sessionmaker, init_database, migrate, sync_url

EXPECTED_TABLES = {
    "agents",
    "approvals",
    "conversations",
    "debate_conclusions",
    "debate_events",
    "debate_messages",
    "debate_opinions",
    "debate_participants",
    "debate_revisions",
    "debate_rounds",
    "debate_sessions",
    "document_chunks",
    "documents",
    "mcp_servers",
    "memories",
    "messages",
    "model_credentials",
    "model_providers",
    "models",
    "projects",
    "settings",
    "studio_relays",
    "task_events",
    "tasks",
    "tool_calls",
}


def test_migration_creates_all_tables(app_env):
    migrate(get_settings())
    engine = create_engine(sync_url(get_settings().db_path))
    try:
        tables = set(inspect(engine).get_table_names())
    finally:
        engine.dispose()
    assert EXPECTED_TABLES <= tables
    assert "alembic_version" in tables


def test_schema_matches_models(app_env):
    """迁移结果与 ORM 模型逐列一致（防止「模型改了、迁移没改」）。"""
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext

    from app.storage.models import Base

    settings = get_settings()
    migrate(settings)
    engine = create_engine(sync_url(settings.db_path))
    try:
        with engine.connect() as conn:
            ctx = MigrationContext.configure(conn, opts={"compare_type": True, "compare_server_default": True})
            diffs = compare_metadata(ctx, Base.metadata)
    finally:
        engine.dispose()
    assert diffs == [], f"模型与迁移不一致：{diffs}"


def test_migration_is_idempotent(app_env):
    settings = get_settings()
    migrate(settings)
    migrate(settings)  # 第二次应为 no-op
    assert settings.db_path.exists()


def test_status_reports_database_health(client, auth_headers):
    res = client.get("/api/v1/system/status", headers=auth_headers)
    assert res.status_code == 200
    body = res.json()
    db = body["database"]
    assert db["ok"] is True
    assert EXPECTED_TABLES <= set(db["tables"].keys())
    # 启动时已幂等写入六席预置智能体
    assert db["tables"]["agents"] == 6
    # 安全配置如实回传
    assert body["security"]["bind"] == "127.0.0.1"
    assert "*" not in body["security"]["cors_origins"]
    # 只有已交付模块是 ready，其余必须诚实标为 planned / partial（不允许伪装成已完成）
    statuses = {f["key"]: f["status"] for f in body["features"]}
    ready = {"skeleton", "chat", "models", "roundtable", "debate", "gateway", "execution", "knowledge", "memory", "data_admin", "sidecar", "wizard", "workspace", "prompt_admin", "doc_extract", "bm25_search", "task_tree_edit", "data_restore", "workflows", "mcp"}
    for key in ready:
        assert statuses[key] == "ready"
    assert all(v in ("planned", "partial") for k, v in statuses.items() if k not in ready)
    assert statuses.get("packaging") == "partial"
    assert body["debate"]["max_rounds"] == 3 and body["debate"]["max_participants"] == 5
    assert body["discussion"]["max_rounds"] == 3
    assert body["discussion"]["default_rounds"] == 2
    assert body["credentials"]["available"] is True
    assert body["credentials"]["service"] == "AURA-AI"


def test_feature_catalog(client, auth_headers):
    res = client.get("/api/v1/system/features", headers=auth_headers)
    assert res.status_code == 200
    keys = {f["key"] for f in res.json()["features"]}
    assert {"skeleton", "chat", "models", "roundtable", "gateway", "execution", "packaging"} <= keys


def test_init_database_keeps_wal_and_avoids_readonly_under_concurrency(app_env):
    """回归：启动初始化后，并发新建多个会话同时写入不应出现「readonly database」。

    SQLite 在最后一个连接关闭时会删除 -wal / -shm 文件；若之后多个连接并发「首次」打开，
    竞争下个别连接会把 WAL 以只读方式打开并永久保持只读。init_database 的常驻连接让数据库
    始终处于打开状态，从而消除这个竞态。
    """
    from app.storage.models import Setting

    async def scenario() -> int:
        settings = get_settings()
        migrate(settings)
        await init_database(settings)
        try:
            # 常驻连接持有期间，WAL 文件保持在磁盘上（不会被「最后一个连接关闭」删除）
            wal = settings.db_path.with_name(settings.db_path.name + "-wal")
            assert wal.exists(), "初始化后应保持 -wal 文件存在"

            async def write(i: int) -> None:
                async with get_sessionmaker()() as session:
                    session.add(Setting(key=f"k{i}", value={"v": i}))
                    await session.commit()

            # 12 个会话并发首次打开连接并写入（超过池默认大小，会并发创建新连接）
            await asyncio.gather(*(write(i) for i in range(12)))

            async with get_sessionmaker()() as session:
                rows = (await session.execute(select(Setting))).scalars().all()
            return len(rows)
        finally:
            await dispose_engine()

    assert asyncio.run(scenario()) == 12
