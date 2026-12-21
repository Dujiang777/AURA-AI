"""mcp_servers: MCP server registry with cached tool/resource catalogs

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-21 10:30:00.000000
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '0005'
down_revision: str | None = '0004'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        'mcp_servers',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('name', sa.String(length=120), nullable=False),
        sa.Column('transport', sa.String(length=10), nullable=False),
        sa.Column('command', sa.Text(), nullable=False),
        sa.Column('args', sa.JSON(), nullable=False),
        sa.Column('env_keys', sa.JSON(), nullable=False),
        sa.Column('url', sa.Text(), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('tools', sa.JSON(), nullable=False),
        sa.Column('resources', sa.JSON(), nullable=False),
        sa.Column('last_status', sa.String(length=16), nullable=False),
        sa.Column('last_error', sa.Text(), nullable=False),
        sa.Column('last_checked_at', sa.BigInteger(), nullable=True),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )


def downgrade() -> None:
    op.drop_table('mcp_servers')
