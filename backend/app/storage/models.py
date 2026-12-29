"""核心数据模型（阶段一建表；后续阶段只做增量迁移）。

约定：
- 主键：UUID 十六进制字符串（TEXT）
- 时间：UTC 毫秒（INTEGER）
- 敏感信息（API Key 等）永不入库，只保存凭据库引用名
"""

from __future__ import annotations

import time
import uuid
from typing import Any

from sqlalchemy import JSON, BigInteger, Boolean, Float, ForeignKey, Index, Integer, MetaData, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from .account_tables import register_accounts_v1
from .account_control_tables import register_account_controls
from .prompt_tables import register_prompts
from .reading_tables import register_reading
from .studio_tables import register_relays, register_studio
from .skill_tables import register_skills_v1
from .tower_tables import register_tower_v1

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


def new_id() -> str:
    return uuid.uuid4().hex


def now_ms() -> int:
    return int(time.time() * 1000)


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


register_accounts_v1(Base.metadata)
register_account_controls(Base.metadata)
register_prompts(Base.metadata)
register_reading(Base.metadata)
register_studio(Base.metadata)
register_relays(Base.metadata)
register_tower_v1(Base.metadata)
register_skills_v1(Base.metadata)


class TimestampMixin:
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, nullable=False)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, onupdate=now_ms, nullable=False)


# --------------------------------------------------------------------------- 项目与对话


class Project(TimestampMixin, Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    goal: Mapped[str] = mapped_column(Text, default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    workspace_dir: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)


class Conversation(TimestampMixin, Base):
    __tablename__ = "conversations"
    __table_args__ = (Index("ix_conversations_created_project", "created_at", "project_id"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(200), default="新对话", nullable=False)
    mode: Mapped[str] = mapped_column(String(10), default="chat", nullable=False)  # chat | task
    route_lock: Mapped[str | None] = mapped_column(Text, nullable=True)
    model_provider_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    model_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # 会话级工作区（阶段七）：文件 / 终端工具的沙箱根；空 / NULL = 全局默认工作区
    workspace_dir: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)


class Message(TimestampMixin, Base):
    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    conversation_id: Mapped[str] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    parent_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    role: Mapped[str] = mapped_column(String(16), nullable=False)  # user | assistant | agent | system
    agent_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    content_type: Mapped[str] = mapped_column(String(16), default="markdown", nullable=False)
    token_in: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    token_out: Mapped[int] = mapped_column(Integer, default=0, nullable=False)

    __table_args__ = (
        Index("ix_messages_conversation_created", "conversation_id", "created_at"),
        Index("ix_messages_created_chat_role", "created_at", "conversation_id", "role"),
    )


# --------------------------------------------------------------------------- Agent 与任务


class Agent(TimestampMixin, Base):
    __tablename__ = "agents"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    key: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    role: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    system_prompt: Mapped[str] = mapped_column(Text, default="", nullable=False)
    model_provider_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    model_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    tool_allowlist: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    budget: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    builtin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class Task(TimestampMixin, Base):
    __tablename__ = "tasks"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), nullable=True, index=True
    )
    conversation_id: Mapped[str | None] = mapped_column(
        ForeignKey("conversations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    goal: Mapped[str] = mapped_column(Text, default="", nullable=False)
    complexity: Mapped[str] = mapped_column(String(12), default="unknown", nullable=False)  # simple | complex
    status: Mapped[str] = mapped_column(String(24), default="planning", nullable=False)
    plan: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    cost: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    error: Mapped[str] = mapped_column(Text, default="", nullable=False)


class TaskEvent(Base):
    __tablename__ = "task_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    task_id: Mapped[str] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    type: Mapped[str] = mapped_column(String(48), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, nullable=False)

    __table_args__ = (Index("ix_task_events_task_seq", "task_id", "seq", unique=True),)


# --------------------------------------------------------------------------- 审批与工具


class Approval(TimestampMixin, Base):
    __tablename__ = "approvals"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    task_id: Mapped[str | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True, index=True
    )
    tool_call_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    risk_level: Mapped[str] = mapped_column(String(10), nullable=False)  # low | medium | high
    action: Mapped[str] = mapped_column(String(120), nullable=False)
    target: Mapped[str] = mapped_column(Text, default="", nullable=False)
    reason: Mapped[str] = mapped_column(Text, default="", nullable=False)
    requested_by: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="pending", nullable=False)  # pending | approved | rejected | expired
    decided_by: Mapped[str] = mapped_column(String(60), default="", nullable=False)
    decided_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    decision_note: Mapped[str] = mapped_column(Text, default="", nullable=False)


class ToolCall(TimestampMixin, Base):
    __tablename__ = "tool_calls"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    task_id: Mapped[str | None] = mapped_column(
        ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True, index=True
    )
    step_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    agent_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    tool_name: Mapped[str] = mapped_column(String(80), nullable=False)
    args: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    result: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="pending", nullable=False)  # pending | running | done | failed | denied | cancelled
    risk_level: Mapped[str] = mapped_column(String(10), default="low", nullable=False)
    approval_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    error: Mapped[str] = mapped_column(Text, default="", nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)


