"""Grant the runtime role DML (never DDL) on everything the migrator role creates.

Migrations run as the migrator role (``orgflow_migrator``); the app role (``ORGFLOW_DB_APP_ROLE``,
default ``orgflow_app``) gets SELECT/INSERT/UPDATE/DELETE on tables and USAGE/SELECT on sequences,
now and for tables created later. Append-only tables (audit, P1-C) revoke UPDATE/DELETE themselves.
"""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql

STATEMENTS = (
    "GRANT USAGE ON SCHEMA public TO {role}",
    "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {role}",
    "GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {role}",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public"
    " GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role}",
    "ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO {role}",
)


def grant(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    with schema_editor.connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", [settings.ORGFLOW_DB_APP_ROLE])
        if cursor.fetchone() is None:
            raise RuntimeError(
                f"database role {settings.ORGFLOW_DB_APP_ROLE!r} does not exist; create it first "
                "(development: make dev-db)"
            )
        for statement in STATEMENTS:
            cursor.execute(sql.SQL(statement).format(role=role))


class Migration(migrations.Migration):
    dependencies: list[tuple[str, str]] = [("contenttypes", "0002_remove_content_type_name")]
    operations = [migrations.RunPython(grant, reverse_code=migrations.RunPython.noop)]
