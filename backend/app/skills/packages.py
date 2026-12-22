"""Portable Agent Skills with a strictly data-only AURA manifest."""

import base64
import binascii
import io
import json
import re
import stat
import zipfile
from typing import Literal

import yaml
from fastapi import HTTPException
from jsonschema import Draft202012Validator, SchemaError
from packaging.version import Version
from pydantic import BaseModel, ConfigDict, Field, ValidationError

CATEGORIES = [
    "编程开发",
    "网站开发",
    "数据分析",
    "文档处理",
    "PPT 制作",
    "Excel 自动化",
    "市场研究",
    "SEO 优化",
    "内容创作",
    "图片处理",
    "视频处理",
    "浏览器自动化",
    "系统管理",
    "自定义技能",
]
NAME = r"[a-z0-9]+(?:-[a-z0-9]+)*"
LIMIT = 1024 * 1024
TOOL = r"(?:read_file|list_dir|mcp:[\w.-]{1,64}/[\w.-]{1,80})"
VPATH = {
    "schemas/input.json": "input_schema",
    "schemas/output.json": "output_schema",
    "workflows/main.json": "workflow",
    "examples/examples.json": "examples",
    "tests/cases.json": "tests",
    "scripts/transform.json": "transform",
}


def check(ok, msg="技能包无效", status=400):
    if not ok:
        raise HTTPException(status, msg)


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, sort_keys=True, allow_nan=False)


def standard():
    return {
        "type": "object",
        "properties": {"text": {"type": "string", "minLength": 1, "maxLength": 60000}},
        "required": ["text"],
        "additionalProperties": False,
    }


class Case(BaseModel):
    model_config = ConfigDict(extra="forbid")
    input: dict
    expected: str = Field("", max_length=2000)
    contains: list[str] = Field(default_factory=list, max_length=20)