# --------------------------------------------------------------------------- 模型配置（不含密钥）


class ModelProvider(TimestampMixin, Base):
    __tablename__ = "model_providers"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)  # openai | anthropic | gemini | openai_compatible | ollama
    vendor: Mapped[str | None] = mapped_column(String(24), nullable=True)  # openai | anthropic | google | deepseek | zhipu | qwen | moonshot | ollama | openai_compatible | custom
    base_url: Mapped[str] = mapped_column(String(300), default="", nullable=False)
    default_model: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    fallback_models: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    pricing: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)  # 每百万 token 单价（独立于其他供应商）
    api_key_ref: Mapped[str] = mapped_column(String(120), default="", nullable=False)  # 凭据库条目名，绝非密钥本身
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    last_test_status: Mapped[str] = mapped_column(String(24), default="", nullable=False)
    last_test_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)


class ModelCatalog(TimestampMixin, Base):
    """模型目录：某个供应商下的可选模型、能力标记与价格（价格覆盖 provider.pricing）。"""

    __tablename__ = "models"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    provider_id: Mapped[str] = mapped_column(
        ForeignKey("model_providers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    model_id: Mapped[str] = mapped_column(String(120), nullable=False)
    label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    context_window: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    input_price: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    output_price: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    currency: Mapped[str] = mapped_column(String(8), default="", nullable=False)
    capabilities: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    source: Mapped[str] = mapped_column(String(12), default="manual", nullable=False)  # manual | remote | preset
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    __table_args__ = (Index("ix_models_provider_model", "provider_id", "model_id", unique=True),)


class ModelCredential(TimestampMixin, Base):
    """模型凭据引用行：只保存系统凭据库条目名与掩码提示，绝不保存明文密钥。"""

    __tablename__ = "model_credentials"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    provider_id: Mapped[str] = mapped_column(
        ForeignKey("model_providers.id", ondelete="CASCADE"), nullable=False, index=True
    )
    ref: Mapped[str] = mapped_column(String(120), nullable=False, unique=True)
    key_hint: Mapped[str] = mapped_column(String(40), default="", nullable=False)


class Setting(Base):
    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    updated_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, onupdate=now_ms, nullable=False)


# --------------------------------------------------------------------------- 记忆与知识库


class Memory(TimestampMixin, Base):
    __tablename__ = "memories"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    scope: Mapped[str] = mapped_column(String(16), nullable=False)  # conversation | task | project | user
    scope_id: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    kind: Mapped[str] = mapped_column(String(24), default="fact", nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    source: Mapped[str] = mapped_column(String(40), default="user", nullable=False)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    __table_args__ = (Index("ix_memories_scope", "scope", "scope_id"),)


class Document(TimestampMixin, Base):
    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    project_id: Mapped[str | None] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    mime: Mapped[str] = mapped_column(String(100), default="", nullable=False)
    path: Mapped[str] = mapped_column(Text, default="", nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), default="", nullable=False, index=True)
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)


class DocumentChunk(Base):
    __tablename__ = "document_chunks"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    document_id: Mapped[str] = mapped_column(
        ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True
    )
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    embedding_ref: Mapped[str] = mapped_column(String(120), default="", nullable=False)


# --------------------------------------------------------------------------- 多模型讨论模式


