"""Host-owned analyzers and output writers. No code from a package runs on the host."""

import ast
import base64
import csv
import html
import io
import math
import re
import zipfile

from fastapi import HTTPException

from .packages import LIMIT, bytes_from, check


def transform(text, ops):
    """Closed, bounded instruction set. No file, process, network or dynamic lookup."""
    for action in ops:
        check(len(text) <= 60000 and text.count("\n") < 5000, "转换输入超出沙箱限制")
        if action == "trim":
            text = text.strip()
        elif action == "upper":
            text = text.upper()
        elif action == "lower":
            text = text.lower()
        elif action == "sort-lines":
            text = "\n".join(sorted(text.splitlines()))
        elif action == "unique-lines":
            text = "\n".join(dict.fromkeys(text.splitlines()))
        elif action == "number-lines":
            text = "\n".join(f"{i}. {v}" for i, v in enumerate(text.splitlines(), 1))
        else:
            raise HTTPException(403, "不支持的转换指令")
    return text


def excel_rows(encoded):
    from openpyxl import load_workbook

    raw = bytes_from(encoded, 4 * LIMIT)
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            check(
                len(z.infolist()) <= 256
                and sum(i.file_size for i in z.infolist()) <= 20 * LIMIT,
                "工作簿解压后过大",
            )
            check(
                not any(
                    i.endswith(".bin") or "externalLinks/" in i for i in z.namelist()
                ),
                "不接受宏或外部链接",
            )
        book = load_workbook(
            io.BytesIO(raw), data_only=True, read_only=True, keep_links=False
        )
        try:
            sheet = book.worksheets[0]
            check(
                (sheet.max_row or 0) <= 5001 and (sheet.max_column or 0) <= 64,
                "仅支持 5000 行、64 列以内的数据",
            )
            rows = []
            for row in sheet.iter_rows(max_row=5002, max_col=65, values_only=True):
                check(len(rows) <= 5000 and row[-1] is None, "工作表超出限制")
                rows.append(list(row[:64]))
            return rows
        finally:
            book.close()
    except HTTPException:
        raise
    except Exception:  # noqa: BLE001 - normalize diagnostics from several workbook parsers
        raise HTTPException(422, "无法读取工作簿，请上传有效的 XLSX 文件") from None


def analyze(p, text, workbook):
    if p.analysis == "python":
        check(len(text) < 30000, "代码过长，请按函数拆分")
        try:
            tree = ast.parse(text)
        except SyntaxError as exc:
            return f"第 {exc.lineno} 行存在语法错误。"
        except (RecursionError, ValueError, OverflowError):
            raise HTTPException(422, "解析代码失败") from None
        facts = []
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                facts.append(f"第 {node.lineno} 行定义函数 {node.name}")
                if any(
                    isinstance(d, (ast.List, ast.Dict, ast.Set))
                    for d in node.args.defaults
                ):
                    facts.append(
                        f"第 {node.lineno} 行使用可变默认值，可能在调用之间保留修改。"
                    )
            if (
                isinstance(node, ast.BinOp)
                and isinstance(node.op, (ast.Div, ast.FloorDiv))
                and isinstance(node.right, ast.Call)
                and getattr(node.right.func, "id", "") == "len"
            ):
                facts.append(f"第 {node.lineno} 行使用长度作分母，请检查空集合。")
        return "\n".join(facts[:60]) or "语法解析通过，未运行用户代码。"
    if p.analysis != "data":
        return ""
    rows = excel_rows(workbook) if workbook else list(csv.reader(io.StringIO(text)))
    check(
        1 < len(rows) <= 5001
        and 1 <= len(rows[0]) <= 64
        and all(len(row) <= 64 for row in rows),
        "请上传 XLSX，或输入带表头及数据行的 CSV",
    )
    facts = [f"记录数 {len(rows) - 1}"]
    for i, head in enumerate(rows[0]):
        if head is None or not str(head).strip():
            continue
        vals = []
        missing = 0
        for row in rows[1:]:
            if i >= len(row) or row[i] in (None, ""):
                missing += 1
                continue
            try:
                n = float(row[i])
                if math.isfinite(n):
                    vals.append(n)
            except (TypeError, ValueError, OverflowError):
                continue
        if vals:
            total = sum(vals)
            check(math.isfinite(total), "数值超出汇总范围")
            facts.append(
                f"{str(head)[:70]} · 数值 {len(vals)} · 缺失 {missing} · 合计 {total:.10g} · 均值 {total / len(vals):.10g} · 最小 {min(vals):.10g} · 最大 {max(vals):.10g}"
            )
    check(len(facts) > 1, "没有可汇总的数值列")
    return "\n".join(facts)


def worksheet_rows(text: str) -> list[list[str]] | None:
    """Accept only a complete rectangular table. Preserve irregular replies as prose."""
    rows = []
    for line in text.splitlines():
        if not line.strip():
            continue
        parts = (
            line.strip()
            .replace("｜", "|")
            .removeprefix("|")
            .removesuffix("|")
            .split("|")
        )
        cells = [v.strip() for v in parts]
        if not 2 <= len(cells) <= 16 or any(len(v) > 32767 for v in cells):
            return None
        if rows and len(cells) != len(rows[0]):
            return None
        if len(rows) == 1 and all(re.fullmatch(r":?-{3,}:?", v) for v in cells):
            continue
        rows.append(cells)
    if not 2 <= len(rows) <= 5001 or not all(rows[0]):
        return None
    return rows