class Package(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(max_length=64, pattern="^" + NAME + "$")
    title: str = Field("", max_length=80)
    description: str = Field(min_length=1, max_length=1024)
    category: str = "自定义技能"
    version: str = Field("1.0.0", pattern=r"^\d{1,5}\.\d{1,5}(?:\.\d{1,5})?$")
    author: str = Field("未署名", max_length=120)
    source: str = Field("", max_length=250)
    instructions: str = Field(min_length=1, max_length=30000)
    workflow: list[str] = Field(default_factory=list, max_length=20)
    keywords: list[str] = Field(default_factory=list, max_length=30)
    models: list[str] = Field(default_factory=list, max_length=32)
    tools: list[str] = Field(default_factory=list, max_length=12)
    permissions: list[str] = Field(default_factory=list, max_length=12)
    dependencies: list[str] = Field(default_factory=list, max_length=20)
    examples: list[Case] = Field(default_factory=list, max_length=20)
    tests: list[Case] = Field(default_factory=list, max_length=20)
    input_schema: dict = Field(default_factory=standard)
    output_schema: dict = Field(default_factory=standard)
    changelog: str = Field("", max_length=2000)
    frontmatter: dict = Field(default_factory=dict)
    resources: dict[str, str] = Field(default_factory=dict)
    transform: list[
        Literal["trim", "lower", "upper", "unique-lines", "sort-lines", "number-lines"]
    ] = Field(default_factory=list, max_length=12)
    artifact: Literal["", "pptx", "html", "xlsx", "docx"] = ""
    analysis: Literal["", "python", "data"] = ""


def validate_data(data, schema, kind):
    error = next(Draft202012Validator(schema).iter_errors(data), None)
    if error:
        path = ".".join(str(i) for i in error.absolute_path) or "根对象"
        raise HTTPException(422, f"{kind}不符合 Schema · {path} / {error.validator}")


def safe_schema(schema):
    # Deliberately omit references, regex and combinators. No network resolvers.
    def visit(node, level):
        check(level <= 6 and isinstance(node, dict), "Schema 层级过深")
        keys = {
            "type",
            "description",
            "title",
            "enum",
            "properties",
            "required",
            "additionalProperties",
            "items",
            "minItems",
            "maxItems",
            "minLength",
            "maxLength",
            "minimum",
            "maximum",
            "default",
        }
        check(
            set(node) <= keys and isinstance(node.get("type"), str),
            "Schema 只支持本地基本类型、属性、必填项、枚举和长度范围",
        )
        check(
            isinstance(node.get("additionalProperties", False), bool),
            "不支持嵌套附加属性",
        )
        check(isinstance(node.get("properties", {}), dict), "Schema 属性必须是对象")
        for sub in node.get("properties", {}).values():
            visit(sub, level + 1)
        if "items" in node:
            visit(node["items"], level + 1)

    check(
        schema.get("type") == "object" and len(dump(schema)) <= 12000,
        "输入和输出应为对象 Schema",
    )
    visit(schema, 0)
    try:
        Draft202012Validator.check_schema(schema)
    except SchemaError:
        raise HTTPException(422, "Schema 定义无效") from None


def path_ok(path):
    parts = path.split("/")
    check(
        len(path) <= 160
        and len(parts) <= 6
        and all(
            re.fullmatch(r"[\w-][\w .-]*", p)
            and not p.endswith((".", " "))
            and p.split(".")[0].lower()
            not in {
                "con",
                "aux",
                "nul",
                "prn",
                *(f"com{i}" for i in range(10)),
                *(f"lpt{i}" for i in range(10)),
            }
            for p in parts
        ),
        "存在不安全的文件路径",
    )


def parse(raw):
    try:
        check(len(dump(raw).encode()) <= LIMIT, "技能包上限为 1 MB")
        p = Package.model_validate(raw)
        p.title = p.title or p.name
        check(p.category in CATEGORIES, "分类不在技能市场中")
        for k in p.keywords + p.models + p.workflow:
            check(0 < len(k) <= 1200, "流程、模型或关键词长度不符")
        check(
            set(p.frontmatter)
            <= {"metadata", "compatibility", "license", "allowed-tools"},
            "不支持的头部属性",
        )
        meta = p.frontmatter.get("metadata", {})
        check(
            isinstance(meta, dict)
            and all(isinstance(k, str) and isinstance(v, str) for k, v in meta.items()),
            "metadata 应为字符串映射",
        )
        for key in ("license", "compatibility", "allowed-tools"):
            check(isinstance(p.frontmatter.get(key, ""), str), "无效的 SKILL.md 字段")
        check(len(p.frontmatter.get("compatibility", "")) <= 500, "兼容性说明过长")
        for tool in p.tools:
            check(re.fullmatch(TOOL, tool), "只允许读取工作区或审批指定的 MCP 工具")
        required = {
            "mcp" if tool.startswith("mcp:") else "workspace.read" for tool in p.tools
        }
        check(
            set(p.permissions) == required,
            "权限须与工具对应，支持 workspace.read 和 mcp",
        )
        for dep in p.dependencies:
            check(
                re.fullmatch(NAME + r"(?:>=\d{1,5}\.\d{1,5}(?:\.\d{1,5})?)?", dep)
                and dep.split(">=")[0] != p.name,
                "依赖须使用技能名或 name>=1.0.0",
            )
        safe_schema(p.input_schema)
        safe_schema(p.output_schema)
        for c in p.tests + p.examples:
            validate_data(c.input, p.input_schema, "示例或测试输入")
        check(
            len(p.resources) <= 48
            and len({k.casefold() for k in p.resources}) == len(p.resources),
            "资源数量或文件名重复",
        )
        for k, v in p.resources.items():
            path_ok(k)
            check(
                (
                    k.startswith(("references/", "assets/", "examples/", "tests/"))
                    and k.lower().endswith((".md", ".txt", ".csv", ".json"))
                    or k in ("LICENSE", "LICENSE.txt", "LICENSE.md", "README.md")
                )
                and k.casefold() not in VPATH
                and "\x00" not in v,
                "仅接受文本资源和受限的 JSON 转换脚本",
            )
        check(
            not re.search(
                r"(?i)(?:sk-[a-zA-Z0-9_-]{16,}|-----BEGIN [^\\]*PRIVATE KEY-----|(?:password|api[_-]?key|secret|token)\\?[\"']?\s*[:=]\s*\\?[\"']?[a-zA-Z0-9._-]{12,})",
                dump(raw),
            ),
            "技能包疑似包含凭据，请移除后再导入",
        )
        return p
    except ValidationError as exc:
        loc = ".".join(map(str, exc.errors()[0]["loc"]))
        raise HTTPException(422, "请检查技能字段 " + loc) from None
    except (TypeError, ValueError, RecursionError, OverflowError):
        raise HTTPException(422, "技能包格式无效") from None


def markdown(p):
    front = {
        **p.frontmatter,
        "name": p.name,
        "description": p.description,
        "metadata": {
            **p.frontmatter.get("metadata", {}),
            "author": p.author,
            "version": p.version,
        },
    }
    return (
        "---\n"
        + yaml.safe_dump(front, allow_unicode=True, sort_keys=False)
        + "---\n\n"
        + p.instructions
        + "\n"
    )


def files_for(p):
    data = p.model_dump()
    files = {"SKILL.md": markdown(p), **p.resources}
    for path, field in VPATH.items():
        v = data.pop(field)
        if v:
            files[path] = dump(v)
    for key in ("resources", "instructions", "frontmatter"):
        data.pop(key)
    files["manifest.json"] = dump(data)
    return files


def archive(packages):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for p in packages:
            for name, content in files_for(p).items():
                z.writestr(p.name + "/" + name, content)
    return base64.b64encode(out.getvalue()).decode()


def bytes_from(value, limit):
    check(isinstance(value, str) and len(value) <= limit * 1.4 + 8, "文件尺寸过大")
    try:
        data = base64.b64decode(value, validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(400, "文件编码错误") from None
    check(len(data) <= limit, "文件尺寸过大")
    return data


def unpack(value):
    with zipfile.ZipFile(io.BytesIO(bytes_from(value, 8 * LIMIT))) as z:
        items = z.infolist()
        check(
            len(items) <= 1024 and sum(i.file_size for i in items) <= 8 * LIMIT,
            "压缩包超出文件数或解压上限",
        )
        files = {}
        for i in items:
            path_ok(i.filename.rstrip("/"))
            check(
                not stat.S_ISLNK(i.external_attr >> 16)
                and not (i.flag_bits & 1)
                and i.file_size <= LIMIT,
                "不支持链接、加密文件或过大资源",
            )
            if not i.is_dir():
                check(i.filename not in files, "存在重复路径")
                files[i.filename] = z.read(i).decode("utf-8-sig")
        return files


class FrontLoader(yaml.SafeLoader):
    def compose_node(self, parent, index):
        check(not self.check_event(yaml.AliasEvent), "不支持 YAML 别名")
        return super().compose_node(parent, index)


def load_folder(root, files):
    check("SKILL.md" in files, "缺少 SKILL.md")
    header = re.fullmatch(
        r"---[ \t]*\n(.*?)\n---[ \t]*\n(.*)",
        files.pop("SKILL.md").lstrip("\ufeff").replace("\r\n", "\n"),
        re.DOTALL,
    )
    check(header and len(header[1]) <= 12000, "SKILL.md 需要 YAML 头部和正文")
    meta = yaml.load(header[1], Loader=FrontLoader)
    check(
        isinstance(meta, dict) and "name" in meta and "description" in meta,
        "请填写 name 和 description",
    )
    raw = json.loads(files.pop("manifest.json", "{}"))
    check(isinstance(raw, dict), "manifest.json 格式不正确")
    for key in ("name", "description"):
        check(key not in raw or raw[key] == meta[key], "清单与 SKILL.md 不一致")
        raw[key] = meta.pop(key)
    check(not root or root == raw["name"], "目录名与技能名不一致")
    tags = meta.get("metadata", {})
    check(isinstance(tags, dict), "metadata 应为映射")
    for k in ("version", "author"):
        if k in tags:
            check(k not in raw or raw[k] == tags[k], "清单与 SKILL.md 版本或作者不一致")
            raw[k] = tags[k]
    remaining = {k: v for k, v in tags.items() if k not in ("author", "version")}
    if remaining:
        meta["metadata"] = remaining
    else:
        meta.pop("metadata", None)
    for path, field in VPATH.items():
        if path in files:
            value = json.loads(files.pop(path))
            check(field not in raw or raw[field] == value, "重复且冲突的定义 " + field)
            raw[field] = value
    return parse(
        {**raw, "instructions": header[2], "frontmatter": meta, "resources": files}
    )


def imported(body):
    try:
        if "json" in body:
            data = body["json"]
            check(isinstance(data, dict), "请提供 JSON 清单对象")
            if not data.get("instructions"):
                data["instructions"] = data.get("description", "")
            return [parse(data)]
        files = unpack(body["zip"]) if "zip" in body else body.get("files")
        check(
            isinstance(files, dict)
            and 0 < len(files) <= 1024
            and len(dump(files).encode()) <= 10 * LIMIT,
            "目录大小或文件数量超限",
        )
        groups = {}
        for path, v in files.items():
            path_ok(path)
            check(
                isinstance(v, str) and "\0" not in v and len(v.encode()) <= LIMIT,
                "请导入 UTF-8 文本文件",
            )
            folder, _, key = path.partition("/")
            if "SKILL.md" in files:
                folder, key = "", path
            group = groups.setdefault(folder, {})
            check(key.casefold() not in {x.casefold() for x in group}, "文件名冲突")
            group[key] = v
        check(len(groups) <= 80, "请分批导入")
        return [load_folder(k, v) for k, v in groups.items()]
    except (
        OSError,
        ValueError,
        TypeError,
        RuntimeError,
        zipfile.BadZipFile,
        yaml.YAMLError,
        RecursionError,
        KeyError,
        AttributeError,
        OverflowError,
    ):
        raise HTTPException(
            400, "技能包损坏或格式不受支持，请检查 ZIP 和 SKILL.md"
        ) from None


def newer(a, b):
    return Version(a) > Version(b)
