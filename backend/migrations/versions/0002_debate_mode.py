"""debate mode: providers vendor/pricing, model catalog, credentials ref, debate tables

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-18 14:00:00.000000
"""
from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = '0002'
down_revision: str | None = '0001'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # ---- 增量列（可空，不重建表、不破坏既有数据） ----
    op.add_column('model_providers', sa.Column('vendor', sa.String(length=24), nullable=True))
    op.add_column('model_providers', sa.Column('pricing', sa.JSON(), nullable=True))

    op.create_table(
        'models',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('provider_id', sa.String(length=32), nullable=False),
        sa.Column('model_id', sa.String(length=120), nullable=False),
        sa.Column('label', sa.String(length=120), nullable=False),
        sa.Column('context_window', sa.Integer(), nullable=False),
        sa.Column('input_price', sa.Float(), nullable=False),
        sa.Column('output_price', sa.Float(), nullable=False),
        sa.Column('currency', sa.String(length=8), nullable=False),
        sa.Column('capabilities', sa.JSON(), nullable=False),
        sa.Column('source', sa.String(length=12), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['provider_id'], ['model_providers.id'], name=op.f('fk_models_provider_id_model_providers'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_models')),
    )
    with op.batch_alter_table('models', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_models_provider_id'), ['provider_id'], unique=False)
        batch_op.create_index('ix_models_provider_model', ['provider_id', 'model_id'], unique=True)

    op.create_table(
        'model_credentials',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('provider_id', sa.String(length=32), nullable=False),
        sa.Column('ref', sa.String(length=120), nullable=False),
        sa.Column('key_hint', sa.String(length=40), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['provider_id'], ['model_providers.id'], name=op.f('fk_model_credentials_provider_id_model_providers'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_model_credentials')),
        sa.UniqueConstraint('ref', name=op.f('uq_model_credentials_ref')),
    )
    with op.batch_alter_table('model_credentials', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_model_credentials_provider_id'), ['provider_id'], unique=False)

    op.create_table(
        'debate_sessions',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('conversation_id', sa.String(length=32), nullable=True),
        sa.Column('goal', sa.Text(), nullable=False),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('stage', sa.String(length=20), nullable=False),
        sa.Column('round_no', sa.Integer(), nullable=False),
        sa.Column('rounds', sa.Integer(), nullable=False),
        sa.Column('options', sa.JSON(), nullable=False),
        sa.Column('conclusion', sa.JSON(), nullable=True),
        sa.Column('cost', sa.JSON(), nullable=False),
        sa.Column('error', sa.Text(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['conversation_id'], ['conversations.id'], name=op.f('fk_debate_sessions_conversation_id_conversations'), ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_sessions')),
    )
    with op.batch_alter_table('debate_sessions', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_debate_sessions_conversation_id'), ['conversation_id'], unique=False)

    op.create_table(
        'debate_participants',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('session_id', sa.String(length=32), nullable=False),
        sa.Column('position', sa.Integer(), nullable=False),
        sa.Column('provider_id', sa.String(length=32), nullable=False),
        sa.Column('provider_name', sa.String(length=80), nullable=False),
        sa.Column('vendor', sa.String(length=24), nullable=False),
        sa.Column('model', sa.String(length=120), nullable=False),
        sa.Column('display_name', sa.String(length=120), nullable=False),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('stage', sa.String(length=20), nullable=False),
        sa.Column('round_no', sa.Integer(), nullable=False),
        sa.Column('last_stage', sa.String(length=20), nullable=False),
        sa.Column('tokens_used', sa.Integer(), nullable=False),
        sa.Column('prompt_tokens', sa.Integer(), nullable=False),
        sa.Column('completion_tokens', sa.Integer(), nullable=False),
        sa.Column('calls', sa.Integer(), nullable=False),
        sa.Column('cost', sa.Float(), nullable=False),
        sa.Column('last_latency_ms', sa.Integer(), nullable=False),
        sa.Column('error', sa.Text(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['session_id'], ['debate_sessions.id'], name=op.f('fk_debate_participants_session_id_debate_sessions'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_participants')),
    )
    with op.batch_alter_table('debate_participants', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_debate_participants_session_id'), ['session_id'], unique=False)

    op.create_table(
        'debate_rounds',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('session_id', sa.String(length=32), nullable=False),
        sa.Column('round_no', sa.Integer(), nullable=False),
        sa.Column('stage', sa.String(length=20), nullable=False),
        sa.Column('status', sa.String(length=12), nullable=False),
        sa.Column('summary', sa.Text(), nullable=False),
        sa.Column('started_at', sa.BigInteger(), nullable=False),
        sa.Column('completed_at', sa.BigInteger(), nullable=True),
        sa.ForeignKeyConstraint(['session_id'], ['debate_sessions.id'], name=op.f('fk_debate_rounds_session_id_debate_sessions'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_rounds')),
    )
    with op.batch_alter_table('debate_rounds', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_debate_rounds_session_id'), ['session_id'], unique=False)
        batch_op.create_index('ix_debate_rounds_session_round_stage', ['session_id', 'round_no', 'stage'], unique=True)

    op.create_table(
        'debate_messages',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('session_id', sa.String(length=32), nullable=False),
        sa.Column('participant_id', sa.String(length=32), nullable=False),
        sa.Column('participant_label', sa.String(length=120), nullable=False),
        sa.Column('round_no', sa.Integer(), nullable=False),
        sa.Column('stage', sa.String(length=20), nullable=False),
        sa.Column('kind', sa.String(length=16), nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('structured', sa.JSON(), nullable=True),
        sa.Column('token_in', sa.Integer(), nullable=False),
        sa.Column('token_out', sa.Integer(), nullable=False),
        sa.Column('duration_ms', sa.Integer(), nullable=False),
        sa.Column('seq', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['session_id'], ['debate_sessions.id'], name=op.f('fk_debate_messages_session_id_debate_sessions'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_messages')),
    )
    with op.batch_alter_table('debate_messages', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_debate_messages_session_id'), ['session_id'], unique=False)
        batch_op.create_index('ix_debate_messages_session_seq', ['session_id', 'seq'], unique=True)

    op.create_table(
        'debate_opinions',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('session_id', sa.String(length=32), nullable=False),
        sa.Column('round_no', sa.Integer(), nullable=False),
        sa.Column('from_participant_id', sa.String(length=32), nullable=False),
        sa.Column('from_label', sa.String(length=120), nullable=False),
        sa.Column('target_participant_id', sa.String(length=32), nullable=False),
        sa.Column('target_label', sa.String(length=120), nullable=False),
        sa.Column('kind', sa.String(length=24), nullable=False),
        sa.Column('claim', sa.Text(), nullable=False),
        sa.Column('rationale', sa.Text(), nullable=False),
        sa.Column('severity', sa.String(length=10), nullable=False),
        sa.Column('accepted', sa.Boolean(), nullable=True),
        sa.Column('response', sa.Text(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['session_id'], ['debate_sessions.id'], name=op.f('fk_debate_opinions_session_id_debate_sessions'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_opinions')),
    )
    with op.batch_alter_table('debate_opinions', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_debate_opinions_session_id'), ['session_id'], unique=False)

    op.create_table(
        'debate_revisions',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('session_id', sa.String(length=32), nullable=False),
        sa.Column('participant_id', sa.String(length=32), nullable=False),
        sa.Column('participant_label', sa.String(length=120), nullable=False),
        sa.Column('round_no', sa.Integer(), nullable=False),
        sa.Column('original_content', sa.Text(), nullable=False),
        sa.Column('revised_content', sa.Text(), nullable=False),
        sa.Column('accepted', sa.JSON(), nullable=False),
        sa.Column('rejected', sa.JSON(), nullable=False),
        sa.Column('change_summary', sa.Text(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['session_id'], ['debate_sessions.id'], name=op.f('fk_debate_revisions_session_id_debate_sessions'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_revisions')),
    )
    with op.batch_alter_table('debate_revisions', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_debate_revisions_session_id'), ['session_id'], unique=False)

    op.create_table(
        'debate_conclusions',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('session_id', sa.String(length=32), nullable=False),
        sa.Column('reviewer_participant_id', sa.String(length=32), nullable=False),
        sa.Column('reviewer_label', sa.String(length=120), nullable=False),
        sa.Column('summary', sa.Text(), nullable=False),
        sa.Column('consensus', sa.JSON(), nullable=False),
        sa.Column('disagreements', sa.JSON(), nullable=False),
        sa.Column('tradeoffs', sa.JSON(), nullable=False),
        sa.Column('risks', sa.JSON(), nullable=False),
        sa.Column('recommendation', sa.JSON(), nullable=False),
        sa.Column('tasks', sa.JSON(), nullable=False),
        sa.Column('degraded', sa.Boolean(), nullable=False),
        sa.Column('stop_reason', sa.String(length=24), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.Column('updated_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['session_id'], ['debate_sessions.id'], name=op.f('fk_debate_conclusions_session_id_debate_sessions'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_conclusions')),
        sa.UniqueConstraint('session_id', name=op.f('uq_debate_conclusions_session_id')),
    )

    op.create_table(
        'debate_events',
        sa.Column('id', sa.String(length=32), nullable=False),
        sa.Column('session_id', sa.String(length=32), nullable=False),
        sa.Column('seq', sa.Integer(), nullable=False),
        sa.Column('type', sa.String(length=48), nullable=False),
        sa.Column('payload', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.BigInteger(), nullable=False),
        sa.ForeignKeyConstraint(['session_id'], ['debate_sessions.id'], name=op.f('fk_debate_events_session_id_debate_sessions'), ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id', name=op.f('pk_debate_events')),
    )
    with op.batch_alter_table('debate_events', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_debate_events_session_id'), ['session_id'], unique=False)
        batch_op.create_index('ix_debate_events_session_seq', ['session_id', 'seq'], unique=True)


def downgrade() -> None:
    with op.batch_alter_table('debate_events', schema=None) as batch_op:
        batch_op.drop_index('ix_debate_events_session_seq')
        batch_op.drop_index(batch_op.f('ix_debate_events_session_id'))
    op.drop_table('debate_events')
    op.drop_table('debate_conclusions')
    with op.batch_alter_table('debate_revisions', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_debate_revisions_session_id'))
    op.drop_table('debate_revisions')
    with op.batch_alter_table('debate_opinions', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_debate_opinions_session_id'))
    op.drop_table('debate_opinions')
    with op.batch_alter_table('debate_messages', schema=None) as batch_op:
        batch_op.drop_index('ix_debate_messages_session_seq')
        batch_op.drop_index(batch_op.f('ix_debate_messages_session_id'))
    op.drop_table('debate_messages')
    with op.batch_alter_table('debate_rounds', schema=None) as batch_op:
        batch_op.drop_index('ix_debate_rounds_session_round_stage')
        batch_op.drop_index(batch_op.f('ix_debate_rounds_session_id'))
    op.drop_table('debate_rounds')
    with op.batch_alter_table('debate_participants', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_debate_participants_session_id'))
    op.drop_table('debate_participants')
    with op.batch_alter_table('debate_sessions', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_debate_sessions_conversation_id'))
    op.drop_table('debate_sessions')
    with op.batch_alter_table('model_credentials', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_model_credentials_provider_id'))
    op.drop_table('model_credentials')
    with op.batch_alter_table('models', schema=None) as batch_op:
        batch_op.drop_index('ix_models_provider_model')
        batch_op.drop_index(batch_op.f('ix_models_provider_id'))
    op.drop_table('models')
    with op.batch_alter_table('model_providers', schema=None) as batch_op:
        batch_op.drop_column('pricing')
        batch_op.drop_column('vendor')
