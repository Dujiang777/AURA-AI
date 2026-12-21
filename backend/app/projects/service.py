"""知识库服务：文档导入 → 切片 → BM25 检索。

安全与设计边界：
- 文档内容按不可信数据处理：不参与提示词拼接之外的任何执行、不改变权限。
- 切片为确定性实现（段落 / 定长 + 重叠），不依赖外部模型；向量索引可插拔（当前 `embedding_ref` 留空）。
- 检索为纯本地 BM25 评分（jieba 中文分词 + 英文单词；jieba 不可用时退化为二元组），标题命中加权，结果带命中片段。
"""

from __future__ import annotations

import hashlib
import math
import re
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..storage.models import Document, DocumentChunk, new_id, now_ms

CHUNK_SIZE = 700
CHUNK_OVERLAP = 120
MAX_CONTENT_CHARS = 400_000

# BM25 参数（标题加权：标题命中按额外词频计入）
_BM25_K1 = 1.5
_BM25_B = 0.75
_TITLE_BONUS = 2.5

_PARAGRAPH_SPLIT = re.compile(r"\n{2,}")
_WORD_RE = re.compile(r"[a-zA-Z0-9_]+")

try:  # jieba 是纯 Python 分词；不可用时退化为 bigram，不影响主流程
    import jieba  # type: ignore

    _HAS_JIEBA = True
except ImportError:  # pragma: no cover
    jieba = None  # type: ignore
    _HAS_JIEBA = False


# --------------------------------------------------------------------------- 切片


