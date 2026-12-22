"""Transactional outbox for the existing runtimes. Do not copy payloads or arguments."""

import sqlalchemy as sa
from alembic import op

from app.storage.tower_tables import register_tower_v1

revision = "0007"
down_revision = "0006"

NOW = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"


def upgrade():
    meta = sa.MetaData()
    register_tower_v1(meta)
    meta.create_all(op.get_bind(), checkfirst=False)
    op.execute(
        "UPDATE account_roles SET permissions=permissions || ' monitor control' WHERE builtin=1 AND name IN ('Super Admin','System Admin')"
    )
    op.execute(
        "UPDATE account_roles SET permissions=permissions || ' monitor' WHERE builtin=1 AND name='Security Admin'"
    )

    def capture(
        table,
        name,
        kind,
        status="NEW.status",
        task="NULL",
        agent="NULL",
        info="'{}'",
        provider="NULL",
        model="NULL",
        duration="NULL",
        change=None,
        condition="1",
    ):
        operation = "INSERT" if change is None else "UPDATE OF " + change
        if change:
            condition += f" AND OLD.{change} IS NOT NEW.{change}"
        op.execute(f"""CREATE TRIGGER tower_{name} AFTER {operation} ON {table}
            WHEN {condition} BEGIN
              INSERT INTO execution_events
                (event_type,timestamp,task_id,agent_id,provider_id,model_id,status,duration,metadata)
              VALUES ({kind},{NOW},{task},{agent},{provider},{model},{status},{duration},{info});
            END""")

    capture("agents", "agent", "'agent.created'", "'idle'", agent="NEW.key")
    for table, prefix in (
        ("tasks", "task"),
        ("debate_sessions", "debate"),
        ("workflow_runs", "workflow"),
    ):
        capture(table, prefix + "_start", f"'{prefix}.created'", task="NEW.id")
        capture(
            table,
            prefix + "_status",
            f"'{prefix}.'||NEW.status",
            task="NEW.id",
            change="status",
        )
    for table, name, task, agent in (
        (
            "task_events",
            "task_event",
            "NEW.task_id",
            "json_extract(NEW.payload,'$.agent_key')",
        ),
        (
            "debate_events",
            "debate_event",
            "NEW.session_id",
            "json_extract(NEW.payload,'$.participant_id')",
        ),
    ):
        capture(
            table,
            name,
            "NEW.type",
            "coalesce(json_extract(NEW.payload,'$.status'),'event')",
            task,
            agent,
            "json_object('sequence',NEW.seq)",
            condition="NEW.type NOT LIKE '%.delta' AND NEW.type NOT IN ('task.created','debate.created','task.paused','debate.paused','task.completed','debate.completed','task.failed','debate.failed','task.cancelled','debate.cancelled')",
        )
    for change in (None, "status"):
        suffix = "_change" if change else "_new"
        capture(
            "workflow_run_steps",
            "step" + suffix,
            "'workflow.step.'||NEW.status",
            task="NEW.run_id",
            agent="NEW.agent_key",
            info="json_object('ordinal',NEW.ordinal)",
            change=change,
        )
        capture(
            "debate_participants",
            "actor" + suffix,
            "'participant.'||NEW.status",
            task="NEW.session_id",
            agent="NEW.id",
            provider="NEW.provider_id",
            model="NEW.model",
            change=change,
        )
        capture(
            "approvals",
            "approval" + suffix,
            "'approval.'||NEW.status",
            task="NEW.task_id",
            info="json_object('approval_id',NEW.id,'risk',NEW.risk_level)",
            change=change,
        )
        capture(
            "tool_calls",
            "tool" + suffix,
            "CASE WHEN NEW.status='running' THEN 'tool.started' ELSE 'tool.'||NEW.status END",
            task="NEW.task_id",
            agent="NEW.agent_id",
            duration="NEW.duration_ms",
            info="json_object('tool',NEW.tool_name,'call_id',NEW.id,'risk',NEW.risk_level)",
            change=change,
        )
    capture(
        "mcp_servers",
        "mcp",
        "'mcp.probe'",
        status="NEW.last_status",
        info="json_object('server_id',NEW.id)",
        change="last_checked_at",
    )
    capture(
        "conversations",
        "switch",
        "'model.switched'",
        "'changed'",
        task="NEW.id",
        model="NEW.model_name",
        provider="NEW.model_provider_id",
        change="model_name",
    )
    capture(
        "conversations",
        "provider",
        "'model.switched'",
        "'changed'",
        task="NEW.id",
        model="NEW.model_name",
        provider="NEW.model_provider_id",
        change="model_provider_id",
        condition="OLD.model_name IS NEW.model_name",
    )
    capture(
        "model_providers",
        "default_model",
        "'model.default_changed'",
        "'changed'",
        provider="NEW.id",
        model="NEW.default_model",
        change="default_model",
    )
    capture(
        "projects",
        "project",
        "'project.created'",
        "NEW.status",
        info="json_object('project_id',NEW.id)",
    )
    capture(
        "documents",
        "doc",
        "'project.document'",
        "'added'",
        info="json_object('document_id',NEW.id)",
    )
    for change in (None, "status"):
        capture(
            "model_calls",
            "call" if not change else "response",
            """CASE NEW.status WHEN 'thinking' THEN 'model.request'
                   WHEN 'streaming' THEN 'model.streaming' WHEN 'blocked' THEN 'model.blocked'
                   ELSE 'model.response' END""",
            task="NEW.task_id",
            agent="NEW.agent_id",
            provider="NEW.provider_id",
            model="NEW.model_id",
            duration="NEW.ended-NEW.started",
            info="json_object('call_id',NEW.id,'stage',NEW.stage,'mode',NEW.mode,'error',NEW.error_code,'input',NEW.prompt,'output',NEW.completion,'chars',NEW.output_chars)",
            change=change,
        )
    op.execute("""INSERT INTO execution_events(event_type,timestamp,agent_id,status,metadata)
                  SELECT 'agent.created', created_at, key, 'idle', '{}' FROM agents ORDER BY created_at""")
    for table, ref in (("task_events", "task_id"), ("debate_events", "session_id")):
        op.execute(f"""INSERT INTO execution_events(event_type,timestamp,task_id,status,metadata)
                     SELECT type,created_at,{ref},'historical',json_object('sequence',seq)
                     FROM {table} WHERE type NOT LIKE '%.delta' ORDER BY created_at,seq""")


def downgrade():
    names = (
        op.get_bind()
        .exec_driver_sql(
            "SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'tower_*'"
        )
        .scalars()
        .all()
    )
    for name in names:
        op.execute('DROP TRIGGER "' + name.replace('"', '""') + '"')
    op.execute(
        "UPDATE account_roles SET permissions=trim(replace(replace(' '||permissions,' monitor',''),' control',''))"
    )
    meta = sa.MetaData()
    register_tower_v1(meta)
    meta.drop_all(op.get_bind())
