"""Exercise portable team packs, matching, test fixtures and actual document writers."""

import base64
import io
from pathlib import Path

from docx import Document
from openpyxl import load_workbook
from pptx import Presentation

from app.skills.catalog import FEATURED, MARKET
from app.skills.formats import artifact
from app.skills.packages import CATEGORIES, imported, standard
from app.skills.registry import match
from tests.test_skills import get, install, manage, post
from tests.test_tower import model

DOCS = Path(__file__).resolve().parents[2] / "docs"


def test_team_pack_compatibility():
    assert len(FEATURED) == len({p.name for p in FEATURED}) == 12
    assert {p.category for p in MARKET.values()} >= set(CATEGORIES) - {"自定义技能"}
    for filename, expected in [
        ("AURA-Skills.zip", list(MARKET.values())),
        ("AURA-Team-Skills.zip", FEATURED),
    ]:
        encoded = base64.b64encode((DOCS / filename).read_bytes()).decode()
        assert imported({"zip": encoded}) == expected
    for p in FEATURED:
        assert p.input_schema == p.output_schema == standard()
        assert not (p.permissions or p.tools or p.dependencies)
        assert len(p.tests) >= 2 and p.tests[0].input != p.tests[1].input
        assert all(c.expected and c.contains for c in p.tests)


def test_realistic_matching():
    items = {
        p.name: {
            "bundle": p,
            "enabled": True,
            "settings": {"agents": [], "projects": [], "modes": []},
        }
        for p in MARKET.values()
    }
    for phrase, name in [
        ("整理一下会议纪要并标明负责人", "meeting-minutes"),
        ("请把反馈整理成一份产品需求说明书", "product-brief"),
        ("从 PRD 生成验收测试用例", "acceptance-tests"),
        ("把提交记录写成版本更新公告", "release-notes"),
        ("给我一份项目周报演示", "weekly-briefing"),
        ("为书店首页做 SEO 优化", "seo-page-review"),
        ("请改写为小红书文案", "social-copy"),
        ("做一份商品图拍摄清单", "product-shot-list"),
        ("写一段短视频分镜脚本", "video-storyboard"),
        ("给出浏览器操作流程设计", "browser-workflow"),
        ("整理昨晚的运行故障复盘", "incident-review"),
        ("拟一份客服工单回复", "customer-reply"),
        ("Python 代码审查", "python-review"),
        ("分析 Excel 工作表", "excel-insights"),
    ]:
        assert match(items, phrase, "", "", "", "model")[0] == name
    assert not match(items, "你好，今天星期几", "", "", "", "model")


def test_team_lifecycle(client, auth_headers, memory_keyring, fake_llm):
    c, h = client, auth_headers
    model(c, h)
    listing = get(c, h)
    assert listing["featured"] == [p.name for p in FEATURED]
    assert not listing["installed"]
    for p in FEATURED:
        assert install(c, h, p.model_dump())["origin"] == "内置目录"
        for i, case in enumerate(p.tests):
            fake_llm.push([case.expected], usage=(5, 6))
            step = post(
                c, h, "run", {"steps": [{"name": p.name}], "input": {}, "case": i}
            )["steps"][0]
            assert step["output"]["text"] == case.expected
            assert step["assertions"] == [
                {"contains": word, "ok": True} for word in case.contains
            ]
            assert (
                case.input["text"]
                in fake_llm.requests[-1]["body"]["messages"][-1]["content"]
            )
            if p.artifact:
                assert step["file"]["filename"] == p.name + "." + p.artifact
        manage(c, h, p.name, "disable")
        post(c, h, "run", {"steps": [{"name": p.name}], "input": {}, "case": 0}, 409)
        manage(c, h, p.name, "enable")
    assert len(get(c, h)["logs"]) == 24
    fake_llm.push(["需求说明\nR1 每个文件最多 10 MB。"])
    fake_llm.push(["用例编号|关联需求|预期结果\nT1|R1|拒绝 11 MB 的文件"])
    reply = post(
        c,
        h,
        "run",
        {
            "input": {"text": "限制单文件大小"},
            "steps": [{"name": "product-brief"}, {"name": "acceptance-tests"}],
        },
    )
    assert (
        "R1 每个文件最多 10 MB"
        in fake_llm.requests[-1]["body"]["messages"][-1]["content"]
    )
    assert len(reply["usage"]) == 2
    doc, book = [
        io.BytesIO(base64.b64decode(step["file"]["base64"])) for step in reply["steps"]
    ]
    assert Document(doc).paragraphs[1].text == "R1 每个文件最多 10 MB。"
    assert load_workbook(book).active["C2"].value == "拒绝 11 MB 的文件"
    for p in FEATURED:
        manage(c, h, p.name, "uninstall")
    assert not get(c, h)["installed"]


def test_plan_file_safety_and_fallback():
    def excel(text):
        payload = artifact(MARKET["video-storyboard"], text, "")
        return load_workbook(io.BytesIO(base64.b64decode(payload["base64"]))).active

    sheet = excel(
        "|镜号|开始秒|结束秒|字幕|\n|---|---|---|---|\n|01|0|5|=1+2|\n|02|5|12|收尾|"
    )
    assert sheet["A2"].value == "01"
    assert sheet["D2"].value == "=1+2" and sheet["D2"].data_type == "s"
    assert sheet.freeze_panes == "A2" and sheet.auto_filter.ref == "A1:D3"
    irregular = excel("镜号|字幕\n01|第一段\n旁白仍待确认")
    assert irregular.max_column == 1 and irregular["A4"].value == "旁白仍待确认"
    report = artifact(
        MARKET["weekly-briefing"], "交付周报\n进度 | 已完成 80%\n风险 | 等待翻译", ""
    )
    slides = Presentation(io.BytesIO(base64.b64decode(report["base64"]))).slides
    assert len(slides) == 3 and "80%" in slides[1].shapes[-1].text
