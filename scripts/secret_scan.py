#!/usr/bin/env python3
"""Minimal repo-local secret scanner used by pre-commit and `make check-security`.

Not a replacement for a full scanner (gitleaks needs separate PO approval to install).
Exit code 1 if a likely secret is found in the given files. Usage: secret_scan.py FILE...
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

PATTERNS: dict[str, re.Pattern[str]] = {
    "private key block": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "AWS access key id": re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    "GitHub token": re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b"),
    "Slack token": re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}\b"),
    "JWT": re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
    "assigned credential": re.compile(
        r"""(?i)[a-z0-9_]*(password|passwd|secret|api[_-]?key|token)[a-z0-9_]*\s*[:=]\s*['"][^'"\s]{12,}['"]"""
    ),
}
ALLOW_MARKER = "secret-scan: allow"
SKIP_SUFFIXES = {".png", ".jpg", ".jpeg", ".gif", ".ico", ".lock", ".woff", ".woff2"}


def scan(path: Path) -> list[str]:
    if path.suffix in SKIP_SUFFIXES or not path.is_file():
        return []
    try:
        text = path.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return []
    findings = []
    for number, line in enumerate(text.splitlines(), start=1):
        if ALLOW_MARKER in line:
            continue
        for name, pattern in PATTERNS.items():
            if pattern.search(line):
                findings.append(f"{path}:{number}: possible {name}")
    return findings


def main(argv: list[str]) -> int:
    findings: list[str] = []
    for arg in argv:
        findings.extend(scan(Path(arg)))
    for finding in findings:
        print(finding)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
