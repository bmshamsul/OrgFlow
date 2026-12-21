"""The sample file of an import: the importer's own column names, one row per payroll employee,
every value empty."""

import csv
import io
import re
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from orgflow.modules.organization import interface as org
from orgflow.modules.payroll import importing
from orgflow.modules.people import interface as people
from tests.pay_world import FEB, PayWorld, V


def sample(client: Any, **params: str) -> Any:
    query = "&".join(f"{k}={v}" for k, v in {"kind": "attendance", "month": FEB, **params}.items())
    return client.get(f"{V}payroll/imports/sample?{query}")


def rows(response: Any) -> list[list[str]]:
    text = response.content.decode("utf-8-sig")
    return list(csv.reader(io.StringIO(text)))


def words(text: str) -> str:
    return " ".join(sorted(w for w in re.split(r"[^a-z0-9]+", text.lower()) if w))


def auto_map(kind: str, header: list[str]) -> dict[str, str]:
    """What the import screen maps by name without a template (web/src/pages/PayrollImports)."""
    found: dict[str, str] = {}
    for name, label in importing.TARGETS[kind].items():
        wanted = (words(name), words(label))
        match = next((h for h in header if h and words(h) in wanted), None)
        if match:
            found[name] = match
    return found


def test_the_sample_lists_payroll_people_with_empty_values(pw: PayWorld) -> None:
    response = sample(pw.officer())
    assert response.status_code == 200
    assert response["Content-Type"].startswith("text/csv")
    assert response.content.startswith(b"\xef\xbb\xbf")
    assert "payroll-attendance-sample-all-2031-02.csv" in response["Content-Disposition"]
    table = rows(response)
    header, body = table[0], table[1:]
    assert header[:4] == ["Employee code", "Employee name", "Branch", "Department"]
    assert len(body) == 5
    # ordered by branch, department, name
    assert [r[1] for r in body] == ["Bob", "Alice", "Dina", "Fin", "Carol"] or [
        (r[2], r[3], r[1]) for r in body
    ] == sorted((r[2], r[3], r[1]) for r in body)
    assert all(r[0] and not any(r[4:]) for r in body)


def test_the_header_maps_without_a_template_and_a_filled_file_imports(pw: PayWorld) -> None:
    client = pw.officer()
    for kind in ("attendance", "adjustments"):
        header = rows(sample(client, kind=kind))[0]
        mapping = auto_map(kind, header)
        assert set(mapping) == set(importing.TARGETS[kind])
    table = rows(sample(client))
    header = table[0]
    table[1][header.index("Days absent")] = "2"
    out = io.StringIO()
    csv.writer(out).writerows(table)
    uploaded = client.post(
        f"{V}payroll/imports",
        {
            "file": SimpleUploadedFile("f.csv", out.getvalue().encode(), content_type="text/csv"),
            "kind": "attendance",
            "month": FEB,
        },
        format="multipart",
    )
    assert uploaded.status_code == 201, uploaded.content
    batch = uploaded.json()
    checked = client.post(
        f"{V}payroll/imports/{batch['id']}/validate",
        {"mapping": auto_map("attendance", batch["columns"])},
        format="json",
    )
    assert checked.status_code == 200, checked.content
    # Only the filled line counts; the untouched lines of the sample are skipped.
    assert checked.json()["error_rows"] == 0 and checked.json()["valid_rows"] == 1
    assert checked.json()["total_rows"] == 1


def test_branch_and_department_filters(pw: PayWorld) -> None:
    client = pw.officer()
    plant = next(b for b in org.branches() if b.name == "Plant")
    body = rows(sample(client, branch=str(plant.pk)))[1:]
    assert {r[2] for r in body} == {"Plant"} and len(body) == 2
    assert "-plant-" in sample(client, branch=str(plant.pk))["Content-Disposition"]
    hr = next(d for d in org.departments() if d.name == "HR")
    assert [r[1] for r in rows(sample(client, department=str(hr.pk)))[1:]] == ["Bob"]
    missing = "00000000-0000-4000-8000-000000000000"
    assert sample(client, branch=missing).status_code == 404
    assert sample(client, department=missing).status_code == 404


def test_people_without_a_salary_are_left_out(pw: PayWorld) -> None:
    people.create_employee(
        {
            "employee_code": "E9",
            "first_name": "NoPay",
            "department_id": pw.emp("dina").department_id,
            "branch_id": pw.emp("dina").branch_id,
        }
    )
    names = [r[1] for r in rows(sample(pw.officer()))[1:]]
    assert "NoPay" not in names and len(names) == 5


def test_cells_that_could_run_as_formulas_are_neutralized(pw: PayWorld) -> None:
    emp = pw.emp("dina")
    people.update_employee(emp.pk, {"first_name": "=HYPERLINK(1)"})
    body = rows(sample(pw.officer()))[1:]
    assert any(r[1].startswith("'=HYPERLINK") for r in body)
    assert not any(c.startswith(("=", "+", "@")) for r in body for c in r)


@pytest.mark.parametrize("params", [{"kind": "other"}, {"month": "2031-13"}])
def test_bad_parameters_are_refused(pw: PayWorld, params: dict[str, str]) -> None:
    assert sample(pw.officer(), **params).status_code == 400


def test_kind_is_required(pw: PayWorld) -> None:
    assert pw.officer().get(f"{V}payroll/imports/sample").status_code == 400


def test_only_an_importer_gets_the_sample(pw: PayWorld) -> None:
    assert sample(pw.client("carol")).status_code == 403
    assert sample(pw.lw.client("dan")).status_code == 403  # the Administrator
