"""Frozen schema for migration 0007. Milliseconds, currency units per million tokens."""

import sqlalchemy as sa


def register_tower_v1(meta):
    def text(name):
        return sa.Column(name, sa.Text)

    def number(name):
        return sa.Column(name, sa.Integer)

    def key():
        return sa.Column("id", sa.Text, primary_key=True, nullable=False)

    sa.Table(
        "execution_events",
        meta,
        sa.Column("event_id", sa.Integer, primary_key=True, nullable=False),
        text("event_type"),
        number("timestamp"),
        text("task_id"),
        text("agent_id"),
        text("provider_id"),
        text("model_id"),
        text("status"),
        number("duration"),
        text("metadata"),
        sa.Index("ix_tower_task_events", "task_id", "event_id"),
        sqlite_autoincrement=True,
    )
    sa.Table(
        "model_calls",
        meta,
        key(),
        text("mode"),
        text("task_id"),
        text("project_id"),
        text("agent_id"),
        text("provider_id"),
        text("model_id"),
        text("stage"),
        text("status"),
        number("started"),
        number("ended"),
        number("first_delta"),
        number("prompt"),
        number("completion"),
        number("cached"),
        text("usage_source"),
        text("currency"),
        sa.Column("cost", sa.Float),
        text("cost_source"),
        text("pricing"),
        text("error_code"),
        number("output_chars"),
        sa.Index("ix_tower_usage", "started", "provider_id", "model_id"),
        sa.Index("ix_tower_task", "task_id", "started"),
    )
    sa.Table(
        "budget_rules",
        meta,
        key(),
        text("scope"),
        text("target"),
        text("provider_id"),
        number("token_limit"),
        sa.Column("cost_limit", sa.Float),
        text("currency"),
        number("warning"),
        number("updated_at"),
    )
    sa.Table(
        "tower_model_blocks",
        meta,
        sa.Column("provider_id", sa.Text, primary_key=True),
        sa.Column("model_id", sa.Text, primary_key=True),
        number("updated_at"),
    )
