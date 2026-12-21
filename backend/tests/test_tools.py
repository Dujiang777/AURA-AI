"""命令策略与工具网关、文件沙箱、工具级审批（阶段四）。"""

from __future__ import annotations

import asyncio

import pytest

from app.security.commands import allowed_environment, describe_policy, judge_command, parse_command
from app.security.risk import RiskLevel


# --------------------------------------------------------------------------- 命令策略


def test_parse_command_rejects_metacharacters() -> None:
    for bad in ("git status; ls", "echo $(whoami)", "cat a | tee b", "echo hi > out", "echo `id`"):
        with pytest.raises(ValueError):
            parse_command(bad)


def test_judge_read_only_commands_are_low() -> None:
    v = judge_command(["git", "status"])
    assert v.decision == "allow" and v.risk is RiskLevel.LOW
    v2 = judge_command("python --version")
    assert v2.decision == "allow" and v2.risk is RiskLevel.LOW


def test_judge_write_commands_are_medium() -> None:
    v = judge_command(["python", "-m", "pytest"])
    assert v.decision == "allow" and v.risk is RiskLevel.MEDIUM


def test_judge_dangerous_commands_are_high() -> None:
    v = judge_command(["rm", "-rf", "notes.txt"])
    assert v.decision == "allow" and v.risk is RiskLevel.HIGH


def test_judge_denies_unknown_and_injection() -> None:
    assert judge_command("totally-unknown-tool").decision == "deny"
    assert judge_command("git status; rm -rf /").decision == "deny"
    assert judge_command("git push").decision == "deny"


def test_allowed_environment_strips_injection_vars() -> None:
    env = allowed_environment(
        {
            "PATH": "C:\\bin",
            "AURA_AUTH_TOKEN": "secret",
            "PYTHONPATH": "evil",
            "NODE_OPTIONS": "--require evil",
            "LANG": "C.UTF-8",
            "DEEPSEEK_API_KEY": "sk-xxx",
        }
    )
    assert env.get("PATH") == "C:\\bin"
    assert env.get("LANG") == "C.UTF-8"
    assert "AURA_AUTH_TOKEN" not in env
    assert "PYTHONPATH" not in env
    assert "NODE_OPTIONS" not in env
    assert "DEEPSEEK_API_KEY" not in env


def test_describe_policy_is_non_empty() -> None:
    rows = describe_policy()
    assert rows and all({"executable", "decision", "risk"} <= set(r) for r in rows)


# --------------------------------------------------------------------------- 文件工具 + 网关


@pytest.fixture()
def workspace(app_env, tmp_path):
    from app.core.config import get_settings
    from app.storage.db import migrate
    from app.tools.base import ToolContext

    migrate(get_settings())
    root = tmp_path / "ws"
    root.mkdir()
    # task_id 留空：工具中心手动调用不绑定任务（tool_calls.task_id 为外键，不能指向不存在的任务）
    return ToolContext(workspace_root=root, task_id="", step_id="manual")


def test_write_read_roundtrip(workspace) -> None:
    from app.tools.gateway import execute

    result = asyncio.run(execute("write_file", {"path": "notes.md", "content": "# hi"}, workspace))
    assert result.ok
    assert result.risk is RiskLevel.MEDIUM
    read = asyncio.run(execute("read_file", {"path": "notes.md"}, workspace))
    assert read.ok and read.data["content"].startswith("# hi")


def test_path_traversal_rejected(workspace) -> None:
    from app.tools.base import ToolError, ReadFileArgs
    from app.tools.file_tools import read_file

    with pytest.raises(ToolError) as exc:
        asyncio.run(read_file(ReadFileArgs(path="..\\secret.txt"), workspace))
    assert exc.value.code == "path_denied"

    from app.tools.gateway import execute

    result = asyncio.run(execute("read_file", {"path": "../outside.txt"}, workspace))
    assert result.ok is False
    assert result.error_code == "path_denied"


def test_delete_file_requires_high_risk_and_approval(workspace) -> None:
    from app.tools.gateway import execute

    asyncio.run(execute("write_file", {"path": "gone.txt", "content": "x"}, workspace))
    result = asyncio.run(execute("delete_file", {"path": "gone.txt"}, workspace))
    assert result.needs_approval is True
    assert result.approval_id
    assert result.error_code == "awaiting_approval"
    # 未批准前文件仍在
    assert (workspace.workspace_root / "gone.txt").exists()


def test_unknown_tool_raises(workspace) -> None:
    from app.tools.gateway import GatewayError, execute

    with pytest.raises(GatewayError) as exc:
        asyncio.run(execute("not_a_tool", {}, workspace))
    assert exc.value.code == "unknown_tool"


def test_allowlist_blocks_tool(workspace) -> None:
    from app.tools.gateway import GatewayError, execute

    with pytest.raises(GatewayError) as exc:
        asyncio.run(execute("write_file", {"path": "a.md", "content": "x"}, workspace, allowlist=["read_file"]))
    assert exc.value.code == "not_allowed"


