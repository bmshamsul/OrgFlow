"""A finalized payroll run is immutable (BR-55): the database refuses to change or delete it, its
lines, its items or its adjustments, whatever code asks. Publishing may still record who asked and
when (``publish_requested_at``, ``published_by_id``)."""

from django.db import migrations

FORWARD = r"""
CREATE FUNCTION payroll_guard_run() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'finalized' THEN
      RAISE EXCEPTION 'A finalized payroll run cannot be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'finalized' AND (
       NEW.status IS DISTINCT FROM OLD.status
    OR NEW.period_id IS DISTINCT FROM OLD.period_id
    OR NEW.stale IS DISTINCT FROM OLD.stale
    OR NEW.currency IS DISTINCT FROM OLD.currency
    OR NEW.employee_count IS DISTINCT FROM OLD.employee_count
    OR NEW.total_gross IS DISTINCT FROM OLD.total_gross
    OR NEW.total_deductions IS DISTINCT FROM OLD.total_deductions
    OR NEW.total_net IS DISTINCT FROM OLD.total_net
    OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
    OR NEW.calculated_at IS DISTINCT FROM OLD.calculated_at
    OR NEW.calculated_by_id IS DISTINCT FROM OLD.calculated_by_id
    OR NEW.finalized_at IS DISTINCT FROM OLD.finalized_at
    OR NEW.finalized_by_id IS DISTINCT FROM OLD.finalized_by_id) THEN
    RAISE EXCEPTION 'A finalized payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER payroll_run_guard BEFORE UPDATE OR DELETE ON payroll_payrollrun
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_run();

CREATE FUNCTION payroll_guard_children() RETURNS trigger AS $$
DECLARE
  target uuid;
BEGIN
  IF TG_TABLE_NAME = 'payroll_runlineitem' THEN
    SELECT run_id INTO target FROM payroll_runline
      WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.line_id ELSE NEW.line_id END;
  ELSE
    target := CASE WHEN TG_OP = 'DELETE' THEN OLD.run_id ELSE NEW.run_id END;
  END IF;
  IF target IS NOT NULL AND EXISTS (
       SELECT 1 FROM payroll_payrollrun WHERE id = target AND status = 'finalized') THEN
    RAISE EXCEPTION 'A finalized payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;

CREATE TRIGGER payroll_runline_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_runline
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_children();
CREATE TRIGGER payroll_runlineitem_guard BEFORE INSERT OR UPDATE OR DELETE ON payroll_runlineitem
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_children();
CREATE TRIGGER payroll_runadjustment_guard
  BEFORE INSERT OR UPDATE OR DELETE ON payroll_runadjustment
  FOR EACH ROW EXECUTE FUNCTION payroll_guard_children();
"""

REVERSE = """
DROP TRIGGER payroll_runadjustment_guard ON payroll_runadjustment;
DROP TRIGGER payroll_runlineitem_guard ON payroll_runlineitem;
DROP TRIGGER payroll_runline_guard ON payroll_runline;
DROP FUNCTION payroll_guard_children();
DROP TRIGGER payroll_run_guard ON payroll_payrollrun;
DROP FUNCTION payroll_guard_run();
"""


class Migration(migrations.Migration):
    dependencies = [("payroll", "0001_initial")]
    operations = [migrations.RunSQL(FORWARD, reverse_sql=REVERSE)]
