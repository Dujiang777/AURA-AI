"""终端命令策略：绝不把不受限制的 Shell 交给模型。

- 不经过 shell 解释：调用方必须用 `asyncio.create_subprocess_exec(argv...)` 直接执行参数数组；
- 本模块只做「解析 → 判定」：默认拒绝未知命令，按白名单给出风险等级；
- 管道 / 重定向 / 命令替换等元字符在解析阶段直接拒绝。
"""

from __future__ import annotations

import re
import shlex
from dataclasses import dataclass
from typing import Literal

from .risk import RiskLevel

# 出现在任何参数片段中即拒绝（Windows / POSIX 通用的注入面）：管道、重定向、命令替换、换行
_SHELL_METACHAR = re.compile(r"[;&|`$<>\n\r\x00]")
_ENV_ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")

PolicyDecision = Literal["allow", "deny"]


@dataclass(frozen=True)
class CommandVerdict:
    decision: PolicyDecision
    risk: RiskLevel
    reason: str
    executable: str
    args: tuple[str, ...]


@dataclass(frozen=True)
class CommandRule:
    executable: str  # 小写 basename，例如 git / python / pytest
    risk: RiskLevel
    decision: PolicyDecision = "allow"
    # 允许的子命令（argv[1]）；None 表示任意后续参数（仍受元字符约束）
    subcommands: frozenset[str] | None = None
    note: str = ""


# 只读白名单 → low
_READ_RULES: tuple[CommandRule, ...] = (
    CommandRule("git", RiskLevel.LOW, subcommands=frozenset({"status", "diff", "log", "show", "branch", "remote", "rev-parse"}), note="Git 只读查询"),
    CommandRule("dir", RiskLevel.LOW, note="列目录"),
    CommandRule("ls", RiskLevel.LOW, note="列目录"),
    CommandRule("cat", RiskLevel.LOW, note="读文件（仍受路径沙箱约束的调用方负责）"),
    CommandRule("python", RiskLevel.LOW, subcommands=frozenset({"--version", "-V"}), note="Python 版本"),
    CommandRule("node", RiskLevel.LOW, subcommands=frozenset({"--version", "-v"}), note="Node 版本"),
    CommandRule("where", RiskLevel.LOW, note="查找可执行文件"),
    CommandRule("which", RiskLevel.LOW, note="查找可执行文件"),
    CommandRule("echo", RiskLevel.LOW, note="回显（无副作用）"),
    CommandRule("pytest", RiskLevel.LOW, subcommands=frozenset({"--version"}), note="pytest 版本"),
)

# 受控写入 → medium
_WRITE_RULES: tuple[CommandRule, ...] = (
    CommandRule("git", RiskLevel.MEDIUM, subcommands=frozenset({"add", "commit", "checkout", "switch", "restore", "stash", "pull", "fetch", "merge", "rebase", "tag"}), note="Git 写操作"),
    CommandRule("python", RiskLevel.MEDIUM, subcommands=frozenset({"-m", "-c"}), note="运行 Python 模块 / 片段"),
    CommandRule("pytest", RiskLevel.MEDIUM, note="运行测试"),
    CommandRule("npm", RiskLevel.MEDIUM, subcommands=frozenset({"install", "ci", "test", "run", "build", "audit"}), note="npm 脚本"),
    CommandRule("pnpm", RiskLevel.MEDIUM, subcommands=frozenset({"install", "test", "run", "build"}), note="pnpm 脚本"),
    CommandRule("pip", RiskLevel.MEDIUM, subcommands=frozenset({"install", "show", "list"}), note="pip 安装 / 查询"),
    CommandRule("dotnet", RiskLevel.MEDIUM, subcommands=frozenset({"build", "test", "restore"}), note=".NET 构建"),
    CommandRule("cargo", RiskLevel.MEDIUM, subcommands=frozenset({"build", "test", "check", "fmt"}), note="Cargo 构建"),
)

