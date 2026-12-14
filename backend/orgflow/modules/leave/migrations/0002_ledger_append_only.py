"""The leave ledger is append-only for the runtime role: a balance is explained by its entries, so
an entry is never edited or deleted (a correction is a new entry). ``deploy/db-grants.sql``
restates the rule for servers."""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql


def restrict(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(
            sql.SQL("REVOKE UPDATE, DELETE, TRUNCATE ON leave_leaveledgerentry FROM {role}").format(
                role=role
            )
        )
        cursor.execute(
            sql.SQL("GRANT SELECT, INSERT ON leave_leaveledgerentry TO {role}").format(role=role)
        )


class Migration(migrations.Migration):
    dependencies = [("leave", "0001_initial"), ("modules", "0001_app_role_privileges")]
    operations = [migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop)]
