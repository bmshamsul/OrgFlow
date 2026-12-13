-- OrgFlow database grants. Run as the database owner after each upgrade's migrations:
--   psql -X -v ON_ERROR_STOP=1 -v app_role=orgflow_app -d orgflow -f deploy/db-grants.sql
-- The migrator role (orgflow_migrator) owns the schema and runs DDL; the runtime role gets DML only.
-- Migrations apply the same rules (modules.0001, audit.0002); this file restates them for servers
-- and is safe to run repeatedly.

\if :{?app_role}
\else
  \set app_role orgflow_app
\endif

GRANT CONNECT ON DATABASE :"DBNAME" TO :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role";
REVOKE CREATE ON SCHEMA public FROM :"app_role";

-- DML on application tables and sequences, now and for tables the migrator creates later.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE orgflow_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE orgflow_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";

-- Append-only audit (BR-96): SELECT and INSERT only.
REVOKE UPDATE, DELETE, TRUNCATE ON audit_auditentry FROM :"app_role";
GRANT SELECT, INSERT ON audit_auditentry TO :"app_role";

-- Append-only login history (USR-07): SELECT and INSERT only.
REVOKE UPDATE, DELETE, TRUNCATE ON accounts_loginevent FROM :"app_role";
GRANT SELECT, INSERT ON accounts_loginevent TO :"app_role";