# 危险名单 → high（一律审批）
_HIGH_RULES: tuple[CommandRule, ...] = (
    CommandRule("rm", RiskLevel.HIGH, note="删除文件"),
    CommandRule("del", RiskLevel.HIGH, note="删除文件"),
    CommandRule("rmdir", RiskLevel.HIGH, note="删除目录"),
    CommandRule("rd", RiskLevel.HIGH, note="删除目录"),
    CommandRule("mv", RiskLevel.HIGH, note="移动 / 重命名"),
    CommandRule("cp", RiskLevel.HIGH, note="复制覆盖"),
    CommandRule("remove-item", RiskLevel.HIGH, note="PowerShell 删除"),
    CommandRule("format", RiskLevel.HIGH, note="格式化磁盘"),
    CommandRule("shutdown", RiskLevel.HIGH, note="关机"),
    CommandRule("taskkill", RiskLevel.HIGH, note="结束进程"),
    CommandRule("reg", RiskLevel.HIGH, note="注册表"),
    CommandRule("regedit", RiskLevel.HIGH, note="注册表编辑器"),
    CommandRule("net", RiskLevel.HIGH, note="账户 / 服务管理"),
    CommandRule("sc", RiskLevel.HIGH, note="服务控制"),
    CommandRule("schtasks", RiskLevel.HIGH, note="计划任务"),
    CommandRule("powershell", RiskLevel.HIGH, note="PowerShell（任意脚本面过大）"),
    CommandRule("pwsh", RiskLevel.HIGH, note="PowerShell"),
    CommandRule("cmd", RiskLevel.HIGH, note="cmd.exe"),
    CommandRule("bash", RiskLevel.HIGH, note="任意 shell"),
    CommandRule("sh", RiskLevel.HIGH, note="任意 shell"),
    CommandRule("curl", RiskLevel.HIGH, note="任意出网"),
    CommandRule("wget", RiskLevel.HIGH, note="任意出网"),
    CommandRule("certutil", RiskLevel.HIGH, note="可被用于下载 / 编解码"),
    CommandRule("bitsadmin", RiskLevel.HIGH, note="可被用于下载"),
    CommandRule("chmod", RiskLevel.HIGH, note="改权限"),
    CommandRule("chown", RiskLevel.HIGH, note="改属主"),
    CommandRule("sudo", RiskLevel.HIGH, note="提权"),
    CommandRule("runas", RiskLevel.HIGH, note="提权"),
)

# 永远拒绝（无论风险）
_DENY_RULES: tuple[CommandRule, ...] = (
    CommandRule("format", RiskLevel.HIGH, decision="deny", note="格式化磁盘直接拒绝"),
    CommandRule("mkfs", RiskLevel.HIGH, decision="deny", note="格式化文件系统直接拒绝"),
    CommandRule("diskpart", RiskLevel.HIGH, decision="deny", note="磁盘分区直接拒绝"),
    CommandRule("cipher", RiskLevel.HIGH, decision="deny", note="磁盘加密 / 擦除直接拒绝"),
)

_ALL_RULES: tuple[CommandRule, ...] = _DENY_RULES + _HIGH_RULES + _WRITE_RULES + _READ_RULES


def parse_command(command: str | list[str]) -> tuple[str, tuple[str, ...]]:
    """把命令行解析为 (executable, args)。拒绝元字符与空命令。"""
    if isinstance(command, (list, tuple)):
        parts = [str(p) for p in command]
    else:
        raw = str(command or "").strip()
        if not raw:
            raise ValueError("命令不能为空")
        try:
            parts = shlex.split(raw, posix=True)
        except ValueError as exc:
            raise ValueError(f"命令解析失败：{exc}") from exc
    if not parts:
        raise ValueError("命令不能为空")
    for part in parts:
        if _SHELL_METACHAR.search(part):
            raise ValueError(f"命令参数包含不允许的 shell 元字符：{part!r}")
        if "\x00" in part:
            raise ValueError("命令参数包含非法字符")
    exe = parts[0].strip().strip('"').lower()
    # Windows 路径形式的可执行文件取 basename
    if "/" in exe or "\\" in exe:
        exe = exe.replace("\\", "/").rsplit("/", 1)[-1]
    if exe.endswith(".exe"):
        exe = exe[: -len(".exe")]
    return exe, tuple(parts[1:])


