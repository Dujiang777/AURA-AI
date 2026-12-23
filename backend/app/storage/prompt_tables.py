"""Prompt library v1. A null owner is the shared, signed-out local library."""

import sqlalchemy as sa


def register_prompts(metadata: sa.MetaData) -> sa.Table:
    return sa.Table(
        "prompt_templates",
        metadata,
        sa.Column("id", sa.Text, primary_key=True),
        sa.Column(
            "owner", sa.Text, sa.ForeignKey("accounts.id", ondelete="CASCADE"), index=True
        ),
        sa.Column("title", sa.Text, nullable=False),
        sa.Column("body", sa.Text, nullable=False),
        sa.Column("favorite", sa.Boolean, nullable=False),
        sa.Column("builtin", sa.Text),
        sa.Column("version", sa.Text, nullable=False),
    )
