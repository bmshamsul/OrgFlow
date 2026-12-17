"""An issued invoice is immutable in the database too (BR-81): once its status is not ``draft`` only
the payment state (status, paid total) and the void fields can change, its lines cannot be touched,
and it cannot be deleted. Payments and party notes are append-only for the runtime role: a mistake
is a reversing entry (payments) and notes are never edited. ``deploy/db-grants.sql`` restates the
privileges for servers."""

from typing import Any

from django.conf import settings
from django.db import migrations
from psycopg import sql

TABLES = ("sales_invoicepayment", "sales_partynote")

FORWARD = r"""
CREATE FUNCTION sales_guard_invoice() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'An issued invoice cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'draft' AND (
       NEW.number IS DISTINCT FROM OLD.number
    OR NEW.party_id IS DISTINCT FROM OLD.party_id
    OR NEW.contact_id IS DISTINCT FROM OLD.contact_id
    OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
    OR NEW.department_id IS DISTINCT FROM OLD.department_id
    OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.payment_terms_days IS DISTINCT FROM OLD.payment_terms_days
    OR NEW.issue_date IS DISTINCT FROM OLD.issue_date
    OR NEW.due_date IS DISTINCT FROM OLD.due_date
    OR NEW.notes IS DISTINCT FROM OLD.notes
    OR NEW.terms IS DISTINCT FROM OLD.terms
    OR NEW.discount_type IS DISTINCT FROM OLD.discount_type
    OR NEW.discount_value IS DISTINCT FROM OLD.discount_value
    OR NEW.subtotal IS DISTINCT FROM OLD.subtotal
    OR NEW.discount_total IS DISTINCT FROM OLD.discount_total
    OR NEW.document_discount IS DISTINCT FROM OLD.document_discount
    OR NEW.tax_total IS DISTINCT FROM OLD.tax_total
    OR NEW.total IS DISTINCT FROM OLD.total
    OR NEW.source_quotation_id IS DISTINCT FROM OLD.source_quotation_id
    OR NEW.issued_at IS DISTINCT FROM OLD.issued_at
    OR NEW.issued_by_id IS DISTINCT FROM OLD.issued_by_id) THEN
    RAISE EXCEPTION 'An issued invoice cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'void' AND NEW.status <> 'void' THEN
    RAISE EXCEPTION 'A void invoice cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'draft' AND NEW.status = 'draft' THEN
    RAISE EXCEPTION 'An issued invoice cannot go back to draft' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER sales_invoice_guard BEFORE UPDATE OR DELETE ON sales_invoice
  FOR EACH ROW EXECUTE FUNCTION sales_guard_invoice();

CREATE FUNCTION sales_guard_invoice_lines() RETURNS trigger AS $$
DECLARE
  target uuid;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD.invoice_id ELSE NEW.invoice_id END;
  IF EXISTS (SELECT 1 FROM sales_invoice WHERE id = target AND status <> 'draft') THEN
    RAISE EXCEPTION 'The lines of an issued invoice cannot be changed'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER sales_invoiceline_guard BEFORE INSERT OR UPDATE OR DELETE ON sales_invoiceline
  FOR EACH ROW EXECUTE FUNCTION sales_guard_invoice_lines();
"""

REVERSE = """
DROP TRIGGER sales_invoiceline_guard ON sales_invoiceline;
DROP FUNCTION sales_guard_invoice_lines();
DROP TRIGGER sales_invoice_guard ON sales_invoice;
DROP FUNCTION sales_guard_invoice();
"""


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
    dependencies = [("sales", "0001_initial"), ("modules", "0001_app_role_privileges")]
    operations = [
        migrations.RunSQL(FORWARD, reverse_sql=REVERSE),
        migrations.RunPython(restrict, reverse_code=migrations.RunPython.noop),
    ]
