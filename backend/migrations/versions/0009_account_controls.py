"""Registration policy, account restrictions and administrative events."""

import sqlalchemy as sa
from alembic import op

from app.storage.account_control_tables import register_account_controls

revision = "0009"
down_revision = "0008"


def tables():
    metadata = sa.MetaData()
    sa.Table("accounts", metadata, sa.Column("id", sa.Text, primary_key=True))
    register_account_controls(metadata)
    return metadata, [t for t in metadata.sorted_tables if t.name != "accounts"]


def upgrade():
    metadata, added = tables()
    metadata.create_all(op.get_bind(), tables=added, checkfirst=False)


def downgrade():
    metadata, added = tables()
    metadata.drop_all(op.get_bind(), tables=added)
