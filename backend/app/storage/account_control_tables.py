"""Schema v0009. No SMTP passwords, OTPs, session tokens or user content."""

import sqlalchemy as sa


def register_account_controls(metadata: sa.MetaData) -> None:
    sa.Table(
        "account_policy",
        metadata,
        sa.Column("name", sa.Text, primary_key=True),
        sa.Column("value", sa.Text, nullable=False),
    )
    sa.Table(
        "account_restrictions",
        metadata,
        sa.Column(
            "uid",
            sa.Text,
            sa.ForeignKey("accounts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("state", sa.Text, nullable=False),
        sa.Column("until_at", sa.Integer, nullable=False),
        sa.Column("version", sa.Text, nullable=False),
    )
    sa.Table(
        "account_admin_events",
        metadata,
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("at", sa.Integer, nullable=False),
        sa.Column("actor", sa.Text, nullable=False),
        sa.Column("subject", sa.Text, nullable=False),
        sa.Column("event", sa.Text, nullable=False),
    )
