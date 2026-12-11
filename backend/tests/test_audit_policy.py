"""Tests for scripts/audit_policy.py (dependency audit policy, PO decision D-4).

The script runs on offline audit documents (--prod-json and --dev-json), so no network is used.
"""

import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "audit_policy.py"
PATH_A = "pkg-a > tool > cross-spawn@7.0.6"
PATH_B = "pkg-b > other > cross-spawn@7.0.6"


def advisory(
    ghsa: str, package: str, severity: str, paths: list[str], version: str = "7.0.6"
) -> dict[str, Any]:
    return {
        "github_advisory_id": ghsa,
        "module_name": package,
        "severity": severity,
        "title": f"{package} problem",
        "findings": [{"version": version, "paths": paths}],
    }


def audit(*advisories: dict[str, Any]) -> dict[str, Any]:
    counts = dict.fromkeys(("info", "low", "moderate", "high", "critical"), 0)
    for a in advisories:
        counts[a["severity"]] += 1
    return {
        "advisories": {str(i): a for i, a in enumerate(advisories)},
        "metadata": {"vulnerabilities": counts},
    }


def waiver(**overrides: str) -> dict[str, str]:
    base = {
        "id": "GHSA-crit-0001",
        "package": "cross-spawn",
        "path": PATH_A,
        "rationale": "Windows only, unreachable with the current configuration",
        "owner": "Product Owner",
        "review_by": "2026-12-18",
    }
    base.update(overrides)
    return base


def run(
    tmp_path: Path,
    prod: dict[str, Any],
    dev: dict[str, Any],
    waivers: list[dict[str, Any]] | None = None,
    today: str = "2026-12-11",
    prod_text: str | None = None,
) -> subprocess.CompletedProcess[str]:
    (tmp_path / "prod.json").write_text(prod_text if prod_text is not None else json.dumps(prod))
    (tmp_path / "dev.json").write_text(json.dumps(dev))
    (tmp_path / "waivers.json").write_text(json.dumps({"waivers": waivers or []}))
    return subprocess.run(  # noqa: S603
        [
            sys.executable,
            str(SCRIPT),
            "--prod-json",
            str(tmp_path / "prod.json"),
            "--dev-json",
            str(tmp_path / "dev.json"),
            "--waivers",
            str(tmp_path / "waivers.json"),
            "--today",
            today,
        ],
        capture_output=True,
        text=True,
        check=False,
    )


CRIT = advisory("GHSA-crit-0001", "cross-spawn", "critical", [PATH_A])


def test_clean_scopes_pass_and_are_reported_separately(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit())
    assert result.returncode == 0, result.stderr
    assert "[production dependencies] 0 critical" in result.stdout
    assert "[development dependencies] 0 critical" in result.stdout


def test_dev_only_critical_fails_and_is_not_called_production(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(CRIT))
    assert result.returncode == 1
    assert "[development dependencies] critical GHSA-crit-0001" in result.stderr
    assert "[production dependencies] critical" not in result.stderr
    assert "[production dependencies] 0 critical" in result.stdout


def test_prod_high_fails(tmp_path: Path) -> None:
    high = advisory("GHSA-high-0002", "left-pad", "high", ["app > left-pad@1.0.0"], "1.0.0")
    result = run(tmp_path, audit(high), audit())
    assert result.returncode == 1
    assert "[production dependencies] high GHSA-high-0002" in result.stderr


def test_matching_waiver_passes_and_is_reported(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(CRIT), [waiver()])
    assert result.returncode == 0, result.stderr
    assert "waived (owner Product Owner, review by 2026-12-18)" in result.stdout


def test_expired_waiver_fails(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(CRIT), [waiver()], today="2026-12-19")
    assert result.returncode == 1
    assert "EXPIRED on 2026-12-18" in result.stderr


def test_waiver_does_not_hide_the_same_advisory_on_a_new_path(tmp_path: Path) -> None:
    both = advisory("GHSA-crit-0001", "cross-spawn", "critical", [PATH_A, PATH_B])
    result = run(tmp_path, audit(), audit(both), [waiver()])
    assert result.returncode == 1
    assert PATH_B in result.stderr


