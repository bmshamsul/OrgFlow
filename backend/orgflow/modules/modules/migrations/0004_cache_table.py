"""Create the shared cache table (``CACHES['default']``, Django's DatabaseCache).

Throttle counters (``ScopedRateThrottle``) must be the same in every worker process, so the
default cache lives in PostgreSQL: no extra service. The table has the layout of
``manage.py createcachetable`` (``cache_key`` primary key, ``value``, ``expires`` with an index).
It is created whatever the cache backend of the running settings is (tests use a local cache), and
the runtime role gets DML on it (also granted by default privileges and ``deploy/db-grants.sql``).
"""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql

TABLE = "orgflow_cache"


def create(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    table = sql.Identifier(TABLE)
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(
            sql.SQL(
                "CREATE TABLE IF NOT EXISTS {table} ("
                "cache_key varchar(255) NOT NULL PRIMARY KEY, "
                "value text NOT NULL, expires timestamptz NOT NULL)"
            ).format(table=table)
        )
        cursor.execute(
            sql.SQL("CREATE INDEX IF NOT EXISTS {index} ON {table} (expires)").format(
                index=sql.Identifier(f"{TABLE}_expires"), table=table
            )
        )
        cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", [settings.ORGFLOW_DB_APP_ROLE])
        if cursor.fetchone() is not None:
            cursor.execute(
                sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO {role}").format(
                    table=table, role=role
                )
            )


def drop(apps: Any, schema_editor: Any) -> None:
    with schema_editor.connection.cursor() as cursor:
        cursor.execute(sql.SQL("DROP TABLE IF EXISTS {table}").format(table=sql.Identifier(TABLE)))


class Migration(migrations.Migration):
    dependencies = [("modules", "0003_state_version_row")]
    operations = [migrations.RunPython(create, reverse_code=drop)]
