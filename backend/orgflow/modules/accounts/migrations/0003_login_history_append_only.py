"""Make login history append-only for the runtime role (review finding Z-13; USR-07, SEC-06).

Like ``audit.0002`` for the audit table: the runtime role keeps SELECT and INSERT on
``accounts_loginevent`` and loses UPDATE, DELETE and TRUNCATE. No application code changes or
deletes login events. ``deploy/db-grants.sql`` applies the same rule on servers.
"""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql


def restrict(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(
            sql.SQL("REVOKE UPDATE, DELETE, TRUNCATE ON accounts_loginevent FROM {role}").format(
                role=role
            )
        )
        cursor.execute(
            sql.SQL("GRANT SELECT, INSERT ON accounts_loginevent TO {role}").format(role=role)
        )


class Migration(migrations.Migration):
    dependencies = [("accounts", "0002_authorization"), ("modules", "0001_app_role_privileges")]
    operations = [migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop)]
