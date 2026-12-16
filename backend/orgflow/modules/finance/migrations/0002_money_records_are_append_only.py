"""Payments, repayments and budget revisions are append-only for the runtime role: what was paid
and what an allocation used to be is explained by these rows, so they are never edited or deleted
(a correction is a new row). ``deploy/db-grants.sql`` restates the rule for servers."""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql

TABLES = (
    "finance_reimbursement",
    "finance_reimbursementline",
    "finance_advancerepayment",
    "finance_budgetrevision",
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
    dependencies = [("finance", "0001_initial"), ("modules", "0001_app_role_privileges")]
    operations = [migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop)]
