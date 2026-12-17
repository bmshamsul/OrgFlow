"""Who read and acknowledged an announcement is a record: the first time counts and nothing is
changed or removed.

The runtime role may only read and add rows. ``deploy/db-grants.sql`` restates the privileges
for servers. No code may ``select_for_update`` these tables (the lock needs UPDATE).
"""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql

TABLES = (
    "announcements_announcementread",
    "announcements_announcementacknowledgement",
)


def restrict(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    with schema_editor.connection.cursor() as cursor:
        for table in TABLES:
            name = sql.Identifier(table)
            cursor.execute(
                sql.SQL("REVOKE UPDATE, DELETE, TRUNCATE ON {t} FROM {role}").format(
                    t=name, role=role
                )
            )
            cursor.execute(
                sql.SQL("GRANT SELECT, INSERT ON {t} TO {role}").format(t=name, role=role)
            )


class Migration(migrations.Migration):
    dependencies = [("announcements", "0001_initial"), ("modules", "0001_app_role_privileges")]
    operations = [migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop)]
