"""Make the audit table append-only for the runtime role (BR-96).

Migration ``modules.0001`` gives the runtime role DML on every table by default privileges. This
migration revokes UPDATE, DELETE and TRUNCATE on ``audit_auditentry`` from it, leaving SELECT and
INSERT. ``deploy/db-grants.sql`` applies the same rules on servers.
"""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql


def restrict(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(
            sql.SQL("REVOKE UPDATE, DELETE, TRUNCATE ON audit_auditentry FROM {role}").format(
                role=role
            )
        )
        cursor.execute(
            sql.SQL("GRANT SELECT, INSERT ON audit_auditentry TO {role}").format(role=role)
        )


class Migration(migrations.Migration):
    dependencies = [("audit", "0001_audit_entry"), ("modules", "0001_app_role_privileges")]
    operations = [migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop)]
