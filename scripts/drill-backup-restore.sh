#!/usr/bin/env bash
# Backup and restore drill (P1-K) on this machine with SYNTHETIC data and two dedicated throwaway
# databases (orgflow_drill_src, orgflow_drill_dst; recreated each run). Exercises deploy/bin/orgflow-backup,
# -restore, -verify-restore and -prune, including the refusals and tamper detection, and the uploaded
# files (a small synthetic file store is archived, restored into an empty directory and verified).
# Needs age (https://age-encryption.org). It does not touch any other database.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; BIN="$ROOT/deploy/bin"
SRC=orgflow_drill_src; DST=orgflow_drill_dst
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
export ORGFLOW_ENV=development
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
manage() { (cd "$ROOT/backend" && uv run python manage.py "$@"); }
step() { printf '\n== %s\n' "$1"; }
expect_fail() { local what="$1"; shift; if "$@" >"$WORK/out" 2>&1; then echo "UNEXPECTED SUCCESS: $what"; exit 1; else echo "refused as expected: $what -> $(tail -1 "$WORK/out" | cut -c1-110)"; fi; }

step "keys and source database (synthetic data)"
age-keygen -o "$WORK/key.txt" 2>"$WORK/pub"; RECIPIENT="$(sed -n 's/^Public key: //p' "$WORK/pub")"
for db in $SRC $DST; do dropdb --if-exists $db; createdb -O orgflow_migrator $db; done
ORGFLOW_DB_NAME=$SRC ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
# The whole demo company with every module on and every module's demo data (leave, attendance,
# payroll, finance, sales, messaging, documents, calendar, ...): the backup must carry all of it.
ORGFLOW_DB_NAME=$SRC ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_company --passwords-file "$WORK/passwords.txt" >/dev/null 2>&1
ORGFLOW_DB_NAME=$SRC ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "exec(open('$ROOT/scripts/enable_all_modules.py').read())" 2>&1 | grep -v '^{' | sed 's/^/  /'
echo "  rows in the source: $(psql -X -At -d $SRC -c "SELECT (SELECT count(*) FROM people_employee) || ' employees, ' || (SELECT count(*) FROM leave_leaveledgerentry) || ' leave entries, ' || (SELECT count(*) FROM payroll_employeesalary) || ' salaries, ' || (SELECT count(*) FROM finance_expenseclaim) || ' claims, ' || (SELECT count(*) FROM sales_invoice) || ' invoices, ' || (SELECT count(*) FROM messaging_message) || ' messages, ' || (SELECT count(*) FROM documents_document) || ' documents'")"
psql -X -d $SRC -q -c "GRANT SELECT ON ALL TABLES IN SCHEMA public TO orgflow_app" >/dev/null

step "a synthetic file store"
export ORGFLOW_FILES_DIR="$WORK/files-src"; mkdir -p "$ORGFLOW_FILES_DIR/2026/12"
for i in 1 2 3; do printf 'synthetic upload %s\n' "$i" >"$ORGFLOW_FILES_DIR/2026/12/file$i"; done
echo "  3 files in $ORGFLOW_FILES_DIR"

step "backup as the runtime role, encrypted"
export ORGFLOW_DB_NAME=$SRC ORGFLOW_DB_USER=orgflow_app ORGFLOW_DB_HOST=localhost ORGFLOW_BACKUP_DIR="$WORK/backups"
expect_fail "unencrypted backup without the rehearsal override" "$BIN/orgflow-backup"
mkdir -p "$WORK/offsite"
printf '#!/bin/sh\ncp "$@" "%s/"\n' "$WORK/offsite" >"$WORK/copy.sh"; chmod +x "$WORK/copy.sh"
# The worker writes while a backup runs: a writer inserts job rows the whole time, and the manifest
# must still match the dump exactly (the counts are taken in the dump's snapshot).
( while :; do psql -X -q -d $SRC -U orgflow_migrator -h localhost -c "INSERT INTO jobs_job (id, created_at, updated_at, task, module, args, run_at, lock, status, attempts, max_attempts, last_error, request_id) VALUES (gen_random_uuid(), now(), now(), 'drill.write', 'files', '{}', now(), '', 'queued', 0, 1, '', '')" >/dev/null 2>&1 || true; done ) &
WRITER=$!
ORGFLOW_BACKUP_AGE_RECIPIENT="$RECIPIENT" ORGFLOW_BACKUP_COPY_COMMAND="$WORK/copy.sh" "$BIN/orgflow-backup"
kill $WRITER 2>/dev/null || true; wait $WRITER 2>/dev/null || true
echo "  rows written by the concurrent writer: $(psql -X -At -d $SRC -U orgflow_migrator -h localhost -c "SELECT count(*) FROM jobs_job WHERE task = 'drill.write'")"
FILE="$(ls "$WORK"/backups/orgflow-*.dump.age)"; ls -l "$WORK/backups" | sed 's/^/  /' | awk '{print $1, $5, $9}'
file "$FILE" | sed 's/^/  /'
head -c 200 "$FILE" | grep -q "orgflow" && { echo "PLAINTEXT LEAK in the encrypted file"; exit 1; } || echo "the encrypted file contains no readable data"
FILES_ARCHIVE="$(ls "$WORK"/backups/orgflow-*.files.tar.age)"
grep -q "synthetic upload" "$FILES_ARCHIVE" && { echo "PLAINTEXT LEAK in the files archive"; exit 1; } || echo "the files archive contains no readable data"
grep -E "^(filesarchive|files) " "$WORK"/backups/orgflow-*.manifest | sed 's/^/  manifest: /'
grep -q "files.tar.age" "$WORK"/backups/orgflow-*.sha256 && echo "  the checksum file covers the files archive"
cat "$WORK"/backups/orgflow-*.manifest | head -8 | sed 's/^/  manifest: /'

