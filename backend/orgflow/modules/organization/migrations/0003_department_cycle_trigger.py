"""Database guard against department cycles (BR-30), in addition to the service check.

A transaction-scoped advisory lock serializes tree changes so two concurrent moves cannot each pass
the check and together form a cycle.
"""

from django.db import migrations

FORWARD = """
CREATE FUNCTION organization_department_no_cycle() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.parent_id IS NULL THEN
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('organization_department_tree'));
    IF EXISTS (
        WITH RECURSIVE ancestors(id) AS (
            SELECT NEW.parent_id
            UNION
            SELECT d.parent_id FROM organization_department d
            JOIN ancestors a ON d.id = a.id
            WHERE d.parent_id IS NOT NULL
        )
        SELECT 1 FROM ancestors WHERE id = NEW.id
    ) THEN
        RAISE EXCEPTION 'department cycle' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'chk_department_acyclic';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_department_no_cycle
    BEFORE INSERT OR UPDATE OF parent_id ON organization_department
    FOR EACH ROW EXECUTE FUNCTION organization_department_no_cycle();
"""

REVERSE = """
DROP TRIGGER IF EXISTS trg_department_no_cycle ON organization_department;
DROP FUNCTION IF EXISTS organization_department_no_cycle();
"""


class Migration(migrations.Migration):
    dependencies = [("organization", "0002_department_head")]
    operations = [migrations.RunSQL(FORWARD, REVERSE)]
