"""Skill registry v1. Package versions are immutable once installed."""

import sqlalchemy as sa


def register_skills_v1(meta):
    def col(name, kind=sa.Text, pk=False):
        return sa.Column(name, kind, primary_key=pk, nullable=False)

    sa.Table(
        "skill_versions",
        meta,
        col("name", pk=True),
        col("version", pk=True),
        col("origin"),
        col("bundle"),
        col("created", sa.Integer),
    )
    sa.Table(
        "skill_installs",
        meta,
        col("name", pk=True),
        col("version"),
        col("enabled", sa.Integer),
        col("settings"),
        col("updated", sa.Integer),
    )
    sa.Table(
        "skill_runs",
        meta,
        col("id", pk=True),
        col("name"),
        col("version"),
        col("mode"),
        col("task_id"),
        col("project_id"),
        col("agent_id"),
        col("status"),
        col("started", sa.Integer),
        col("ended", sa.Integer),
        col("code"),
        sa.Index("ix_skills_task", "task_id"),
        sa.Index("ix_skills_usage", "name", "started"),
    )
