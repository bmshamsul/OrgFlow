"""Regression tests for scripts/check_contract.sh failure and success paths.

The script is run from a temporary copy of the repository layout with stub `uv`, `pnpm` and
`make` programs on PATH, so no real tool runs and the committed files are never touched.
A `make` stub that records its own execution proves the drift message does not execute
`make schema` (the backticks in the message were once command substitution).
"""

import os
import shutil
import stat
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]

UV_STUB = "#!/usr/bin/env bash\nexit 0\n"  # schema file already holds the committed content
PNPM_STUB = """#!/usr/bin/env bash
if [ -n "${CONTRACT_STUB_DRIFT:-}" ] && [[ " $* " == *" generate "* ]]; then
  echo "// drift" >> "$CONTRACT_STUB_ROOT/packages/api-client/src/generated/sdk.gen.ts"
fi
exit 0
"""
MAKE_STUB = '#!/usr/bin/env bash\ntouch "$CONTRACT_STUB_ROOT/MAKE_WAS_EXECUTED"\nexit 0\n'


def _stub(path: Path, body: str) -> None:
    path.write_text(body)
    path.chmod(path.stat().st_mode | stat.S_IXUSR)


def _run_script(tmp_path: Path, *, drift: bool) -> tuple[subprocess.CompletedProcess[str], Path]:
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
    env = {
        **os.environ,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "CONTRACT_STUB_ROOT": str(root),
    }
    if drift:
        env["CONTRACT_STUB_DRIFT"] = "1"
    result = subprocess.run(
        ["bash", str(root / "scripts" / "check_contract.sh")],
        capture_output=True,
        text=True,
        check=False,
        env=env,
    )
    return result, root


def test_client_drift_fails_with_literal_message_and_runs_no_command(tmp_path: Path) -> None:
    result, root = _run_script(tmp_path, drift=True)
    assert result.returncode == 1, result.stdout + result.stderr
    assert "Generated client drift: run `make schema` and commit" in result.stdout
    assert not (root / "MAKE_WAS_EXECUTED").exists(), "the failure message executed `make schema`"


def test_no_drift_passes(tmp_path: Path) -> None:
    result, root = _run_script(tmp_path, drift=False)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "contract check passed" in result.stdout
    assert not (root / "MAKE_WAS_EXECUTED").exists()
