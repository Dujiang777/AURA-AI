"""Frozen schema used by migration 0006. Extend via new migrations. SQLAlchemy Core metadata for local account records. Timestamps are Unix seconds."""

import sqlalchemy as sa


def register_accounts_v1(metadata: sa.MetaData) -> None:
    def table(name, *columns):
        sa.Table(name, metadata, *columns)

    def pk(name="id"):
        return sa.Column(name, sa.Text, primary_key=True, nullable=False)

    def user(required=False):
        return sa.Column(
            "uid",
            sa.Text,
            sa.ForeignKey("accounts.id", ondelete="CASCADE"),
            nullable=not required,
        )

    def integer(name, default=None):
        return sa.Column(name, sa.Integer, server_default=default)

    def text(name):
        return sa.Column(name, sa.Text)

    def required(name):
        return sa.Column(name, sa.Text, nullable=False)

    def number(name):
        return sa.Column(name, sa.Integer, nullable=False)

    table(
        "account_roles",
        pk("name"),
        required("permissions"),
        sa.Column("builtin", sa.Integer, nullable=False, server_default="0"),
    )
    table(
        "accounts",
        pk(),
        sa.Column("username", sa.Text(collation="NOCASE"), unique=True, nullable=False),
        required("nickname"),
        sa.Column("email", sa.Text(collation="NOCASE"), unique=True),
        integer("verified", "0"),
        sa.Column("bio", sa.Text, server_default=sa.text("''")),
        sa.Column("avatar", sa.Text, server_default=sa.text("''")),
        sa.Column(
            "role",
            sa.Text,
            sa.ForeignKey("account_roles.name", onupdate="CASCADE"),
            nullable=False,
        ),
        integer("disabled", "0"),
        required("password"),
        text("recovery"),
        number("created"),
        text("mfa"),
        integer("last_otp", "0"),
        sa.Column("prefs", sa.Text, server_default="{}"),
    )
    table(
        "account_sessions",
        pk(),
        sa.Column("digest", sa.Text, unique=True, nullable=False),
        user(True),
        text("device"),
        text("ip"),
        integer("created"),
        integer("active"),
        integer("expires"),
    )
    table(
        "account_history",
        user(True),
        number("at"),
        text("ip"),
        text("device"),
        text("event"),
    )
    table(
        "account_challenges",
        pk(),
        user(),
        required("kind"),
        text("value"),
        number("expires"),
    )
    table(
        "account_keys",
        pk(),
        user(True),
        sa.Column("public", sa.LargeBinary, nullable=False),
        number("counter"),
        required("rp"),
    )
    table(
        "account_groups",
        pk(),
        required("kind"),
        required("name"),
        sa.Column(
            "parent", sa.Text, sa.ForeignKey("account_groups.id", ondelete="RESTRICT")
        ),
    )
    table(
        "account_members",
        sa.Column(
            "gid",
            sa.Text,
            sa.ForeignKey("account_groups.id", ondelete="CASCADE"),
            nullable=False,
        ),
        user(True),
        sa.PrimaryKeyConstraint("gid", "uid"),
    )
    table(
        "account_invites",
        pk("digest"),
        sa.Column(
            "gid", sa.Text, sa.ForeignKey("account_groups.id", ondelete="CASCADE")
        ),
        number("expires"),
    )
    table(
        "project_access",
        sa.Column(
            "project",
            sa.Text,
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            primary_key=True,
            nullable=False,
        ),
        sa.Column(
            "gid",
            sa.Text,
            sa.ForeignKey("account_groups.id", ondelete="RESTRICT"),
            nullable=False,
        ),
    )
