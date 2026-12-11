#!/usr/bin/env python3
"""JavaScript dependency audit policy (PO decision D-4; security-architecture.md section 11b).

Production and development dependencies are audited and reported separately. A high or critical
advisory in either scope fails the check unless a waiver matches the exact advisory ID, package and
dependency path. A waiver needs a rationale, an owner and a review-by date, and fails once that date
has passed. Moderate and lower findings are reported and never fail. Development-only advisories are
labelled as development findings, never as production vulnerabilities.

Usage: audit_policy.py [--waivers FILE] [--today YYYY-MM-DD]
                       [--prod-json FILE --dev-json FILE]   (offline input, used by tests)
Exit code: 0 policy satisfied, 1 policy violated or the audit data could not be read.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from datetime import date
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_WAIVERS = ROOT / "scripts" / "audit-waivers.json"
BLOCKING = ("critical", "high")
SEVERITIES = ("critical", "high", "moderate", "low", "info")
SCOPES = {"prod": "production dependencies", "dev": "development dependencies"}
STRICT_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", re.ASCII)
UNKNOWN_PATH = "<path not reported by pnpm>"
REQUIRED_WAIVER_FIELDS = ("id", "package", "path", "rationale", "owner", "review_by")


class PolicyError(Exception):
    """The audit data or the waiver file could not be used."""


def run_audit(scope: str) -> dict[str, Any]:
    result = subprocess.run(  # noqa: S603 - fixed argument list, no untrusted input
        ["pnpm", "audit", f"--{scope}", "--json"],  # noqa: S607
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    return parse_audit(result.stdout, SCOPES[scope])


def parse_audit(text: str, label: str) -> dict[str, Any]:
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise PolicyError(f"audit of {label} did not return JSON: {exc}") from exc
    if not isinstance(data, dict) or "advisories" not in data or "metadata" not in data:
        raise PolicyError(f"audit of {label} returned an unexpected document")
    advisories, metadata = data["advisories"], data["metadata"]
    if not isinstance(advisories, dict) or not isinstance(metadata, dict):
        raise PolicyError(f"audit of {label}: 'advisories' and 'metadata' must be objects")
    if not isinstance(metadata.get("vulnerabilities", {}), dict):
        raise PolicyError(f"audit of {label}: 'metadata.vulnerabilities' must be an object")
    for key, advisory in advisories.items():
        if not isinstance(advisory, dict) or not all(
            isinstance(advisory.get(field), str)
            for field in ("github_advisory_id", "module_name", "severity")
        ):
            raise PolicyError(f"audit of {label}: advisory {key} is malformed")
        entries = advisory.get("findings", [])
        if not isinstance(entries, list) or not all(
            isinstance(entry, dict) and isinstance(entry.get("paths") or [], list)
            for entry in entries
        ):
            raise PolicyError(f"audit of {label}: advisory {key} has malformed findings")
    return data


def findings(audit: dict[str, Any]) -> list[dict[str, Any]]:
    """One entry per (advisory, package, dependency path)."""
    out = []
    for advisory in audit["advisories"].values():
        for finding in advisory.get("findings", []):
            # pnpm can report a finding without paths; it must still count (never silently drop it).
            for path in finding.get("paths") or [UNKNOWN_PATH]:
                out.append(
                    {
                        "id": advisory["github_advisory_id"],
                        "package": advisory["module_name"],
                        "severity": advisory["severity"],
                        "title": advisory.get("title", ""),
                        "version": finding.get("version", ""),
                        "path": path,
                    }
                )
    return out


def load_waivers(path: Path) -> list[dict[str, str]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise PolicyError(f"cannot read the waiver file {path}: {exc}") from exc
    if not isinstance(data, dict):
        raise PolicyError(f"the waiver file {path} must contain a JSON object")
    waivers = data.get("waivers")
    if not isinstance(waivers, list):
        raise PolicyError("the waiver file needs a 'waivers' list")
    for position, waiver in enumerate(waivers):
        if not isinstance(waiver, dict):
            raise PolicyError(f"waiver entry {position} must be a JSON object")
    return waivers


def parse_strict_date(value: object) -> date | None:
    """Return the date for an exact ``YYYY-MM-DD`` string that is a real calendar date, else None.

    ``date.fromisoformat`` alone also accepts other ISO forms, such as ``20261218`` or
    ``2026-W51-5``; the policy requires the exact form so that the waiver file stays unambiguous.
    """
    if not isinstance(value, str) or not STRICT_DATE.fullmatch(value):
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def check_waiver_shape(waiver: dict[str, str], today: date) -> list[str]:
    problems = []
    name = waiver.get("id") if isinstance(waiver.get("id"), str) else "<no valid id>"
    for field in REQUIRED_WAIVER_FIELDS:
        value = waiver.get(field)
        if value is None or (isinstance(value, str) and not value.strip()):
            problems.append(f"waiver {name}: missing field '{field}'")
        elif not isinstance(value, str):
            problems.append(f"waiver {name}: field '{field}' must be a string")
    review_by = parse_strict_date(waiver.get("review_by"))
    if review_by is None:
        problems.append(f"waiver {name}: 'review_by' must be a valid YYYY-MM-DD date")
    else:
        if review_by < today:
            problems.append(f"waiver {name} for {waiver.get('package')}: EXPIRED on {review_by}")
    return problems


def evaluate(
    scope_audits: dict[str, dict[str, Any]], waivers: list[dict[str, str]], today: date
) -> tuple[list[str], list[str]]:
    """Return (report lines, violations)."""
    report: list[str] = []
    violations: list[str] = []
    for waiver in waivers:
        violations.extend(check_waiver_shape(waiver, today))
    used: set[int] = set()
    for scope, audit in scope_audits.items():
        label = SCOPES[scope]
        counts = audit["metadata"].get("vulnerabilities", {})
        summary = ", ".join(f"{counts.get(s, 0)} {s}" for s in SEVERITIES)
        report.append(f"[{label}] {summary}")
        items = findings(audit)
        for severity in BLOCKING:
            reported = int(counts.get(severity, 0))
            parsed = len({i["id"] for i in items if i["severity"] == severity})
            if reported and not parsed:
                violations.append(
                    f"[{label}] the audit reports {reported} {severity} finding(s) that the "
                    "advisory list does not contain (inconsistent audit data)"
                )
        for item in items:
            if item["severity"] in BLOCKING:
                index = next(
                    (
                        i
                        for i, w in enumerate(waivers)
                        if w.get("id") == item["id"]
                        and w.get("package") == item["package"]
                        and w.get("path") == item["path"]
                    ),
                    None,
                )
                if index is None:
                    violations.append(
                        f"[{label}] {item['severity']} {item['id']} {item['package']}@"
                        f"{item['version']} has no waiver for path: {item['path']}"
                    )
                else:
                    used.add(index)
                    report.append(
                        f"[{label}] {item['severity']} {item['id']} {item['package']} "
                        f"waived (owner {waivers[index].get('owner')}, "
                        f"review by {waivers[index].get('review_by')})"
                    )
        moderates = sorted(
            {f"{i['id']} {i['package']}" for i in items if i["severity"] not in BLOCKING}
        )
        for line in moderates:
            report.append(f"[{label}] moderate or lower, reported (tracked in section 11a): {line}")
    for index, waiver in enumerate(waivers):
        if index not in used:
            report.append(
                f"note: waiver {waiver.get('id')} {waiver.get('package')} matches no current "
                "finding and can be removed"
            )
    return report, violations


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--waivers", type=Path, default=DEFAULT_WAIVERS)
    parser.add_argument("--today", type=date.fromisoformat, default=date.today())
    parser.add_argument("--prod-json", type=Path)
    parser.add_argument("--dev-json", type=Path)
    args = parser.parse_args(argv)
    try:
        waivers = load_waivers(args.waivers)
        if args.prod_json and args.dev_json:
            scope_audits = {
                "prod": parse_audit(args.prod_json.read_text(encoding="utf-8"), SCOPES["prod"]),
                "dev": parse_audit(args.dev_json.read_text(encoding="utf-8"), SCOPES["dev"]),
            }
        else:
            scope_audits = {"prod": run_audit("prod"), "dev": run_audit("dev")}
    except (PolicyError, OSError) as exc:
        print(f"audit policy FAILED: {exc}", file=sys.stderr)
        return 1
    report, violations = evaluate(scope_audits, waivers, args.today)
    for line in report:
        print(line)
    for line in violations:
        print(f"VIOLATION: {line}", file=sys.stderr)
    if violations:
        print(f"audit policy FAILED: {len(violations)} violation(s)", file=sys.stderr)
        return 1
    print("audit policy passed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
