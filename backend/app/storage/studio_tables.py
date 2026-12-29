"""Account-scoped work queues and blind evaluations. Score positions refer to shuffled outputs."""

import sqlalchemy as sa


def register_studio(metadata):
    def ident():
        return sa.Column("id", sa.Text, primary_key=True)

    def owner():
        return sa.Column(
            "owner",
            sa.Text,
            sa.ForeignKey("accounts.id", ondelete="CASCADE"),
            index=True,
        )

    staff = sa.Table(
        "studio_staff",
        metadata,
        ident(),
        owner(),
        sa.Column("profile", sa.Text, nullable=False),
        sa.Column("updated", sa.BigInteger, nullable=False),
    )
    jobs = sa.Table(
        "studio_jobs",
        metadata,
        ident(),
        owner(),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column(
            "staff",
            sa.Text,
            sa.ForeignKey("studio_staff.id", ondelete="CASCADE"),
            index=True,
        ),
        sa.Column("prompt", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("blind", sa.Integer, nullable=False),
        sa.Column("scores", sa.Text),
        sa.Column("created", sa.BigInteger, nullable=False),
    )
    outputs = sa.Table(
        "studio_outputs",
        metadata,
        ident(),
        sa.Column(
            "job",
            sa.Text,
            sa.ForeignKey("studio_jobs.id", ondelete="CASCADE"),
            index=True,
            nullable=False,
        ),
        sa.Column("seat", sa.Integer, nullable=False),
        sa.Column("provider", sa.Text, nullable=False),
        sa.Column("model", sa.Text, nullable=False),
        sa.Column("endpoint", sa.Text, nullable=False),
        sa.Column("status", sa.Text, nullable=False),
        sa.Column("answer", sa.Text, nullable=False),
        sa.Column("error", sa.Text, nullable=False),
    )
    return staff, jobs, outputs


def register_relays(metadata):
    return sa.Table(
        "studio_relays",
        metadata,
        sa.Column(
            "job",
            sa.Text,
            sa.ForeignKey("studio_jobs.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.Text, nullable=False),
        sa.Column(
            "parent",
            sa.Text,
            sa.ForeignKey("studio_jobs.id", ondelete="SET NULL"),
            index=True,
        ),
        sa.Column(
            "debate", sa.Text, sa.ForeignKey("debate_sessions.id", ondelete="SET NULL")
        ),
        sa.Column("seat", sa.Integer, nullable=False),
        sa.Column("excerpt", sa.Text, nullable=False),
        sa.Column("receipt", sa.Text, nullable=False),
        sa.UniqueConstraint("receipt", name="uq_studio_relays_receipt"),
    )
