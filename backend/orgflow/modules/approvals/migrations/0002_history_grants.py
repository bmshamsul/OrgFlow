"""Approval history is permanent (BR-62, BR-05): the runtime role cannot delete requests or steps
and can only append comments. ``deploy/db-grants.sql`` restates these rules for servers."""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql


def restrict(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    with schema_editor.connection.cursor() as cursor:
        for table in ("approvals_approvalrequest", "approvals_approvalstep"):
            cursor.execute(
                sql.SQL("REVOKE DELETE, TRUNCATE ON {table} FROM {role}").format(
                    table=sql.Identifier(table), role=role
                )
            )
        cursor.execute(
            sql.SQL(
                "REVOKE UPDATE, DELETE, TRUNCATE ON approvals_approvalcomment FROM {role}"
            ).format(role=role)
        )
        cursor.execute(
            sql.SQL("GRANT SELECT, INSERT ON approvals_approvalcomment TO {role}").format(role=role)
        )


class Migration(migrations.Migration):
    dependencies = [("approvals", "0001_initial"), ("modules", "0001_app_role_privileges")]
    operations = [migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop)]