def write_plan(sheet, title: str, rows: list[list[str]]) -> None:
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter

    sheet.title = re.sub(r"[\\/*?:\[\]]", "_", title)[:31] or "清单"
    sheet.freeze_panes = "A2"
    sheet.sheet_view.showGridLines = False
    for col, values in enumerate(zip(*rows, strict=True), 1):
        width = min(52, max(14, max(len(s) for s in values) * 2 + 4))
        sheet.column_dimensions[get_column_letter(col)].width = width
        for idx, value in enumerate(values, 1):
            cell = sheet.cell(idx, col, value)
            # Treat every model-generated value as text, including leading "=".
            cell.data_type = "s"
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            cell.font = Font(
                name="Microsoft YaHei",
                size=10,
                bold=idx == 1,
                color="FFFFFF" if idx == 1 else "21263B",
            )
            fill = "5056BD" if idx == 1 else ("F1F4FA" if idx % 2 == 0 else "FFFFFF")
            cell.fill = PatternFill("solid", fgColor=fill)
            height = min(400, max(28, 18 * (1 + len(value) * 2 // width) + 10))
            row = sheet.row_dimensions[idx]
            row.height = max(row.height or 0, height)
    sheet.auto_filter.ref = sheet.dimensions


def artifact(p, text, facts):
    if not p.artifact:
        return None
    out = io.BytesIO()
    lines = [x.strip(" #*\t-") for x in re.split(r"[\n]+", text) if x.strip(" #*\t-")]
    check(lines, "模型未返回可用内容", 422)
    if p.artifact == "pptx":
        from pptx import Presentation
        from pptx.dml.color import RGBColor
        from pptx.util import Inches, Pt

        deck = Presentation()
        deck.slide_width = Inches(13.333)
        deck.slide_height = Inches(7.5)
        slides = [(lines[0][:50], lines[0][50:])]
        for line in lines[1:16]:
            head, sep, body = line.partition("|")
            slides.append((head[:50], head[50:] + body if sep else head[50:]))
        if len(slides) == 1:
            slides = [(p.title, ""), (lines[0][:50], lines[0][50:])]
        for idx, (title, body) in enumerate(slides):
            slide = deck.slides.add_slide(deck.slide_layouts[6])
            bg = slide.background.fill
            bg.solid()
            bg.fore_color.rgb = RGBColor.from_string("F4F5FC" if idx else "1D2241")
            for x, y, h, size, caption, color in [
                (
                    1,
                    0.7,
                    0.6,
                    15,
                    f"AURA  /  {idx + 1:02}     {p.title}",
                    "545FCF" if idx else "B9C2FF",
                ),
                (1, 1.8, 2.4, 34, title, "222949" if idx else "FFFFFF"),
                (1, 4.3, 2.6, 19, body.strip()[:130], "414963" if idx else "D0D5EA"),
            ]:
                frame = slide.shapes.add_textbox(
                    Inches(x), Inches(y), Inches(11.2), Inches(h)
                ).text_frame
                frame.word_wrap = True
                para = frame.paragraphs[0]
                para.text = caption
                para.font.name = "Microsoft YaHei"
                para.font.size = Pt(size)
                para.font.bold = size > 25
                para.font.color.rgb = RGBColor.from_string(color)
        deck.save(out)
    elif p.artifact == "xlsx":
        from openpyxl import Workbook

        book = Workbook()
        sheet = book.active
        rows = worksheet_rows(text) if not p.analysis and not facts else None
        if rows:
            write_plan(sheet, p.title, rows)
        else:
            sheet.title = "统计与解读" if facts else "原始回答"
            sheet.column_dimensions["A"].width = 100
            for idx, v in enumerate(
                [*facts.splitlines(), "模型解读", *text.splitlines()], 1
            ):
                cell = sheet.cell(idx, 1)
                cell.value = v[:32767]
                cell.data_type = "s"
        book.save(out)
    elif p.artifact == "html":
        markup = (
            """<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>"""
            + html.escape(lines[0])
            + """</title>
<style>body{margin:10vh auto;max-width:1040px;padding:0 6vw;background:#f6f5f0;color:#183a34;font:18px/1.7 system-ui}h1{max-width:18ch;line-height:1.13;font-size:clamp(36px,6vw,84px);letter-spacing:-.04em}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(245px,1fr));gap:22px;margin-top:9vh}article{border-top:2px solid #87ac99;padding:20px 0;overflow-wrap:anywhere}</style>"""
        )
        body = (
            "<h1>"
            + html.escape(lines[0])
            + "</h1><p>"
            + html.escape(" ".join(lines[1:2]))
            + "</p><section>"
            + "".join("<article>" + html.escape(v) + "</article>" for v in lines[2:])
            + "</section></html>"
        )
        out.write((markup + body).encode())
    else:
        from docx import Document

        doc = Document()
        doc.add_heading(lines[0], 0)
        for line in lines[1:]:
            doc.add_paragraph(line)
        doc.save(out)
    return {
        "filename": p.name + "." + p.artifact,
        "base64": base64.b64encode(out.getvalue()).decode(),
    }
