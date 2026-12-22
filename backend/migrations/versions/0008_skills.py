"""Local Skill Center, package registry and invocation audit."""

import sqlalchemy as sa
from alembic import op

from app.storage.skill_tables import register_skills_v1

revision = "0008"
down_revision = "0007"


def upgrade():
    meta = sa.MetaData()
    register_skills_v1(meta)
    meta.create_all(op.get_bind(), checkfirst=False)


def downgrade():
    meta = sa.MetaData()
    register_skills_v1(meta)
    meta.drop_all(op.get_bind())
