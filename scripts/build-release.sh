#!/usr/bin/env bash
# Release tarball (P1-K): orgflow-<version>.tar.gz plus its .sha256, in dist/release/.
#   scripts/build-release.sh [--source DIR] [--version X.Y.Z] [--out DIR] [--skip-web-build]
# --skip-web-build packages an existing SOURCE/web/dist (used by the rehearsal copies).
# Contents (top directory orgflow-<version>/): backend/ (application code, no tests), web/ (the built
# client), deploy/ (units, nginx, scripts), requirements.lock (hash-pinned runtime dependencies),
# VERSION and RELEASE-MANIFEST (sha256 of every file). No secrets, no node_modules, no virtualenv.
# Needs uv and pnpm; the server needs neither (deploy/upgrade.sh builds a venv with pip).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; SRC="$ROOT"; OUT=""; VERSION=""; BUILD_WEB=1
while [ $# -gt 0 ]; do
  case "$1" in --source) SRC="$(cd "$2" && pwd)"; shift 2;; --version) VERSION="$2"; shift 2;; --out) OUT="$2"; shift 2;; --skip-web-build) BUILD_WEB=0; shift;; *) echo "unknown option $1" >&2; exit 2;; esac
done
[ -n "$VERSION" ] || VERSION="$(sed -n 's/^__version__ = "\(.*\)"/\1/p' "$SRC/backend/orgflow/version.py")"
[ -n "$VERSION" ] || { echo "cannot read the version" >&2; exit 2; }
OUT="${OUT:-$ROOT/dist/release}"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
NAME="orgflow-$VERSION"; STAGE="$(mktemp -d)/$NAME"; trap 'rm -rf "$(dirname "$STAGE")"' EXIT
mkdir -p "$STAGE/backend" "$STAGE/web"

echo "== web client"; [ "$BUILD_WEB" = 0 ] || (cd "$SRC" && pnpm --filter @orgflow/web build >/dev/null)
cp -R "$SRC/web/dist/." "$STAGE/web/"
echo "== locked runtime dependencies"
(cd "$SRC/backend" && uv export --frozen --no-dev --no-emit-project --hashes --format requirements-txt -o "$STAGE/requirements.lock" >/dev/null)
echo "== application code"
(cd "$SRC/backend" && tar -cf - --exclude='__pycache__' --exclude='*.pyc' --exclude='tests' --exclude='.venv' \
  --exclude='boundary_fixture' --exclude='boundary_contracts.py' orgflow manage.py) | (cd "$STAGE/backend" && tar -xf -)
cp -R "$SRC/deploy" "$STAGE/deploy"; find "$STAGE/deploy" -name '__pycache__' -prune -exec rm -rf {} +
echo "$VERSION" >"$STAGE/VERSION"
( cd "$STAGE" && find . -type f ! -name RELEASE-MANIFEST -print0 | sort -z | xargs -0 shasum -a 256 ) >"$STAGE/RELEASE-MANIFEST"
# A release must not contain secrets or development leftovers.
if ( cd "$STAGE" && grep -rIl -e 'BEGIN [A-Z ]*PRIVATE KEY' . ) | grep -q .; then echo "private key found in the release" >&2; exit 1; fi
if find "$STAGE" \( -name '.env*' -o -name '*.pem' -o -name 'node_modules' -o -name '.venv' \) | grep -q .; then
  echo "development or secret files found in the release" >&2; exit 1; fi
# Entries are owned by root with no group/other write, whoever builds the release, so extracting as
# root on the server never hands code to a local account (review finding O-03).
TAR_OWNER=(); tar --version 2>/dev/null | grep -q GNU && TAR_OWNER=(--owner=0 --group=0 --numeric-owner) || TAR_OWNER=(--uid 0 --gid 0 --uname root --gname wheel)
chmod -R go-w "$STAGE"
( cd "$(dirname "$STAGE")" && COPYFILE_DISABLE=1 tar "${TAR_OWNER[@]}" -czf "$OUT/$NAME.tar.gz" "$NAME" )
( cd "$OUT" && shasum -a 256 "$NAME.tar.gz" >"$NAME.tar.gz.sha256" )
echo "built $OUT/$NAME.tar.gz ($(wc -c <"$OUT/$NAME.tar.gz" | tr -d ' ') bytes, $(wc -l <"$STAGE/RELEASE-MANIFEST" | tr -d ' ') files)"
