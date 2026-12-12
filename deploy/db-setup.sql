-- First-time database setup (deployment-guide.md section 2). Run once as the PostgreSQL superuser:
--   sudo -u postgres psql -X -v ON_ERROR_STOP=1 -f deploy/db-setup.sql
-- It creates the two roles WITHOUT passwords. Set the passwords interactively afterwards so they
-- never appear in a file, a shell history or a process list:
--   sudo -u postgres psql -c '\password orgflow_migrator'
--   sudo -u postgres psql -c '\password orgflow_app'
-- Then run the migrations as orgflow_migrator and apply deploy/db-grants.sql.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orgflow_migrator') THEN
    CREATE ROLE orgflow_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orgflow_app') THEN
    CREATE ROLE orgflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

SELECT 'CREATE DATABASE orgflow OWNER orgflow_migrator ENCODING ''UTF8'''
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'orgflow')\gexec

REVOKE ALL ON DATABASE orgflow FROM PUBLIC;
GRANT CONNECT ON DATABASE orgflow TO orgflow_migrator, orgflow_app;
