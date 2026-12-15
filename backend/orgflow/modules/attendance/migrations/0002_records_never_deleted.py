"""Attendance records and corrections are never deleted by the runtime role (BR-41): a record is
a fact, closed once and corrected only by a further record. ``deploy/db-grants.sql`` restates the
rule for servers. Updates stay allowed: a record is closed by its check-out or automatically."""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql

TABLES = ("attendance_attendancerecord", "attendance_attendancecorrection")


def restrict(apps: Any, schema_editor: Any) -> None:
    role = sql.Identifier(settings.ORGFLOW_DB_APP_ROLE)
    with schema_editor.connection.cursor() as cursor:
        for table in TABLES:
            cursor.execute(
                sql.SQL("REVOKE DELETE, TRUNCATE ON {table} FROM {role}").format(
                    table=sql.Identifier(table), role=role
                )
            )


class Migration(migrations.Migration):
    dependencies = [("attendance", "0001_initial"), ("modules", "0001_app_role_privileges")]
    operations = [migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop)]