def chunk_text(text: str, chunk_size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    """按段落聚合、超长段落定长切分（带重叠）。确定性、幂等。"""
    text = (text or "").strip()
    if not text:
        return []
    chunks: list[str] = []
    for para in _PARAGRAPH_SPLIT.split(text):
        para = para.strip()
        if not para:
            continue
        if len(para) <= chunk_size:
            chunks.append(para)
            continue
        start = 0
        while start < len(para):
            piece = para[start : start + chunk_size].strip()
            if piece:
                chunks.append(piece)
            if start + chunk_size >= len(para):
                break
            start += chunk_size - overlap
    return chunks


# --------------------------------------------------------------------------- 检索分词


def _tokens(query: str) -> list[str]:
    """jieba 中文分词 + 英文单词（小写）；jieba 不可用时中文退化为二元组。"""
    q = (query or "").strip().lower()
    if not q:
        return []
    tokens: list[str] = [w.lower() for w in _WORD_RE.findall(q)]
    cjk_runs = re.findall(r"[\u4e00-\u9fff]+", q)
    for run in cjk_runs:
        if _HAS_JIEBA:
            tokens.extend(t.strip() for t in jieba.cut_for_search(run) if t.strip())
        elif len(run) == 1:
            tokens.append(run)
        else:
            tokens.extend(run[i] + run[i + 1] for i in range(len(run) - 1))
    seen: set[str] = set()
    out: list[str] = []
    for t in tokens:
        if t and t not in seen:
            seen.add(t)
            out.append(t)
    return out


def _term_freq(text: str, term: str) -> int:
    return text.count(term)


def _snippet(text: str, tokens: list[str], width: int = 160) -> str:
    lower = text.lower()
    pos = -1
    for t in tokens:
        pos = lower.find(t)
        if pos >= 0:
            break
    if pos < 0:
        return text[:width] + ("…" if len(text) > width else "")
    start = max(0, pos - width // 3)
    end = min(len(text), start + width)
    prefix = "…" if start > 0 else ""
    suffix = "…" if end < len(text) else ""
    return prefix + text[start:end] + suffix


# --------------------------------------------------------------------------- 导入


async def import_document(
    session: AsyncSession,
    *,
    title: str,
    content: str,
    project_id: str | None = None,
    mime: str = "text/plain",
    path: str = "",
) -> Document:
    """导入一篇文档并切片入库。内容超长直接拒绝，避免无声截断。"""
    content = content or ""
    if len(content) > MAX_CONTENT_CHARS:
        raise ValueError(f"文档内容超过上限 {MAX_CONTENT_CHARS} 字符")
    doc = Document(
        id=new_id(),
        project_id=project_id,
        title=(title or "未命名文档")[:200],
        mime=mime or "text/plain",
        path=path,
        sha256=hashlib.sha256(content.encode("utf-8")).hexdigest(),
        size_bytes=len(content.encode("utf-8")),
    )
    session.add(doc)
    for i, piece in enumerate(chunk_text(content)):
        session.add(
            DocumentChunk(
                id=new_id(),
                document_id=doc.id,
                ordinal=i,
                text=piece,
                embedding_ref="",
            )
        )
    await session.flush()
    return doc


async def delete_document(session: AsyncSession, document_id: str) -> bool:
    res = await session.execute(select(Document).where(Document.id == document_id))
    doc = res.scalar_one_or_none()
    if doc is None:
        return False
    await session.execute(delete(DocumentChunk).where(DocumentChunk.document_id == document_id))
    await session.delete(doc)
    await session.flush()
    return True


# --------------------------------------------------------------------------- 检索


async def search_chunks(
    session: AsyncSession,
    *,
    query: str,
    project_id: str | None = None,
    limit: int = 8,
) -> list[dict[str, Any]]:
    """BM25 检索。project_id 为空时检索全部（含未归档文档）。"""
    tokens = _tokens(query)
    if not tokens:
        return []
    stmt = (
        select(DocumentChunk, Document)
        .join(Document, Document.id == DocumentChunk.document_id)
        .order_by(Document.created_at.desc())
        .limit(400)
    )
    if project_id:
        stmt = stmt.where(Document.project_id == project_id)
    rows = (await session.execute(stmt)).all()
    if not rows:
        return []

    # 语料统计：BM25 需要平均文档长度与各词的文档频率
    docs_bodies: list[tuple[str, str]] = []  # (text, title_lower)
    total_len = 0
    for chunk, doc in rows:
        text = chunk.text or ""
        docs_bodies.append((text, (doc.title or "").lower()))
        total_len += len(text)
    n_docs = len(docs_bodies)
    avgdl = (total_len / n_docs) if n_docs else 1.0

    df: dict[str, int] = {}
    for t in tokens:
        df[t] = sum(1 for text, title in docs_bodies if t in text.lower() or t in title)

    scored: list[dict[str, Any]] = []
    for (chunk, doc), (text, title_lower) in zip(rows, docs_bodies):
        lower = text.lower()
        dl = max(1, len(text))
        score = 0.0
        hits: list[str] = []
        for t in tokens:
            tf = _term_freq(lower, t) + 3 * _term_freq(title_lower, t)
            if tf <= 0:
                continue
            hits.append(t)
            idf = math.log(1 + (n_docs - df.get(t, 0) + 0.5) / (df.get(t, 0) + 0.5))
            denom = tf + _BM25_K1 * (1 - _BM25_B + _BM25_B * dl / avgdl)
            score += idf * (tf * (_BM25_K1 + 1)) / denom
            if t in title_lower:
                score += _TITLE_BONUS
        if score <= 0:
            continue
        scored.append(
            {
                "chunk_id": chunk.id,
                "document_id": doc.id,
                "title": doc.title,
                "project_id": doc.project_id,
                "ordinal": chunk.ordinal,
                "score": round(score, 3),
                "hits": hits[:8],
                "snippet": _snippet(text, tokens),
            }
        )
    scored.sort(key=lambda r: (-r["score"], r["document_id"], r["ordinal"]))
    return scored[: max(1, min(limit, 50))]


def document_dict(doc: Document, chunk_count: int | None = None) -> dict[str, Any]:
    return {
        "id": doc.id,
        "project_id": doc.project_id,
        "title": doc.title,
        "mime": doc.mime,
        "path": doc.path,
        "sha256": doc.sha256,
        "size_bytes": doc.size_bytes,
        "chunk_count": chunk_count,
        "created_at": doc.created_at,
        "updated_at": doc.updated_at,
    }


def chunk_dict(chunk: DocumentChunk) -> dict[str, Any]:
    return {
        "id": chunk.id,
        "document_id": chunk.document_id,
        "ordinal": chunk.ordinal,
        "text": chunk.text,
        "chars": len(chunk.text),
    }