class DebateSession(TimestampMixin, Base):
    """一次多模型讨论会话（独立于智能体协作的 Task）。"""

    __tablename__ = "debate_sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    conversation_id: Mapped[str | None] = mapped_column(
        ForeignKey("conversations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    goal: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="queued", nullable=False)
    # status: queued | running | paused | completed | failed | cancelled
    stage: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    round_no: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    rounds: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    options: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    conclusion: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    cost: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    error: Mapped[str] = mapped_column(Text, default="", nullable=False)


class DebateParticipant(TimestampMixin, Base):
    """讨论参与者：一个供应商下的一个模型（供应商字段留快照，删除供应商不破坏历史）。"""

    __tablename__ = "debate_participants"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("debate_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    provider_id: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    provider_name: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    vendor: Mapped[str] = mapped_column(String(24), default="", nullable=False)
    model: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    display_name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="idle", nullable=False)
    # status: idle | queued | thinking | streaming | reviewing | challenging | revising | completed | failed | cancelled | removed
    stage: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    round_no: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_stage: Mapped[str] = mapped_column(String(20), default="", nullable=False)
    tokens_used: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    calls: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    cost: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    last_latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error: Mapped[str] = mapped_column(Text, default="", nullable=False)


class DebateRound(Base):
    __tablename__ = "debate_rounds"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("debate_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    round_no: Mapped[int] = mapped_column(Integer, nullable=False)
    stage: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(String(12), default="running", nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    started_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, nullable=False)
    completed_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

    __table_args__ = (Index("ix_debate_rounds_session_round_stage", "session_id", "round_no", "stage", unique=True),)


class DebateMessage(TimestampMixin, Base):
    __tablename__ = "debate_messages"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("debate_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    participant_id: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    participant_label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    round_no: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    stage: Mapped[str] = mapped_column(String(20), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), default="analysis", nullable=False)  # analysis | review | revision | final
    content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    structured: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    token_in: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    token_out: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    seq: Mapped[int] = mapped_column(Integer, nullable=False)

    __table_args__ = (Index("ix_debate_messages_session_seq", "session_id", "seq", unique=True),)


class DebateOpinion(TimestampMixin, Base):
    __tablename__ = "debate_opinions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("debate_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    round_no: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    from_participant_id: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    from_label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    target_participant_id: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    target_label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    kind: Mapped[str] = mapped_column(String(24), default="technical_disagreement", nullable=False)
    # kind: factual_error | logical_error | technical_disagreement | preference | acceptable_alternative
    claim: Mapped[str] = mapped_column(Text, default="", nullable=False)
    rationale: Mapped[str] = mapped_column(Text, default="", nullable=False)
    severity: Mapped[str] = mapped_column(String(10), default="medium", nullable=False)
    accepted: Mapped[bool | None] = mapped_column(Boolean, nullable=True)  # 被批评方是否接受（null = 未回应）
    response: Mapped[str] = mapped_column(Text, default="", nullable=False)


class DebateRevision(TimestampMixin, Base):
    __tablename__ = "debate_revisions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("debate_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    participant_id: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    participant_label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    round_no: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    original_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    revised_content: Mapped[str] = mapped_column(Text, default="", nullable=False)
    accepted: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    rejected: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    change_summary: Mapped[str] = mapped_column(Text, default="", nullable=False)


class DebateConclusion(TimestampMixin, Base):
    __tablename__ = "debate_conclusions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("debate_sessions.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    reviewer_participant_id: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    reviewer_label: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    summary: Mapped[str] = mapped_column(Text, default="", nullable=False)
    consensus: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    disagreements: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    tradeoffs: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    risks: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    recommendation: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    tasks: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    degraded: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    stop_reason: Mapped[str] = mapped_column(String(24), default="", nullable=False)


class DebateEvent(Base):
    __tablename__ = "debate_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(
        ForeignKey("debate_sessions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    seq: Mapped[int] = mapped_column(Integer, nullable=False)
    type: Mapped[str] = mapped_column(String(48), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[int] = mapped_column(BigInteger, default=now_ms, nullable=False)

    __table_args__ = (Index("ix_debate_events_session_seq", "session_id", "seq", unique=True),)


# --------------------------------------------------------------------------- 工作流（阶段七）


class Workflow(TimestampMixin, Base):
    __tablename__ = "workflows"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", nullable=False)
    # steps: [{key, name, agent_key, prompt, depends_on: [key]}]，DAG 拓扑执行
    steps: Mapped[list[Any]] = mapped_column(JSON, default=list, nullable=False)
    builtin: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class WorkflowRun(TimestampMixin, Base):
    __tablename__ = "workflow_runs"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    workflow_id: Mapped[str] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), nullable=False, index=True
    )
    goal: Mapped[str] = mapped_column(Text, default="", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="queued", nullable=False)
    error: Mapped[str] = mapped_column(Text, default="", nullable=False)
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    started_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    finished_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)


class WorkflowRunStep(Base):
    __tablename__ = "workflow_run_steps"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    run_id: Mapped[str] = mapped_column(
        ForeignKey("workflow_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    step_key: Mapped[str] = mapped_column(String(64), nullable=False)
    ordinal: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    agent_key: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    output: Mapped[str] = mapped_column(Text, default="", nullable=False)
    error: Mapped[str] = mapped_column(Text, default="", nullable=False)
    prompt: Mapped[str] = mapped_column(Text, default="", nullable=False)
    started_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    finished_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

    __table_args__ = (Index("ix_workflow_run_steps_run_key", "run_id", "step_key", unique=True),)


# --------------------------------------------------------------------------- MCP 服务器（增量）


class McpServer(TimestampMixin, Base):
    __tablename__ = "mcp_servers"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    transport: Mapped[str] = mapped_column(String(10), default="stdio", nullable=False)  # stdio | http
    command: Mapped[str] = mapped_column(Text, default="", nullable=False)
    args: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    # 仅保存环境变量名；变量值写入系统凭据库（mcp:{id}:{KEY}），与 API Key 同一安全边界
    env_keys: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    url: Mapped[str] = mapped_column(Text, default="", nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    # 最近一次连接探测缓存：工具 / 资源目录（不包含任何调用结果）
    tools: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    resources: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list, nullable=False)
    last_status: Mapped[str] = mapped_column(String(16), default="", nullable=False)  # '' | 'ok' | 'error'
    last_error: Mapped[str] = mapped_column(Text, default="", nullable=False)
    last_checked_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