step "restore into an empty database and verify"
export ORGFLOW_DB_USER=orgflow_migrator
expect_fail "target not confirmed" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target wrong --identity "$WORK/key.txt"
expect_fail "encrypted file without a key" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST
expect_fail "a files archive restored into a directory that already has files" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST --identity "$WORK/key.txt" --files-dir "$ORGFLOW_FILES_DIR"
"$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST --identity "$WORK/key.txt" --files-dir "$WORK/files-dst"
"$BIN/orgflow-verify-restore" --file "$FILE" --target-db $DST --files-dir "$WORK/files-dst"
expect_fail "verification without the restored file store" "$BIN/orgflow-verify-restore" --file "$FILE" --target-db $DST
echo "extra" >"$WORK/files-dst/2026/12/stray"
expect_fail "a restored file store that differs from the manifest" "$BIN/orgflow-verify-restore" --file "$FILE" --target-db $DST --files-dir "$WORK/files-dst"
rm "$WORK/files-dst/2026/12/stray"
step "the off-site copy is a complete backup (dump, files archive, manifest and checksum)"
OFFSITE="$(ls "$WORK"/offsite/orgflow-*.dump.age)"
ls "$WORK"/offsite | sed 's/^/  /'
[ -f "$(ls "$WORK"/offsite/orgflow-*.files.tar.age)" ] || { echo "files archive missing off-site"; exit 1; }
"$BIN/orgflow-verify-restore" --file "$OFFSITE" --target-db $DST --files-dir "$WORK/files-dst"
expect_fail "restore into a database that already has tables" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST --identity "$WORK/key.txt"

step "the restored database enforces the same privileges (audit is append-only for the runtime role)"
ORGFLOW_DB_NAME=$DST ORGFLOW_DB_USER=orgflow_app ORGFLOW_ENV=development manage orgflow_verify_install --allow-non-production 2>&1 | grep -E "audit log|runtime role|migrations|FAIL" | sed 's/^/  /' || true
echo "  (the first-run lines of that report show the restored accounts and organization)"

step "tamper detection"
cp -R "$WORK/backups" "$WORK/tampered"; printf 'x' >>"$WORK"/tampered/orgflow-*.dump.age
expect_fail "restoring a modified backup" "$BIN/orgflow-restore" --file "$(ls "$WORK"/tampered/orgflow-*.dump.age)" --target-db $DST --confirm-target $DST --identity "$WORK/key.txt" --replace --confirm-replace "REPLACE $DST"
expect_fail "--replace without the typed confirmation" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST --identity "$WORK/key.txt" --replace
expect_fail "modified backup file" "$BIN/orgflow-verify-restore" --file "$(ls "$WORK"/tampered/orgflow-*.dump.age)" --target-db $DST
psql -X -d $DST -q -c "DELETE FROM django_migrations WHERE id = (SELECT max(id) FROM django_migrations)"
expect_fail "restored data differs from the manifest" "$BIN/orgflow-verify-restore" --file "$FILE" --target-db $DST

step "retention"
python3 - "$WORK/backups" <<'PY'
import sys, pathlib, datetime
d = pathlib.Path(sys.argv[1])
base = datetime.datetime(2026, 12, 1, 2, 30)
for i in range(40):
    stamp = (base - datetime.timedelta(days=i)).strftime("%Y%m%dT%H%M%SZ")
    for ext in ("dump.age", "files.tar.age", "manifest", "sha256"):
        (d / f"orgflow-{stamp}.{ext}").write_text("x")
PY
"$BIN/orgflow-prune" "$WORK/backups" --daily 14 --weekly 8 --monthly 6 | tail -1
echo "drill passed"
dropdb $SRC; dropdb $DST
