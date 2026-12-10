#!/usr/bin/env bash
# Creates LOCAL development roles and database for OrgFlow. Idempotent. Local sockets only.
# No passwords are created or stored: local development relies on the local PostgreSQL's
# own authentication settings. Never run against a shared or production server.
set -euo pipefail
PSQL=(psql -X -v ON_ERROR_STOP=1 -d postgres)
exists_role() { "${PSQL[@]}" -Atc "select 1 from pg_roles where rolname='$1'" | grep -q 1; }
exists_db() { "${PSQL[@]}" -Atc "select 1 from pg_database where datname='$1'" | grep -q 1; }
exists_role orgflow_migrator || "${PSQL[@]}" -c "create role orgflow_migrator login createdb"
exists_role orgflow_app || "${PSQL[@]}" -c "create role orgflow_app login"
exists_db orgflow_dev || "${PSQL[@]}" -c "create database orgflow_dev owner orgflow_migrator"
echo "dev roles and database ready"