def test_waiver_does_not_hide_a_new_advisory_for_the_same_package(tmp_path: Path) -> None:
    new = advisory("GHSA-crit-0003", "cross-spawn", "high", [PATH_A])
    result = run(tmp_path, audit(), audit(CRIT, new), [waiver()])
    assert result.returncode == 1
    assert "GHSA-crit-0003" in result.stderr
    assert "GHSA-crit-0001" not in result.stderr


def test_waiver_missing_a_required_field_fails(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(CRIT), [waiver(owner="")])
    assert result.returncode == 1
    assert "missing field 'owner'" in result.stderr


def test_waiver_with_invalid_date_fails(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(CRIT), [waiver(review_by="soon")])
    assert result.returncode == 1
    assert "YYYY-MM-DD" in result.stderr


@pytest.mark.parametrize(
    "review_by",
    ["20261218", "2026-W51-5", "2026-12-18T00:00", "2026-12-18 ", " 2026-12-18", "２０２６-12-18"],
    ids=[
        "basic-iso",
        "iso-week",
        "datetime",
        "trailing-space",
        "leading-space",
        "non-ascii-digits",
    ],
)
def test_waiver_with_alternative_date_form_fails(tmp_path: Path, review_by: str) -> None:
    result = run(tmp_path, audit(), audit(CRIT), [waiver(review_by=review_by)])
    assert result.returncode == 1
    assert "must be a valid YYYY-MM-DD date" in result.stderr


@pytest.mark.parametrize("review_by", ["2026-02-30", "2026-13-01", "2026-00-10", "2027-02-29"])
def test_waiver_with_impossible_calendar_date_fails(tmp_path: Path, review_by: str) -> None:
    result = run(tmp_path, audit(), audit(CRIT), [waiver(review_by=review_by)])
    assert result.returncode == 1
    assert "must be a valid YYYY-MM-DD date" in result.stderr


def test_waiver_with_missing_review_date_fails(tmp_path: Path) -> None:
    entry = waiver()
    del entry["review_by"]
    result = run(tmp_path, audit(), audit(CRIT), [entry])
    assert result.returncode == 1
    assert "missing field 'review_by'" in result.stderr


def test_waiver_with_non_string_review_date_fails(tmp_path: Path) -> None:
    entry: dict[str, Any] = waiver()
    entry["review_by"] = 20261218
    result = run(tmp_path, audit(), audit(CRIT), [entry])
    assert result.returncode == 1
    assert "must be a valid YYYY-MM-DD date" in result.stderr


def test_waiver_valid_on_its_review_date_and_in_the_future(tmp_path: Path) -> None:
    for today in ("2026-12-18", "2026-01-01"):
        result = run(tmp_path, audit(), audit(CRIT), [waiver(review_by="2026-12-18")], today=today)
        assert result.returncode == 0, (today, result.stderr)
        assert "waived (owner Product Owner, review by 2026-12-18)" in result.stdout


def test_leap_day_is_a_valid_review_date(tmp_path: Path) -> None:
    result = run(
        tmp_path, audit(), audit(CRIT), [waiver(review_by="2028-02-29")], today="2028-02-29"
    )
    assert result.returncode == 0, result.stderr


def test_moderates_are_reported_and_do_not_fail(tmp_path: Path) -> None:
    moderate = advisory("GHSA-mod-0004", "glob", "moderate", ["app > glob@10.5.0"], "10.5.0")
    result = run(tmp_path, audit(moderate), audit(moderate))
    assert result.returncode == 0, result.stderr
    assert "[production dependencies] moderate or lower, reported" in result.stdout
    assert "[development dependencies] moderate or lower, reported" in result.stdout


def test_unused_waiver_is_noted_not_failed(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(), [waiver()])
    assert result.returncode == 0, result.stderr
    assert "matches no current finding" in result.stdout


def test_unreadable_audit_output_fails(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(), prod_text="<html>registry error</html>")
    assert result.returncode == 1
    assert "did not return JSON" in result.stderr


def test_finding_without_paths_is_still_a_violation(tmp_path: Path) -> None:
    crit = advisory("GHSA-crit-0001", "cross-spawn", "critical", [])
    result = run(tmp_path, audit(), audit(crit))
    assert result.returncode == 1
    assert "GHSA-crit-0001" in result.stderr
    assert "<path not reported by pnpm>" in result.stderr


