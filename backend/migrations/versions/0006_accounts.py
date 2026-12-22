"""Local identities are separate from existing workspace data."""

import sqlalchemy as sa
from alembic import op

from app.storage.account_tables import register_accounts_v1

revision = "0006"
down_revision = "0005"


def upgrade():
    metadata = sa.MetaData(
        naming_convention={"uq": "uq_%(table_name)s_%(column_0_name)s"}
    )
    projects = sa.Table(
        "projects", metadata, sa.Column("id", sa.String(32), primary_key=True)
    )
    register_accounts_v1(metadata)
    metadata.create_all(
        op.get_bind(),
        tables=[t for t in metadata.sorted_tables if t is not projects],
        checkfirst=False,
    )
    for name, permissions in [
        ("Super Admin", "users roles teams projects security"),
        ("System Admin", "users teams projects security"),
        ("Security Admin", "security"),
        ("Organization Admin", "teams"),
        ("Project Manager", "projects"),
        ("Developer", ""),
        ("Member", ""),
        ("Guest", ""),
    ]:
        op.execute(f"INSERT INTO account_roles VALUES ('{name}','{permissions}',1)")


def downgrade():
    for name in (
        "project_access",
        "account_invites",
        "account_members",
        "account_groups",
        "account_keys",
        "account_challenges",
        "account_history",
        "account_sessions",
        "accounts",
        "account_roles",
    ):
        op.execute("DROP TABLE " + name)
