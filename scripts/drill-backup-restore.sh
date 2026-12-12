#!/usr/bin/env bash
# Backup and restore drill (P1-K) on this machine with SYNTHETIC data and two dedicated throwaway
# databases (orgflow_drill_src, orgflow_drill_dst; recreated each run). Exercises deploy/bin/orgflow-backup,
# -restore, -verify-restore and -prune, including the refusals and tamper detection.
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
ORGFLOW_DB_NAME=$SRC ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_data --employees 120 >/dev/null
psql -X -d $SRC -q -c "GRANT SELECT ON ALL TABLES IN SCHEMA public TO orgflow_app" >/dev/null

step "backup as the runtime role, encrypted"
export ORGFLOW_DB_NAME=$SRC ORGFLOW_DB_USER=orgflow_app ORGFLOW_DB_HOST=localhost ORGFLOW_BACKUP_DIR="$WORK/backups"
expect_fail "unencrypted backup without the rehearsal override" "$BIN/orgflow-backup"
ORGFLOW_BACKUP_AGE_RECIPIENT="$RECIPIENT" "$BIN/orgflow-backup"
FILE="$(ls "$WORK"/backups/orgflow-*.dump.age)"; ls -l "$WORK/backups" | sed 's/^/  /' | awk '{print $1, $5, $9}'
file "$FILE" | sed 's/^/  /'
head -c 200 "$FILE" | grep -q "orgflow" && { echo "PLAINTEXT LEAK in the encrypted file"; exit 1; } || echo "the encrypted file contains no readable data"
cat "$WORK"/backups/orgflow-*.manifest | head -8 | sed 's/^/  manifest: /'

step "restore into an empty database and verify"
export ORGFLOW_DB_USER=orgflow_migrator
expect_fail "target not confirmed" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target wrong --identity "$WORK/key.txt"
expect_fail "encrypted file without a key" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST
"$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST --identity "$WORK/key.txt"
"$BIN/orgflow-verify-restore" --file "$FILE" --target-db $DST
expect_fail "restore into a database that already has tables" "$BIN/orgflow-restore" --file "$FILE" --target-db $DST --confirm-target $DST --identity "$WORK/key.txt"

step "the restored database enforces the same privileges (audit is append-only for the runtime role)"
ORGFLOW_DB_NAME=$DST ORGFLOW_DB_USER=orgflow_app ORGFLOW_ENV=development manage orgflow_verify_install --allow-non-production 2>&1 | grep -E "audit log|runtime role|migrations|FAIL" | sed 's/^/  /' || true
echo "  (the seeded data has no user accounts, so the first-run check is expected to fail here)"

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
    for ext in ("dump.age", "manifest", "sha256"):
        (d / f"orgflow-{stamp}.{ext}").write_text("x")
PY
"$BIN/orgflow-prune" "$WORK/backups" --daily 14 --weekly 8 --monthly 6 | tail -1
echo "drill passed"
dropdb $SRC; dropdb $DST
