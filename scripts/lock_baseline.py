#!/usr/bin/env python3
"""Print normalized resolved top-level versions (Python and JavaScript) for lockfile baselines."""

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def run(*args: str, cwd: Path) -> str:
    return subprocess.run(  # noqa: S603 - fixed argument lists from this repo, no untrusted input
        args, cwd=cwd, capture_output=True, text=True, check=True
    ).stdout


def python_lines() -> list[str]:
    out = run("uv", "export", "--frozen", "--no-hashes", "--no-emit-project", cwd=ROOT / "backend")
    return sorted(line.split(" ;")[0].strip() for line in out.splitlines() if "==" in line)


def js_lines() -> list[str]:
    data = json.loads(run("pnpm", "list", "--recursive", "--depth", "0", "--json", cwd=ROOT))
    lines = []
    for project in data:
        for group in ("dependencies", "devDependencies"):
            for name, info in project.get(group, {}).items():
                lines.append(f"{project['name']}: {name}@{info['version']}")
    return sorted(lines)


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    if which in ("python", "all"):
        print("\n".join(python_lines()))
    if which in ("js", "all"):
        print("\n".join(js_lines()))
