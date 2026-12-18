from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from app.security.paths import (
    PathSecurityError,
    ensure_allowed_extension,
    is_within,
    resolve_safe_path,
)
from app.security.risk import RiskLevel, max_risk, parse_risk, requires_human_approval


@pytest.fixture()
def workspace(tmp_path) -> Path:
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "notes").mkdir()
    return root


def test_normal_relative_path_resolves_inside(workspace):
    p = resolve_safe_path(workspace, "notes/todo.md")
    assert p == (workspace / "notes" / "todo.md").resolve()


def test_nested_new_file_is_allowed(workspace):
    p = resolve_safe_path(workspace, "a/b/c/new.txt")
    assert is_within(workspace, p)


@pytest.mark.parametrize(
    "bad",
    [
        "../outside.txt",
        "notes/../../outside.txt",
        "..\\outside.txt",
        "notes/../../../Windows/win.ini",
    ],
)
def test_traversal_is_rejected(workspace, bad):
    with pytest.raises(PathSecurityError):
        resolve_safe_path(workspace, bad)


@pytest.mark.parametrize(
    "bad",
    [
        "C:\\Windows\\win.ini",
        "C:/Windows/win.ini",
        "/etc/passwd",
        "\\\\server\\share\\file.txt",
    ],
)
def test_absolute_paths_are_rejected(workspace, bad):
    with pytest.raises(PathSecurityError):
        resolve_safe_path(workspace, bad)


def test_empty_and_root_are_rejected(workspace):
    for bad in ["", ".", "./"]:
        with pytest.raises(PathSecurityError):
            resolve_safe_path(workspace, bad)


def test_colon_and_ads_are_rejected(workspace):
    with pytest.raises(PathSecurityError):
        resolve_safe_path(workspace, "notes/file.txt:hidden")


def test_symlink_inside_workspace_is_rejected(workspace, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    link = workspace / "link"
    try:
        os.symlink(outside, link, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("当前环境不允许创建符号链接")
    with pytest.raises(PathSecurityError):
        resolve_safe_path(workspace, "link/secret.txt")


def test_file_symlink_is_rejected(workspace, tmp_path):
    secret = tmp_path / "secret.txt"
    secret.write_text("top secret", encoding="utf-8")
    link = workspace / "innocent.txt"
    try:
        os.symlink(secret, link)
    except (OSError, NotImplementedError):
        pytest.skip("当前环境不允许创建符号链接")
    with pytest.raises(PathSecurityError):
        resolve_safe_path(workspace, "innocent.txt")


@pytest.mark.skipif(sys.platform != "win32", reason="junction 仅 Windows")
def test_junction_is_rejected(workspace, tmp_path):
    outside = tmp_path / "outside_junction_target"
    outside.mkdir()
    (outside / "secret.txt").write_text("x", encoding="utf-8")
    link = workspace / "junc"
    created = subprocess.run(
        ["cmd", "/c", "mklink", "/J", str(link), str(outside)],
        capture_output=True,
        text=True,
    )
    if created.returncode != 0:
        pytest.skip(f"无法创建 junction：{created.stderr or created.stdout}")
    try:
        with pytest.raises(PathSecurityError):
            resolve_safe_path(workspace, "junc/secret.txt")
    finally:
        subprocess.run(["cmd", "/c", "rmdir", str(link)], capture_output=True)


def test_symlinked_root_is_rejected(tmp_path):
    real = tmp_path / "real"
    real.mkdir()
    link = tmp_path / "linkroot"
    try:
        os.symlink(real, link, target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("当前环境不允许创建符号链接")
    with pytest.raises(PathSecurityError):
        resolve_safe_path(link, "a.txt")


def test_extension_whitelist(workspace):
    allowed = {".md", ".txt"}
    ensure_allowed_extension(Path("notes/a.md"), allowed)
    with pytest.raises(PathSecurityError):
        ensure_allowed_extension(Path("notes/a.exe"), allowed)
    with pytest.raises(PathSecurityError):
        ensure_allowed_extension(Path("notes/noext"), allowed)


def test_risk_levels():
    assert requires_human_approval(RiskLevel.HIGH) is True
    assert requires_human_approval(RiskLevel.MEDIUM) is True
    assert requires_human_approval(RiskLevel.MEDIUM, policy_allows_medium=True) is False
    assert requires_human_approval(RiskLevel.LOW) is False
    assert max_risk(RiskLevel.LOW, RiskLevel.HIGH) is RiskLevel.HIGH
    assert max_risk(RiskLevel.MEDIUM, RiskLevel.LOW) is RiskLevel.MEDIUM
    assert parse_risk("high") is RiskLevel.HIGH
    with pytest.raises(ValueError):
        parse_risk("critical")
