"""Index local activity windows without rebuilding or rewriting any rows."""

from alembic import op

revision = "0012"
down_revision = "0011"


def upgrade():
    op.create_index(
        "ix_conversations_created_project",
        "conversations",
        ["created_at", "project_id"],
    )
    op.create_index(
        "ix_messages_created_chat_role",
        "messages",
        ["created_at", "conversation_id", "role"],
    )


def downgrade():
    op.drop_index("ix_messages_created_chat_role", table_name="messages")
    op.drop_index("ix_conversations_created_project", table_name="conversations")
