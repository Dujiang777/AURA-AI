"""Saved excerpts and conversation branch links."""

import sqlalchemy as sa
from alembic import op

from app.storage.reading_tables import register_reading

revision = "0011"
down_revision = "0010"


def tables():
    metadata = sa.MetaData()
    for name in ("accounts", "conversations"):
        sa.Table(name, metadata, sa.Column("id", sa.Text, primary_key=True))
    return register_reading(metadata)


def upgrade():
    for table in tables():
        table.create(op.get_bind())


def downgrade():
    for table in reversed(tables()):
        table.drop(op.get_bind())
