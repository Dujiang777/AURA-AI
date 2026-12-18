"""SQLite 引擎、会话工厂、迁移入口与数据库体检。"""

from __future__ import annotations

import sqlite3
from collections.abc import AsyncIterator
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine

from ..core.config import Settings, get_settings

_engine_cache: tuple[str, AsyncEngine] | None = None
_sessionmaker_cache: tuple[str, async_sessionmaker[AsyncSession]] | None = None
_keeper_conn: AsyncConnection | None = None

BACKEND_DIR = Path(__file__).resolve().parents[2]


def async_url(db_path: Path) -> str:
    return f"sqlite+aiosqlite:///{db_path.as_posix()}"


def sync_url(db_path: Path) -> str:
    return f"sqlite:///{db_path.as_posix()}"


def migrate(settings: Settings | None = None) -> None:
    """执行 Alembic 迁移到最新版本（幂等）。"""
    settings = settings or get_settings()
    settings.ensure_dirs()
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    cfg.set_main_option("sqlalchemy.url", sync_url(settings.db_path))
    command.upgrade(cfg, "head")


def get_engine() -> AsyncEngine:
    global _engine_cache
    settings = get_settings()
    key = str(settings.db_path)
    if _engine_cache and _engine_cache[0] == key:
        return _engine_cache[1]
    settings.ensure_dirs()
    engine = create_async_engine(
        async_url(settings.db_path),
        future=True,
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine.sync_engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, _record) -> None:  # pragma: no cover - driver 回调
        # 注意：不要在这里执行 PRAGMA journal_mode=WAL。
        # 切换日志模式会做独占锁切换，多个新连接并发首次打开时可能留下只读 WAL 句柄
        # （后续写入报 "attempt to write a readonly database"）。WAL 只在启动时由
        # init_database() 切换一次，并保留常驻连接防止 -wal/-shm 被删除。
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.close()

    _engine_cache = (key, engine)
    return engine


async def init_database(settings: Settings | None = None) -> None:
    """启动时初始化数据库：切换 WAL 并持有一条常驻连接。

    SQLite 在最后一个连接关闭时会删除 -wal / -shm 文件；若之后多个并发请求同时「首次」
    打开数据库，竞争下个别连接会把 WAL 句柄以只读方式打开并一直保持只读，导致后续写入
    随机报 `attempt to write a readonly database`（Windows + SQLite 3.53 实测可复现）。
    常驻连接让数据库在整个进程生命周期内保持打开，从根源上消除该竞态。
    """
    global _keeper_conn
    settings = settings or get_settings()
    settings.ensure_dirs()
    engine = get_engine()
    conn = await engine.connect()
    try:
        await conn.exec_driver_sql("PRAGMA journal_mode=WAL")
        # 真正读一次库，触发 WAL 索引与 -wal/-shm 文件建立，常驻连接会一直持有它们
        await conn.exec_driver_sql("SELECT count(*) FROM sqlite_master")
        await conn.commit()
    except Exception:
        await conn.close()
        raise
    _keeper_conn = conn


def get_sessionmaker() -> async_sessionmaker[AsyncSession]:
    global _sessionmaker_cache
    settings = get_settings()
    key = str(settings.db_path)
    if _sessionmaker_cache and _sessionmaker_cache[0] == key:
        return _sessionmaker_cache[1]
    sm = async_sessionmaker(get_engine(), expire_on_commit=False, class_=AsyncSession)
    _sessionmaker_cache = (key, sm)
    return sm


async def session_scope() -> AsyncIterator[AsyncSession]:
    async with get_sessionmaker()() as session:
        yield session


async def dispose_engine() -> None:
    """测试与退出时释放常驻连接与连接池。"""
    global _engine_cache, _sessionmaker_cache, _keeper_conn
    if _keeper_conn is not None:
        try:
            await _keeper_conn.close()
        except Exception:  # noqa: BLE001 - 关闭阶段的事件循环/连接异常不应阻塞退出
            pass
        _keeper_conn = None
    if _engine_cache:
        await _engine_cache[1].dispose()
    _engine_cache = None
    _sessionmaker_cache = None


def db_stats(settings: Settings | None = None) -> dict:
    """不经过 ORM 的体检：文件是否存在、各表行数、完整性检查结果。"""
    settings = settings or get_settings()
    path = settings.db_path
    if not path.exists():
        return {"ok": False, "path": str(path), "error": "数据库文件不存在", "tables": {}}
    try:
        conn = sqlite3.connect(str(path))
        try:
            integrity = conn.execute("PRAGMA integrity_check").fetchone()
            names = [
                row[0]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' "
                    "AND name NOT LIKE 'sqlite_%' AND name != 'alembic_version' ORDER BY name"
                )
            ]
            counts = {name: conn.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0] for name in names}
        finally:
            conn.close()
        return {
            "ok": bool(integrity and integrity[0] == "ok"),
            "path": str(path),
            "size_bytes": path.stat().st_size,
            "tables": counts,
        }
    except sqlite3.Error as exc:  # pragma: no cover - 损坏场景在阶段六扩展恢复用例
        return {"ok": False, "path": str(path), "error": str(exc), "tables": {}}
