"""Regression tests for scripts/check_contract.sh.

The script runs from a temporary copy of the repository layout with stub `uv`, `pnpm` and `make`
programs on PATH, so no real tool runs and the committed files are never touched. Stub behavior is
selected with environment variables:

* ``STUB_UV``: ``ok`` (default), ``fail`` (exit 1), ``empty`` (exit 0, writes no file) or ``drift``
  (writes a schema that differs from the committed one).
* ``STUB_GEN``: ``ok`` (default), ``fail``, ``empty`` (exit 0, writes nothing) or ``drift``.
* ``STUB_TYPECHECK``: ``ok`` (default) or ``fail``.

A `make` stub that records its own execution proves the drift message never runs `make schema` (the
backticks in the message were once command substitution). Every case also proves that no committed
file changed and that the script's temporary directory was removed.
"""

import hashlib
import os
import shutil
import stat
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]

UV_STUB = """#!/usr/bin/env bash
mode="${STUB_UV:-ok}"
out=""
while [ $# -gt 0 ]; do
  if [ "$1" = "--file" ]; then out="$2"; fi
  shift
done
case "$mode" in
  fail) echo "uv: spectacular failed" >&2; exit 1 ;;
  empty) exit 0 ;;
  drift)
    python3 - "$CONTRACT_STUB_ROOT/packages/api-client/openapi.json" "$out" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
data["info"]["title"] = "drifted"
json.dump(data, open(sys.argv[2], "w"))
PY
    ;;
  *) cp "$CONTRACT_STUB_ROOT/packages/api-client/openapi.json" "$out" ;;
esac
"""

PNPM_STUB = """#!/usr/bin/env bash
if [[ " $* " == *" openapi-ts "* ]]; then
  out=""
  while [ $# -gt 0 ]; do
    if [ "$1" = "-o" ]; then out="$2"; fi
    shift
  done
  case "${STUB_GEN:-ok}" in
    fail) echo "openapi-ts: crashed" >&2; exit 1 ;;
    empty) exit 0 ;;
    drift)
      cp -R "$CONTRACT_STUB_ROOT/packages/api-client/src/generated" "$out"
      echo "// drift" >> "$out/sdk.gen.ts"
      ;;
    *) cp -R "$CONTRACT_STUB_ROOT/packages/api-client/src/generated" "$out" ;;
  esac
  exit 0
fi
if [[ " $* " == *" typecheck "* ]]; then
  [ "${STUB_TYPECHECK:-ok}" = "fail" ] && { echo "tsc: type error" >&2; exit 1; }
  exit 0
fi
exit 0
"""
MAKE_STUB = '#!/usr/bin/env bash\ntouch "$CONTRACT_STUB_ROOT/MAKE_WAS_EXECUTED"\nexit 0\n'


def _stub(path: Path, body: str) -> None:
    path.write_text(body)
    path.chmod(path.stat().st_mode | stat.S_IXUSR)


def _snapshot(root: Path) -> dict[str, str]:
    return {
        str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted(root.rglob("*"))
        if p.is_file() and p.name != "MAKE_WAS_EXECUTED"
    }


def _run_script(
    tmp_path: Path, **modes: str
) -> tuple[subprocess.CompletedProcess[str], Path, Path, dict[str, str]]:
    """Run the script; return (result, root, scratch tmp dir, snapshot taken before the run)."""
    root = tmp_path / "repo"
    (root / "scripts").mkdir(parents=True)
    (root / "backend").mkdir()
    shutil.copy(REPO / "scripts" / "check_contract.sh", root / "scripts" / "check_contract.sh")
    shutil.copytree(
        REPO / "packages" / "api-client",
        root / "packages" / "api-client",
        ignore=shutil.ignore_patterns("node_modules"),
    )
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    _stub(bin_dir / "uv", UV_STUB)
    _stub(bin_dir / "pnpm", PNPM_STUB)
    _stub(bin_dir / "make", MAKE_STUB)
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    env = {
        **os.environ,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "CONTRACT_STUB_ROOT": str(root),
        "TMPDIR": str(scratch),
        **modes,
    }
    before = _snapshot(root)
    result = subprocess.run(
        ["bash", str(root / "scripts" / "check_contract.sh")],
        capture_output=True,
        text=True,
        check=False,
        env=env,
    )
    return result, root, scratch, before


def _assert_untouched_and_clean(root: Path, scratch: Path, before: dict[str, str]) -> None:
    assert _snapshot(root) == before, "a committed file was modified"
    assert not (root / "MAKE_WAS_EXECUTED").exists(), "`make` was executed"
    assert list(scratch.iterdir()) == [], "the temporary directory was not removed"


def test_no_drift_passes(tmp_path: Path) -> None:
    result, root, scratch, before = _run_script(tmp_path)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "contract check passed" in result.stdout
    _assert_untouched_and_clean(root, scratch, before)


def test_client_drift_fails_with_literal_message_and_runs_no_command(tmp_path: Path) -> None:
    result, root, scratch, before = _run_script(tmp_path, STUB_GEN="drift")
    assert result.returncode == 1, result.stdout + result.stderr
    assert "Generated client drift: run `make schema` and commit" in result.stderr
    assert "contract check passed" not in result.stdout
    _assert_untouched_and_clean(root, scratch, before)


def test_schema_drift_fails_and_leaves_committed_files(tmp_path: Path) -> None:
    result, root, scratch, before = _run_script(tmp_path, STUB_UV="drift")
    assert result.returncode == 1, result.stdout + result.stderr
    assert "OpenAPI schema drift: run `make schema` and commit" in result.stderr
    assert "contract check passed" not in result.stdout
    _assert_untouched_and_clean(root, scratch, before)


@pytest.mark.parametrize(
    ("modes", "message"),
    [
        ({"STUB_GEN": "fail"}, "client generation failed"),
        ({"STUB_GEN": "empty"}, "client generation produced no output"),
        ({"STUB_UV": "fail"}, "OpenAPI schema export failed"),
        ({"STUB_UV": "empty"}, "OpenAPI schema export produced no file"),
        ({"STUB_TYPECHECK": "fail"}, "client type check failed"),
    ],
    ids=["generator-fails", "generator-silent", "export-fails", "export-silent", "typecheck-fails"],
)
def test_tool_failures_fail_the_check_and_leave_committed_files(
    tmp_path: Path, modes: dict[str, str], message: str
) -> None:
    result, root, scratch, before = _run_script(tmp_path, **modes)
    assert result.returncode == 1, result.stdout + result.stderr
    assert message in result.stderr
    assert "contract check passed" not in result.stdout
    _assert_untouched_and_clean(root, scratch, before)