def test_counts_without_advisories_fail_as_inconsistent(tmp_path: Path) -> None:
    broken = audit()
    broken["metadata"]["vulnerabilities"]["critical"] = 1
    result = run(tmp_path, audit(), broken)
    assert result.returncode == 1
    assert "inconsistent audit data" in result.stderr


def run_raw_waivers(tmp_path: Path, waiver_text: str) -> subprocess.CompletedProcess[str]:
    """Run with a clean audit and a waiver file whose raw text is given."""
    (tmp_path / "prod.json").write_text(json.dumps(audit()))
    (tmp_path / "dev.json").write_text(json.dumps(audit()))
    (tmp_path / "waivers.json").write_text(waiver_text)
    return subprocess.run(  # noqa: S603
        [
            sys.executable,
            str(SCRIPT),
            "--prod-json",
            str(tmp_path / "prod.json"),
            "--dev-json",
            str(tmp_path / "dev.json"),
            "--waivers",
            str(tmp_path / "waivers.json"),
            "--today",
            "2026-12-11",
        ],
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.parametrize(
    ("text", "message"),
    [
        ("[]", "must contain a JSON object"),
        ('"waivers"', "must contain a JSON object"),
        ("null", "must contain a JSON object"),
        ("{}", "needs a 'waivers' list"),
        ('{"waivers": {}}', "needs a 'waivers' list"),
        ('{"waivers": ["GHSA-x"]}', "waiver entry 0 must be a JSON object"),
        ('{"waivers": [null]}', "waiver entry 0 must be a JSON object"),
        ("{not json", "cannot read the waiver file"),
    ],
    ids=[
        "list",
        "string",
        "null",
        "no-waivers",
        "waivers-object",
        "string-entry",
        "null-entry",
        "bad-json",
    ],
)
def test_malformed_waiver_file_fails_closed_with_a_policy_error(
    tmp_path: Path, text: str, message: str
) -> None:
    result = run_raw_waivers(tmp_path, text)
    assert result.returncode == 1
    assert message in result.stderr
    assert "audit policy FAILED" in result.stderr
    assert "Traceback" not in result.stderr
    assert "audit policy passed" not in result.stdout


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("id", 1),
        ("package", ["cross-spawn"]),
        ("path", {"a": 1}),
        ("owner", True),
        ("rationale", 3),
    ],
)
def test_waiver_field_with_wrong_type_fails(tmp_path: Path, field: str, value: object) -> None:
    entry: dict[str, Any] = waiver()
    entry[field] = value
    result = run(tmp_path, audit(), audit(), [entry])
    assert result.returncode == 1
    assert f"field '{field}' must be a string" in result.stderr
    assert "Traceback" not in result.stderr


def test_waiver_with_blank_field_fails(tmp_path: Path) -> None:
    result = run(tmp_path, audit(), audit(), [waiver(rationale="   ")])
    assert result.returncode == 1
    assert "missing field 'rationale'" in result.stderr


@pytest.mark.parametrize(
    "document",
    [
        {"advisories": [], "metadata": {}},
        {"advisories": {}, "metadata": []},
        {"advisories": {}, "metadata": {"vulnerabilities": []}},
        {"advisories": {"1": "x"}, "metadata": {}},
        {
            "advisories": {"1": {"github_advisory_id": 5, "module_name": "m", "severity": "high"}},
            "metadata": {},
        },
        {
            "advisories": {
                "1": {
                    "github_advisory_id": "G",
                    "module_name": "m",
                    "severity": "high",
                    "findings": {},
                }
            },
            "metadata": {},
        },
        {
            "advisories": {
                "1": {
                    "github_advisory_id": "G",
                    "module_name": "m",
                    "severity": "high",
                    "findings": [{"version": "1", "paths": "a > b"}],
                }
            },
            "metadata": {},
        },
    ],
    ids=[
        "advisories-list",
        "metadata-list",
        "vulnerabilities-list",
        "advisory-string",
        "advisory-id-int",
        "findings-object",
        "paths-string",
    ],
)
def test_malformed_audit_document_fails_closed(tmp_path: Path, document: dict[str, Any]) -> None:
    result = run(tmp_path, audit(), audit(), prod_text=json.dumps(document))
    assert result.returncode == 1
    assert "audit policy FAILED" in result.stderr
    assert "Traceback" not in result.stderr
