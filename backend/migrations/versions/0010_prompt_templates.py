"""Add local workspace and personal prompt libraries."""

import sqlalchemy as sa
from alembic import op

from app.storage.prompt_tables import register_prompts

revision = "0010"
down_revision = "0009"


def table():
    metadata = sa.MetaData()
    sa.Table("accounts", metadata, sa.Column("id", sa.Text, primary_key=True))
    return register_prompts(metadata)


def upgrade():
    table().create(op.get_bind())


def downgrade():
    table().drop(op.get_bind())
