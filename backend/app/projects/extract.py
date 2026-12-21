"""文档文本提取：TXT / Markdown / PDF / DOCX → 纯文本。

安全边界：
- 文件字节按不可信数据处理：只做解析提取，不执行任何嵌入内容（宏、脚本、附件一律忽略）。
- 提取失败给出明确中文错误，不静默降级为空文档。
- 体积与页数设上限，避免解析器被超大文件拖垮。
"""

from __future__ import annotations

import io
import re

MAX_FILE_BYTES = 8 * 1024 * 1024  # 原始文件 8MB
MAX_PDF_PAGES = 500
MAX_DOCX_PARAGRAPHS = 20_000

_TEXT_EXTS = {
    ".txt", ".md", ".markdown", ".json", ".csv", ".log", ".yaml", ".yml",
    ".xml", ".html", ".htm", ".css", ".js", ".ts", ".tsx", ".jsx", ".py",
    ".java", ".go", ".rs", ".sql", ".toml", ".ini", ".cfg", ".env",
}

_PDF_MAGIC = b"%PDF"
_DOCX_MAGIC = b"PK\x03\x04"


class ExtractError(ValueError):
    """提取失败（可直接展示给用户的中文信息）。"""


def _decode_text(data: bytes) -> str:
    for enc in ("utf-8", "utf-8-sig", "gb18030", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _clean(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _extract_pdf(data: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError as exc:  # pragma: no cover - 依赖已随安装脚本落地
        raise ExtractError("缺少 PDF 解析依赖（pypdf），请重新安装后端依赖") from exc
    try:
        reader = PdfReader(io.BytesIO(data))
        if len(reader.pages) > MAX_PDF_PAGES:
            raise ExtractError(f"PDF 页数超过上限 {MAX_PDF_PAGES} 页，请拆分后再导入")
        parts: list[str] = []
        for page in reader.pages:
            try:
                t = page.extract_text() or ""
            except Exception:  # 单页解析失败不拖垮整篇
                t = ""
            if t.strip():
                parts.append(t)
        text = _clean("\n\n".join(parts))
        if not text:
            raise ExtractError("PDF 中没有可提取的文本（可能是扫描图片版，请先 OCR）")
        return text
    except ExtractError:
        raise
    except Exception as exc:
        raise ExtractError(f"PDF 解析失败：{exc}") from exc


def _extract_docx(data: bytes) -> str:
    try:
        from docx import Document as DocxDocument
    except ImportError as exc:  # pragma: no cover
        raise ExtractError("缺少 DOCX 解析依赖（python-docx），请重新安装后端依赖") from exc
    try:
        doc = DocxDocument(io.BytesIO(data))
        if len(doc.paragraphs) > MAX_DOCX_PARAGRAPHS:
            raise ExtractError(f"DOCX 段落数超过上限 {MAX_DOCX_PARAGRAPHS}，请拆分后再导入")
        parts = [p.text for p in doc.paragraphs if p.text and p.text.strip()]
        # 表格文本也提取（按行拼接）
        for table in doc.tables:
            for row in table.rows:
                cells = [c.text.strip() for c in row.cells if c.text and c.text.strip()]
                if cells:
                    parts.append(" | ".join(cells))
        text = _clean("\n\n".join(parts))
        if not text:
            raise ExtractError("DOCX 中没有可提取的文本")
        return text
    except ExtractError:
        raise
    except Exception as exc:
        raise ExtractError(f"DOCX 解析失败：{exc}") from exc


def extract_text(filename: str, data: bytes) -> dict[str, str]:
    """按文件名/魔数提取纯文本。返回 {title, content, mime}。"""
    if not data:
        raise ExtractError("文件内容为空")
    if len(data) > MAX_FILE_BYTES:
        raise ExtractError(f"文件超过 {MAX_FILE_BYTES // (1024 * 1024)}MB 上限，请拆分后再导入")

    name = (filename or "").strip()
    dot = name.rfind(".")
    ext = name[dot:].lower() if dot > 0 else ""
    title = name[: dot] if dot > 0 else (name or "未命名文档")

    is_zip_docx = data[:4] == _DOCX_MAGIC
    is_pdf = data[:5] == _PDF_MAGIC

    if ext == ".pdf" or (is_pdf and ext not in _TEXT_EXTS):
        return {"title": title or "PDF 文档", "content": _extract_pdf(data), "mime": "application/pdf"}
    if ext == ".docx" or (is_zip_docx and ext not in _TEXT_EXTS):
        return {"title": title or "Word 文档", "content": _extract_docx(data), "mime": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
    if ext in _TEXT_EXTS or not is_zip_docx:
        # 文本类（或无扩展名时按文本尝试；二进制 zip 不会走到这里）
        text = _clean(_decode_text(data))
        if "\x00" in text[:1000]:
            raise ExtractError("无法识别该文件类型（二进制文件仅支持 PDF / DOCX）")
        if not text:
            raise ExtractError("文件内容为空，或不是可读取的文本")
        mime = "text/markdown" if ext in {".md", ".markdown"} else "text/plain"
        return {"title": title or "文本文档", "content": text, "mime": mime}
    raise ExtractError("无法识别该文件类型（支持 TXT / Markdown / PDF / DOCX 等）")