def _match_rule(exe: str, args: tuple[str, ...]) -> CommandRule | None:
    candidates = [r for r in _ALL_RULES if r.executable == exe]
    if not candidates:
        return None
    sub = args[0].lstrip("-").lower() if args and not args[0].startswith("-") else (
        args[0].lower() if args and args[0].startswith("-") else ""
    )
    # 先找子命令精确匹配（更具体的规则优先，例如 git status → low 而不是 git 写操作）
    for rule in candidates:
        if rule.subcommands is None:
            continue
        if not args:
            if not rule.subcommands:
                return rule
            continue
        first = args[0].lower()
        if first in rule.subcommands or f"-{first}" in rule.subcommands or first.lstrip("-") in rule.subcommands:
            return rule
    # 无子命令约束的规则
    for rule in candidates:
        if rule.subcommands is None:
            return rule
        if not rule.subcommands and not args:
            return rule
    # 有子命令约束但不匹配 → 不允许
    return candidates[0] if candidates[0].decision == "deny" else None


def judge_command(command: str | list[str]) -> CommandVerdict:
    """判定一条命令：默认拒绝未知命令；返回决策与风险等级。"""
    try:
        exe, args = parse_command(command)
    except ValueError as exc:
        return CommandVerdict("deny", RiskLevel.HIGH, str(exc), "", ())

    # 环境变量赋值形式（FOO=bar cmd）不允许直接出现在 argv[0]
    if _ENV_ASSIGN.match(exe):
        return CommandVerdict("deny", RiskLevel.HIGH, "不允许在命令中内联环境变量赋值", exe, args)

    rule = _match_rule(exe, args)
    if rule is None:
        return CommandVerdict(
            "deny",
            RiskLevel.HIGH,
            f"未知或未授权的命令「{exe}」，已拒绝（命令策略默认拒绝）",
            exe,
            args,
        )
    if rule.decision == "deny":
        return CommandVerdict("deny", RiskLevel.HIGH, f"命令「{exe}」被策略明确拒绝：{rule.note}", exe, args)
    return CommandVerdict("allow", rule.risk, rule.note or f"命中策略：{exe}", exe, args)


def allowed_environment(base: dict[str, str] | None = None) -> dict[str, str]:
    """构造子进程环境：只透传白名单变量，清空注入型变量。"""
    allow = {
        "PATH",
        "PATHEXT",
        "SYSTEMROOT",
        "SYSTEMDRIVE",
        "WINDIR",
        "COMSPEC",
        "TEMP",
        "TMP",
        "HOME",
        "USERPROFILE",
        "LANG",
        "LC_ALL",
        "PYTHONIOENCODING",
        "PYTHONUTF8",
        "NUMBER_OF_PROCESSORS",
        "OS",
        "PROCESSOR_ARCHITECTURE",
    }
    inject = {
        "PYTHONPATH",
        "NODE_OPTIONS",
        "LD_PRELOAD",
        "DYLD_INSERT_LIBRARIES",
        "AURA_AUTH_TOKEN",
        "DEEPSEEK_API_KEY",
        "OPENAI_API_KEY",
        "ANTHROPIC_API_KEY",
        "GOOGLE_API_KEY",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "ALL_PROXY",
    }
    src = dict(base or {})
    out = {k: v for k, v in src.items() if k.upper() in {a.upper() for a in allow} and k not in inject}
    for bad in inject:
        out.pop(bad, None)
    return out


def describe_policy() -> list[dict[str, str]]:
    """供「工具中心」展示的策略摘要（不含可被滥用的完整绕过细节）。"""
    rows: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for rule in _ALL_RULES:
        key = (rule.executable, rule.decision)
        if key in seen:
            continue
        seen.add(key)
        rows.append(
            {
                "executable": rule.executable,
                "decision": rule.decision,
                "risk": rule.risk.value,
                "note": rule.note,
            }
        )
    rows.sort(key=lambda r: (r["decision"] != "deny", r["executable"]))
    return rows
