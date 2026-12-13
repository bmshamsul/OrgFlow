"""Database guard against reporting cycles (BR-32), in addition to the service check."""

from django.db import migrations

FORWARD = """
CREATE FUNCTION people_employee_no_manager_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.manager_id IS NULL THEN
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('people_reporting_tree'));
    IF EXISTS (
        WITH RECURSIVE chain(id) AS (
            SELECT NEW.manager_id
            UNION
            SELECT e.manager_id FROM people_employee e
            JOIN chain c ON e.id = c.id
            WHERE e.manager_id IS NOT NULL
        )
        SELECT 1 FROM chain WHERE id = NEW.id
    ) THEN
        RAISE EXCEPTION 'reporting cycle' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'chk_employee_manager_acyclic';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_employee_no_manager_cycle
    BEFORE INSERT OR UPDATE OF manager_id ON people_employee
    FOR EACH ROW EXECUTE FUNCTION people_employee_no_manager_cycle();
"""

REVERSE = """
DROP TRIGGER IF EXISTS trg_employee_no_manager_cycle ON people_employee;
DROP FUNCTION IF EXISTS people_employee_no_manager_cycle();
"""


class Migration(migrations.Migration):
    dependencies = [("people", "0001_employee")]
    operations = [migrations.RunSQL(FORWARD, REVERSE)]
