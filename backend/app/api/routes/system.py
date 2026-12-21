"""系统状态接口：给前端提供真实的运行信息（阶段、数据库体检、安全配置）。"""

from __future__ import annotations

import platform
import sys

from fastapi import APIRouter

from ...core.config import get_settings
from ...core.environment import environment_snapshot
from ...security.credentials import keyring_available, keyring_backend_name
from ...storage.db import db_stats

router = APIRouter(prefix="/system", tags=["system"])

# 各模块的真实状态：只有已交付的阶段为 ready，其余明确标为 planned（不允许伪装成已完成）
FEATURE_MATRIX: list[dict[str, str]] = [
    {"key": "skeleton", "title": "桌面壳 · 本地后端 · 数据库", "phase": "阶段一", "status": "ready"},
    {"key": "chat", "title": "AI 对话与流式输出", "phase": "阶段二", "status": "ready"},
    {"key": "models", "title": "模型中心与系统凭据库", "phase": "阶段二", "status": "ready"},
    {"key": "roundtable", "title": "AI 讨论室与多智能体编排", "phase": "阶段三", "status": "ready"},
    {"key": "debate", "title": "多模型讨论模式与供应商中心", "phase": "升级", "status": "ready"},
    {"key": "gateway", "title": "Tool Gateway 与工具集", "phase": "阶段四", "status": "ready"},
    {"key": "execution", "title": "任务树 · 执行进度 · 暂停恢复", "phase": "阶段五", "status": "ready"},
    {"key": "knowledge", "title": "项目与知识库（导入 / 切片 / 检索）", "phase": "阶段五", "status": "ready"},
    {"key": "memory", "title": "四层记忆（项目记忆 / 用户偏好显式保存）", "phase": "阶段五", "status": "ready"},
    {"key": "data_admin", "title": "数据备份 / 导出 / 清除", "phase": "阶段五", "status": "ready"},
    {"key": "sidecar", "title": "PyInstaller sidecar 打包", "phase": "阶段六", "status": "ready"},
    {"key": "wizard", "title": "WebView2 检测 · 首次启动向导", "phase": "阶段六", "status": "ready"},
    {"key": "workspace", "title": "工作空间（目录树 / 文件审计 / 备份）", "phase": "阶段六", "status": "ready"},
    {"key": "prompt_admin", "title": "席位系统提示词后台可改", "phase": "阶段六", "status": "ready"},
    {"key": "packaging", "title": "Windows 安装包编译（NSIS / MSI，需 Rust/MSVC 环境）", "phase": "阶段六", "status": "partial"},
    {"key": "doc_extract", "title": "PDF / DOCX / Markdown 文档导入提取", "phase": "阶段七", "status": "ready"},
    {"key": "bm25_search", "title": "知识库 BM25 检索（jieba 分词 + 标题加权）", "phase": "阶段七", "status": "ready"},
    {"key": "task_tree_edit", "title": "任务树编辑（步骤增删改 / 手动跳过）", "phase": "阶段七", "status": "ready"},
    {"key": "data_restore", "title": "导出数据导入恢复（dry-run 先行）", "phase": "阶段七", "status": "ready"},
    {"key": "workflows", "title": "工作流（步骤 DAG / 拓扑执行 / 运行可视化）", "phase": "阶段七", "status": "ready"},
    {"key": "mcp", "title": "MCP 管理（stdio / Streamable HTTP · 工具发现 · 高风险审批调用）", "phase": "增量", "status": "ready"},
]


@router.get("/environment")
async def system_environment() -> dict:
    """环境体检：WebView2、数据目录、打包形态、凭据库、数据库。"""
    return environment_snapshot(get_settings())


@router.get("/status")
async def system_status() -> dict:
    settings = get_settings()
    stats = db_stats(settings)
    return {
        "app": {"name": settings.app_name, "version": settings.version, "phase": settings.phase},
        "platform": {
            "os": platform.system(),
            "release": platform.release(),
            "python": sys.version.split()[0],
        },
        "paths": {
            "data_dir": str(settings.data_dir),
            "db": str(settings.db_path),
            "workspace": str(settings.workspace_root),
            "artifacts": str(settings.artifacts_dir),
        },
        "database": stats,
        "security": {
            "auth": "bearer",
            "bind": settings.host,
            "port": settings.port,
            "cors_origins": settings.cors_origins,
            "max_file_size_mb": settings.max_file_size_mb,
        },
        "credentials": {
            "backend": keyring_backend_name(),
            "available": keyring_available(),
            "service": "AURA-AI",
        },
        "discussion": {
            "default_rounds": settings.discussion_default_rounds,
            "max_rounds": settings.discussion_max_rounds,
            "max_seats": settings.discussion_max_seats,
            "token_budget": settings.discussion_token_budget,
            "timeout_seconds": settings.discussion_timeout_seconds,
        },
        "debate": {
            "default_rounds": settings.debate_default_rounds,
            "max_rounds": settings.debate_max_rounds,
            "max_participants": settings.debate_max_participants,
            "token_budget": settings.debate_token_budget,
            "timeout_seconds": settings.debate_timeout_seconds,
            "cost_budget": settings.debate_cost_budget,
        },
        "features": FEATURE_MATRIX,
    }


@router.get("/features")
async def system_features() -> dict:
    return {"features": FEATURE_MATRIX}
