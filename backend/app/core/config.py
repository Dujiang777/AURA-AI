"""应用配置：全部来自环境变量（前缀 AURA_）或 .env，不包含任何密钥。"""

from __future__ import annotations

import os
import sys
from functools import lru_cache
from pathlib import Path

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_CORS_ORIGINS = [
    "http://localhost:1420",
    "http://127.0.0.1:1420",
    "tauri://localhost",
    "http://tauri.localhost",
]

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def default_data_dir() -> Path:
    """各平台的标准用户数据目录（AURA AI 自有子目录）。"""
    override = os.environ.get("AURA_DATA_DIR")
    if override:
        return Path(override)
    if sys.platform == "win32":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(base) / "AURA-AI"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "AURA-AI"
    xdg = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(xdg) / "aura-ai"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="AURA_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "AURA AI"
    version: str = "0.5.0"
    phase: str = "任务执行中心 · 项目 / 知识库 / 记忆 / 数据管理"

    host: str = "127.0.0.1"
    port: int = Field(default=8765, ge=1, le=65535)
    allow_external_bind: bool = False

    data_dir: Path = Field(default_factory=default_data_dir)

    # 由 Tauri 壳以环境变量注入；独立运行时自动生成并写入 runtime/auth_token
    auth_token: str | None = None

    cors_origins: list[str] = Field(default_factory=lambda: list(DEFAULT_CORS_ORIGINS))

    max_file_size_mb: int = 20
    log_level: str = "INFO"

    # 讨论室默认值与硬上限（环境变量 AURA_DISCUSSION_* 可覆盖）
    discussion_default_rounds: int = Field(default=2, ge=1, le=3)
    discussion_max_rounds: int = Field(default=3, ge=1, le=3)
    discussion_max_seats: int = Field(default=3, ge=1, le=4)
    discussion_token_budget: int = Field(default=24000, ge=200, le=200000)
    discussion_timeout_seconds: int = Field(default=240, ge=5, le=1800)

    # 多模型讨论模式默认值与硬上限（环境变量 AURA_DEBATE_* 可覆盖）
    debate_default_rounds: int = Field(default=1, ge=1, le=3)
    debate_max_rounds: int = Field(default=3, ge=1, le=3)
    debate_max_participants: int = Field(default=5, ge=1, le=8)
    debate_token_budget: int = Field(default=32000, ge=400, le=400000)
    debate_timeout_seconds: int = Field(default=300, ge=10, le=1800)
    debate_cost_budget: float = Field(default=0.0, ge=0.0, le=100000.0)  # 0 = 不限制费用

    @model_validator(mode="after")
    def _guard_bind_address(self) -> "Settings":
        if self.host not in LOOPBACK_HOSTS and not self.allow_external_bind:
            raise ValueError(
                f"拒绝绑定到非回环地址 {self.host!r}：本地服务默认只允许 127.0.0.1。"
                "如确有需要，请显式设置 AURA_ALLOW_EXTERNAL_BIND=1（不推荐）。"
            )
        if "*" in self.cors_origins:
            raise ValueError("CORS 不允许通配符 '*'")
        return self

    @property
    def db_path(self) -> Path:
        return self.data_dir / "aura.db"

    @property
    def workspace_root(self) -> Path:
        return self.data_dir / "workspace"

    @property
    def artifacts_dir(self) -> Path:
        return self.data_dir / "artifacts"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir / "backups"

    @property
    def logs_dir(self) -> Path:
        return self.data_dir / "logs"

    @property
    def runtime_dir(self) -> Path:
        return self.data_dir / "runtime"

    @property
    def tmp_dir(self) -> Path:
        return self.data_dir / "tmp"

    @property
    def checkpoints_path(self) -> Path:
        """LangGraph 编排状态检查点（SQLite），与业务库分开存放。"""
        return self.data_dir / "checkpoints.sqlite"

    def ensure_dirs(self) -> None:
        for d in (
            self.data_dir,
            self.workspace_root,
            self.artifacts_dir,
            self.backups_dir,
            self.logs_dir,
            self.runtime_dir,
            self.tmp_dir,
        ):
            d.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