def test_sanitize_scrubs_secrets() -> None:
    from app.tools.sanitize import sanitize_output

    text = "api_key=sk-abcdefghijklmnop123456 and Bearer abcdefghijklmnopqrstuv"
    out = sanitize_output(text)
    assert "sk-abcdefghijklmnop123456" not in out
    assert "abcdefghijklmnopqrstuv" not in out
    assert "[REDACTED]" in out


def test_run_command_executes_readonly(workspace) -> None:
    from app.tools.gateway import execute

    result = asyncio.run(execute("run_command", {"command": ["echo", "hello-aura"]}, workspace))
    assert result.ok
    assert "hello-aura" in (result.data.get("stdout") or "")


def test_run_command_denies_injection(workspace) -> None:
    from app.tools.gateway import GatewayError, execute

    with pytest.raises(GatewayError) as exc:
        asyncio.run(execute("run_command", {"command": "echo hi; rm -rf /"}, workspace))
    assert exc.value.code in {"command_denied", "bad_args"}


# --------------------------------------------------------------------------- 工具级审批


def test_approval_lifecycle_one_time_consume(app_env) -> None:
    from app.approvals.service import (
        ApprovalError,
        consume_once,
        create_tool_approval,
        decide_approval,
        is_expired,
    )
    from app.core.config import get_settings
    from app.storage.db import get_sessionmaker, migrate
    from app.storage.models import ToolCall, new_id

    migrate(get_settings())

    async def run() -> None:
        async with get_sessionmaker()() as session:
            approval = await create_tool_approval(
                session,
                task_id=None,
                tool_call_id=None,
                action="tool.delete_file",
                target="gone.txt",
                reason="高风险",
                risk_level="high",
            )
            assert approval.status == "pending"
            assert not is_expired(approval)
            call_id = new_id()
            session.add(
                ToolCall(
                    id=call_id,
                    task_id=None,
                    step_id="s1",
                    tool_name="delete_file",
                    args={"path": "gone.txt"},
                    status="pending",
                    risk_level="high",
                    approval_id=approval.id,
                )
            )
            await session.commit()

            approved = await decide_approval(session, approval.id, decision="approve", note="ok")
            assert approved.status == "approved"
            with pytest.raises(ApprovalError):
                await decide_approval(session, approval.id, decision="reject")

            call = await consume_once(session, call_id)
            assert call.status == "running"
            with pytest.raises(ApprovalError):
                await consume_once(session, call_id)

    asyncio.run(run())


def test_approval_expiry(app_env) -> None:
    from app.approvals.service import APPROVAL_TTL_MS, decide_approval, is_expired
    from app.core.config import get_settings
    from app.storage.db import get_sessionmaker, migrate
    from app.storage.models import Approval, now_ms

    migrate(get_settings())

    async def run() -> None:
        async with get_sessionmaker()() as session:
            row = Approval(
                task_id=None,
                risk_level="high",
                action="tool.delete_file",
                target="x",
                reason="r",
                requested_by="executor",
                status="pending",
                created_at=now_ms() - APPROVAL_TTL_MS - 1000,
            )
            session.add(row)
            await session.commit()
            await session.refresh(row)
            assert is_expired(row)
            with pytest.raises(Exception):
                await decide_approval(session, row.id, decision="approve")

    asyncio.run(run())


def test_gateway_creates_approval_for_high_risk_then_executes_after_decision(app_env, workspace) -> None:
    from app.approvals.service import decide_approval
    from app.storage.db import get_sessionmaker
    from app.storage.models import Approval
    from app.tools.gateway import execute, execute_after_approval

    async def run() -> None:
        await execute("write_file", {"path": "target.md", "content": "data"}, workspace)
        pending = await execute("delete_file", {"path": "target.md"}, workspace)
        assert pending.needs_approval and pending.approval_id
        assert (workspace.workspace_root / "target.md").exists()

        async with get_sessionmaker()() as session:
            row = await session.get(Approval, pending.approval_id)
            assert row is not None and row.status == "pending"
            await decide_approval(session, pending.approval_id, decision="approve")

        tool_call_id = pending.data.get("tool_call_id")
        assert tool_call_id
        result = await execute_after_approval(tool_call_id, workspace)
        assert result.ok
        assert not (workspace.workspace_root / "target.md").exists()

    asyncio.run(run())


def test_tool_catalog_marks_planned_capabilities() -> None:
    from app.tools.registry import describe_registry

    data = describe_registry()
    names = {t["name"] for t in data["tools"]}
    assert {"list_dir", "read_file", "write_file", "delete_file", "run_command", "http_fetch", "mcp_call"} <= names
    planned = {p["key"] for p in data["permissions"] if p.get("status") == "planned"}
    assert planned == {"browser"}
    assert "network" not in planned and "mcp" not in planned
