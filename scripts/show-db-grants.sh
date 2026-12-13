#!/usr/bin/env bash
# Prints the runtime role's privileges on OrgFlow tables (read-only). Local/test databases only.
# Usage: scripts/show-db-grants.sh [database] [role]
set -euo pipefail
DB="${1:-orgflow_dev}"
ROLE="${2:-orgflow_app}"
psql -X -v ON_ERROR_STOP=1 -d "$DB" -v role="$ROLE" <<'SQL'
SELECT c.relname AS table_name,
       has_table_privilege(:'role', c.oid, 'SELECT') AS select,
       has_table_privilege(:'role', c.oid, 'INSERT') AS insert,
       has_table_privilege(:'role', c.oid, 'UPDATE') AS update,
       has_table_privilege(:'role', c.oid, 'DELETE') AS delete,
       has_table_privilege(:'role', c.oid, 'TRUNCATE') AS truncate
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY c.relname;
SELECT has_schema_privilege(:'role', 'public', 'CREATE') AS can_create_in_public;
SQL
