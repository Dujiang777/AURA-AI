"""Keep user-approved reference material separate from the new work order."""

import sqlalchemy as sa
from alembic import op

from app.storage.studio_tables import register_relays

revision = "0014"
down_revision = "0013"


def table():
    meta = sa.MetaData()
    for name in ("studio_jobs", "debate_sessions"):
        sa.Table(name, meta, sa.Column("id", sa.Text, primary_key=True))
    return register_relays(meta)


def upgrade():
    table().create(op.get_bind())


def downgrade():
    table().drop(op.get_bind())
