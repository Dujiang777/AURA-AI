"""Personal staff, arena results, and destination locks for routed chats."""
import sqlalchemy as sa
from alembic import op

from app.storage.studio_tables import register_studio

revision = "0013"
down_revision = "0012"


def tables():
    meta = sa.MetaData()
    sa.Table("accounts", meta, sa.Column("id", sa.Text, primary_key=True))
    return register_studio(meta)


def upgrade():
    for table in tables():
        table.create(op.get_bind())
    op.add_column("conversations", sa.Column("route_lock", sa.Text))


def downgrade():
    op.drop_column("conversations", "route_lock")
    for table in reversed(tables()):
        table.drop(op.get_bind())
