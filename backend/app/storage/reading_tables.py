"""Saved responses are snapshots within the source conversation's lifetime."""

import sqlalchemy as sa


def register_reading(metadata: sa.MetaData):
    text = sa.Text
    saved = sa.Table(
        "saved_excerpts",
        metadata,
        sa.Column("id", text, primary_key=True),
        sa.Column(
            "owner", text, sa.ForeignKey("accounts.id", ondelete="CASCADE"), index=True
        ),
        sa.Column(
            "conversation_id",
            text,
            sa.ForeignKey("conversations.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column("source", text, nullable=False),
        sa.Column("kind", text, nullable=False),
        sa.Column("body", text, nullable=False),
        sa.Column("note", text, nullable=False),
        sa.Column("version", text, nullable=False),
        sa.Column("created", sa.BigInteger, nullable=False),
    )
    branches = sa.Table(
        "chat_branches",
        metadata,
        sa.Column(
            "id",
            text,
            sa.ForeignKey("conversations.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "origin",
            text,
            sa.ForeignKey("conversations.id", ondelete="SET NULL"),
            index=True,
        ),
        sa.Column("anchor", text, nullable=False),
    )
    return saved, branches
