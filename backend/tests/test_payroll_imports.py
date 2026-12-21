"""Imports (BR-53, PAY-12 to PAY-20): upload, mapping, per-row validation, preview, one commit."""

from decimal import Decimal
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.models import FileLink, FileObject
from orgflow.modules.modules import services as module_services
from orgflow.modules.payroll import runs
from orgflow.modules.payroll.models import AttendanceInput, ImportBatch, RunAdjustment
from tests.pay_world import FEB, PayWorld, V
from tests.xlsx_fixture import make_xlsx

D = Decimal
CSV = b"Code,Absent,Overtime,Late,Name\nE4,2,4,1,Dina\nE3,1.5,,0,Carol\n"


def upload(client: Any, content: bytes, name: str = "feb.csv", **fields: Any) -> Any:
    data = {"kind": "attendance", "month": FEB, **fields}
    return client.post(
        f"{V}payroll/imports",
        {
            "file": SimpleUploadedFile(name, content, content_type="application/octet-stream"),
            **data,
        },
        format="multipart",
    )


MAPPING = {
    "employee_code": "Code",
    "absent_days": "Absent",
    "overtime_hours": "Overtime",
    "late_count": "Late",
}


def validate(
    client: Any, batch_id: str, mapping: dict[str, Any] | None = None, **extra: Any
) -> Any:
    return client.post(
        f"{V}payroll/imports/{batch_id}/validate",
        {"mapping": MAPPING if mapping is None else mapping, **extra},
        format="json",
    )


def commit(client: Any, batch_id: str, **body: Any) -> Any:
    return client.post(f"{V}payroll/imports/{batch_id}/commit", body, format="json")


def imported(pw: PayWorld, name: str) -> AttendanceInput:
    return AttendanceInput.objects.get(employee=pw.emp(name), source="import")


# --- the happy path -----------------------------------------------------------------------------


def test_upload_validate_preview_and_commit_a_csv(pw: PayWorld) -> None:
    client = pw.officer()
    response = upload(client, CSV)
    assert response.status_code == 201, response.content
    batch = response.json()
    assert batch["status"] == "uploaded" and batch["file_type"] == "csv" and batch["month"] == FEB
    assert batch["columns"] == ["Code", "Absent", "Overtime", "Late", "Name"]
    assert batch["preview"][0]["values"][0] == "Code"  # the raw first rows, to choose columns by
    assert [f["field"] for f in batch["fields"] if f["required"]] == ["employee_code"]
    # The file is kept through the files service and linked to the batch.
    stored = FileObject.objects.get(pk=ImportBatch.objects.get().file_id)
    assert stored.purpose == "payroll.import" and stored.original_name == "feb.txt"
    link = FileLink.objects.get(file=stored)
    assert (link.owner_type, link.owner_id) == ("payroll.import_batch", batch["id"])
    assert batch["file_name"] == "feb.csv"

    checked = validate(client, batch["id"]).json()
    assert checked["status"] == "validated"
    assert (checked["total_rows"], checked["valid_rows"], checked["error_rows"]) == (2, 2, 0)
    assert checked["preview"][0] == {
        "row": 2,
        "values": ["E4", "2", "4", "1", "Dina"],  # the file's own cells, in column order
        "parsed": {"absent_days": "2.00", "overtime_hours": "4.00", "late_count": "1"},
        "errors": [],
    }
    assert not AttendanceInput.objects.filter(source="import").exists()  # nothing written yet

    done = commit(client, batch["id"]).json()
    assert done["status"] == "committed" and done["imported_rows"] == 2 and done["committed_at"]
    dina = imported(pw, "dina")
    assert (dina.absent_days, dina.overtime_hours, dina.late_count) == (D("2.00"), D("4.00"), 1)
    assert dina.batch_id is not None and dina.present_days is None
    carol = imported(pw, "carol")
    assert carol.absent_days == D("1.50") and carol.overtime_hours is None
    # History lists the batch; detail shows it.
    history = client.get(f"{V}payroll/imports?kind=attendance&status=committed&month={FEB}").json()
    assert history["count"] == 1 and history["results"][0]["errors"] == []
    assert client.get(f"{V}payroll/imports/{batch['id']}").json()["status"] == "committed"
    # The run uses it, and manual entry still overrides it.
    run = pw.new_run()
    assert pw.line(run, "dina").inputs["sources"]["absent_days"] == "import"
    assert pw.items(run, "dina")["ABSENT"] == D("4000.00") and pw.items(run, "dina")["OT"] == D(
        "600.00"
    )


def test_committing_twice_changes_nothing(pw: PayWorld) -> None:
    client = pw.officer()
    batch = upload(client, CSV).json()
    validate(client, batch["id"])
    assert commit(client, batch["id"]).status_code == 200
    rows = list(AttendanceInput.objects.filter(source="import").values_list("pk", "updated_at"))
    audits = AuditEntry.objects.filter(action="payroll_import.commit").count()
    again = commit(client, batch["id"])
    assert again.status_code == 200 and again.json()["status"] == "committed"
    assert (
        list(AttendanceInput.objects.filter(source="import").values_list("pk", "updated_at"))
        == rows
    )
    assert AuditEntry.objects.filter(action="payroll_import.commit").count() == audits == 1
    # A second file for the same month replaces the earlier import of the same people.
    other = upload(client, b"Code,Absent\nE4,5\n", "again.csv").json()
    validate(client, other["id"], {"employee_code": "Code", "absent_days": "Absent"})
    commit(client, other["id"])
    assert AttendanceInput.objects.filter(source="import").count() == 2
    assert imported(pw, "dina").absent_days == 5 and imported(pw, "dina").overtime_hours is None
    assert validate(client, batch["id"]).status_code == 409  # a committed import is closed


def test_commit_before_validating_is_refused(pw: PayWorld) -> None:
    client = pw.officer()
    batch = upload(client, CSV).json()
    response = commit(client, batch["id"])
    assert response.status_code == 409 and response.json()["error"]["code"] == "STATE_INVALID"


# --- row problems --------------------------------------------------------------------------------


BAD = (
    b"Code,Absent,Overtime,Late\n"
    b"E4,1,2,0\n"  # row 2 fine
    b"E99,1,,\n"  # row 3 unknown employee
    b"E3,-1,,\n"  # row 4 negative
    b"E2,abc,,\n"  # row 5 not a number
    b"E5,40,,\n"  # row 6 more days than February has
    b"\n"  # row 7 empty (skipped, not counted)
    b"E4,1,,\n"  # row 8 duplicate of row 2
    b",1,,\n"  # row 9 no code
    b"E1,2,1000,\n"  # row 10 too many overtime hours (more than 28 x 24)
    b"E1,1,,1.5\n"  # row 11 late count must be whole
)


def problems(batch: dict[str, Any]) -> dict[int, list[tuple[str | None, str]]]:
    return {e["row"]: [(p["field"], p["code"]) for p in e["errors"]] for e in batch["errors"]}


def test_every_row_problem_names_the_row_and_field(pw: PayWorld) -> None:
    client = pw.officer()
    batch = upload(client, BAD).json()
    checked = validate(client, batch["id"]).json()
    assert (checked["total_rows"], checked["valid_rows"], checked["error_rows"]) == (9, 1, 8)
    assert problems(checked) == {
        3: [("employee_code", "EMPLOYEE_NOT_FOUND")],
        4: [("absent_days", "INVALID_NUMBER")],
        5: [("absent_days", "INVALID_NUMBER")],
        6: [("absent_days", "INVALID_NUMBER")],
        8: [("employee_code", "DUPLICATE")],
        9: [("employee_code", "REQUIRED")],
        10: [("overtime_hours", "INVALID_NUMBER")],
        11: [("late_count", "INVALID_NUMBER")],
    }
    assert "row 2" in checked["errors"][4]["errors"][0]["message"]
    # The preview carries the same problems beside the raw values.
    assert checked["preview"][1]["row"] == 3 and checked["preview"][1]["errors"]
    refused = commit(client, batch["id"])
    assert refused.status_code == 400 and refused.json()["error"]["details"][0]["field"] == "row 3"
    assert not AttendanceInput.objects.filter(source="import").exists()
    done = commit(client, batch["id"], skip_invalid=True).json()
    assert done["imported_rows"] == 1 and done["error_rows"] == 8
    assert AttendanceInput.objects.filter(source="import").count() == 1


def test_the_preview_shows_the_first_fifty_rows_only(pw: PayWorld) -> None:
    client = pw.officer()
    lines = [b"Code,Absent"] + [b"E4,1" if i == 0 else b"E99,1" for i in range(59)]
    batch = upload(client, b"\n".join(lines) + b"\n").json()
    checked = validate(
        client, batch["id"], {"employee_code": "Code", "absent_days": "Absent"}
    ).json()
    assert checked["total_rows"] == 59 and len(checked["preview"]) == 50
    assert checked["preview"][-1]["row"] == 51 and checked["error_rows"] == 58
    assert len(checked["errors"]) == 58  # every problem is listed, only the preview is cut


def test_mapping_problems_are_reported_before_any_row(pw: PayWorld) -> None:
    client = pw.officer()
    batch = upload(client, CSV).json()
    for mapping, field in (
        ({"absent_days": "Absent"}, "employee_code"),  # no code column
        ({"employee_code": "Code"}, None),  # nothing to import
        ({"employee_code": "Code", "absent_days": "Nope"}, "absent_days"),
        ({"employee_code": "Code", "absent_days": 9}, "absent_days"),
    ):
        response = validate(client, batch["id"], mapping)
        assert response.status_code == 400, mapping
        assert field in [d["field"] for d in response.json()["error"]["details"]]
    unknown = validate(client, batch["id"], {"employee_code": "Code", "nonsense": "Absent"})
    assert unknown.status_code == 400
    assert (
        validate(
            client, batch["id"], {"employee_code": "Code", "absent_days": "Absent"}
        ).status_code
        == 200
    )


def test_columns_can_be_mapped_by_position_without_a_header(pw: PayWorld) -> None:
    client = pw.officer()
    batch = upload(client, b"E4,2\nE3,1\n", has_header="false").json()
    assert batch["columns"] == ["Column 1", "Column 2"]
    checked = validate(
        client, batch["id"], {"employee_code": 1, "absent_days": "2"}, has_header=False
    ).json()
    assert (checked["total_rows"], checked["valid_rows"]) == (2, 2)
    commit(client, batch["id"])
    assert imported(pw, "dina").absent_days == 2


def test_a_person_who_was_not_employed_that_month_is_not_found(pw: PayWorld) -> None:
    from orgflow.modules.people.models import Employee

    Employee.objects.filter(pk=pw.emp("dina").pk).update(joined_on="2031-03-01")
    client = pw.officer()
    batch = upload(client, b"Code,Absent\nE4,1\n").json()
    checked = validate(
        client, batch["id"], {"employee_code": "Code", "absent_days": "Absent"}
    ).json()
    assert problems(checked) == {2: [("employee_code", "EMPLOYEE_NOT_FOUND")]}


# --- Excel and templates ------------------------------------------------------------------------


def test_an_excel_file_is_read_from_the_named_sheet(pw: PayWorld) -> None:
    client = pw.officer()
    content = make_xlsx(
        [["ignore me"]],
        second=("Payroll", [["Code", "Absent", "Late"], ["E4", 2.5, 3], ["E3", 1, 0]]),
    )
    response = upload(client, content, "feb.xlsx", sheet_name="Payroll")
    assert response.status_code == 201, response.content
    batch = response.json()
    assert batch["file_type"] == "xlsx" and batch["columns"] == ["Code", "Absent", "Late"]
    checked = validate(
        client,
        batch["id"],
        {"employee_code": "Code", "absent_days": "Absent", "late_count": "Late"},
    ).json()
    assert checked["valid_rows"] == 2
    commit(client, batch["id"])
    assert imported(pw, "dina").absent_days == D("2.50") and imported(pw, "dina").late_count == 3
    # The first sheet is read when none is named.
    first = upload(client, content, "feb.xlsx").json()
    assert first["columns"] == ["ignore me"]


def test_a_template_remembers_the_mapping_and_is_reusable(pw: PayWorld) -> None:
    client = pw.officer()
    created = client.post(
        f"{V}payroll/import-templates",
        {"name": "HR sheet", "kind": "attendance", "column_mapping": MAPPING},
        format="json",
    )
    assert created.status_code == 201
    template = created.json()
    assert (
        client.post(
            f"{V}payroll/import-templates",
            {"name": "hr SHEET", "kind": "attendance", "column_mapping": MAPPING},
            format="json",
        ).status_code
        == 409
    )
    for body in (
        {"name": "x", "kind": "attendance", "column_mapping": {"nope": "A"}},
        {"name": "x", "kind": "payslips", "column_mapping": {}},
        {"name": "x", "kind": "attendance", "column_mapping": {"absent_days": True}},
        {"name": "", "kind": "attendance"},
    ):
        assert client.post(f"{V}payroll/import-templates", body, format="json").status_code == 400
    batch = upload(client, CSV, template_id=template["id"]).json()
    assert batch["template"]["name"] == "HR sheet" and batch["mapping"] == MAPPING
    checked = client.post(f"{V}payroll/imports/{batch['id']}/validate", {}, format="json").json()
    assert checked["valid_rows"] == 2  # the template's mapping was enough
    renamed = client.patch(
        f"{V}payroll/import-templates/{template['id']}", {"name": "Monthly sheet"}, format="json"
    )
    assert renamed.json()["name"] == "Monthly sheet"
    assert [t["name"] for t in client.get(f"{V}payroll/import-templates").json()] == [
        "Monthly sheet"
    ]
    fields = client.get(f"{V}payroll/import-fields?kind=adjustments").json()
    assert [f["field"] for f in fields if f["required"]] == ["employee_code", "amount"]
    assert client.delete(f"{V}payroll/import-templates/{template['id']}").status_code == 204
    assert ImportBatch.objects.get(pk=batch["id"]).template_id is None  # the history is kept
    # A template of another kind cannot be applied.
    other = client.post(
        f"{V}payroll/import-templates",
        {"name": "Adj", "kind": "adjustments", "column_mapping": {"employee_code": "Code"}},
        format="json",
    ).json()
    assert upload(client, CSV, template_id=other["id"]).status_code == 400


# --- adjustments ---------------------------------------------------------------------------------


ADJUSTMENTS = (
    b"Code,Component,Label,Amount,Note\n"
    b"E4,,Eid bonus,5000,festival\n"
    b"E3,PF,,300,\n"
    b"E99,,x,1,\n"
    b"E4,NOPE,,10,\n"
    b"E4,,Zero,0,\n"
)
ADJUSTMENT_MAPPING = {
    "employee_code": "Code",
    "component_code": "Component",
    "label": "Label",
    "amount": "Amount",
    "note": "Note",
}


def test_adjustments_are_imported_into_the_months_run(pw: PayWorld) -> None:
    client = pw.officer()
    run = pw.new_run()
    batch = upload(client, ADJUSTMENTS, kind="adjustments").json()
    checked = validate(client, batch["id"], ADJUSTMENT_MAPPING).json()
    assert problems(checked) == {
        4: [("employee_code", "EMPLOYEE_NOT_FOUND")],
        5: [("component_code", "COMPONENT_NOT_FOUND")],
        6: [("amount", "INVALID_NUMBER")],
    }
    done = commit(client, batch["id"], skip_invalid=True).json()
    assert done["imported_rows"] == 2
    bonus = RunAdjustment.objects.get(label="Eid bonus")
    assert (bonus.kind, bonus.amount, bonus.note, bonus.batch_id) == (
        "earning",
        D("5000.00"),
        "festival",
        ImportBatch.objects.get().pk,
    )
    pf = RunAdjustment.objects.get(component__code="PF")
    assert (pf.kind, pf.label) == (
        "deduction",
        "Provident fund",
    )  # kind and label from the component
    run.refresh_from_db()
    assert run.stale  # the run needs recalculating
    again = runs.calculate_now(run.pk)
    assert pw.items(again, "dina")["ADJUSTMENT"] == D("5000.00")
    assert pw.line(again, "dina").net == D("63500.00")  # 58500 + 5000
    assert pw.line(again, "carol").items.filter(code="PF").count() == 2


def test_adjustments_need_an_open_run(pw: PayWorld) -> None:
    client = pw.officer()
    batch = upload(client, ADJUSTMENTS, kind="adjustments").json()
    validate(client, batch["id"], ADJUSTMENT_MAPPING)
    response = commit(client, batch["id"], skip_invalid=True)
    assert response.status_code == 409 and "run" in response.json()["error"]["message"]
    run = pw.new_run()
    runs.finalize_run(run.pk)
    assert commit(client, batch["id"], skip_invalid=True).status_code == 409
    assert upload(client, CSV).status_code == 409  # the month is final: nothing can be uploaded


# --- hostile and oversized files -----------------------------------------------------------------


def test_files_over_the_limits_are_refused_with_a_clear_error(pw: PayWorld) -> None:
    client = pw.officer()
    many_rows = b"Code,Absent\n" + b"E4,1\n" * 5000
    response = upload(client, many_rows)
    assert response.status_code == 400
    assert response.json()["error"]["details"][0]["code"] == "BAD_FILE"
    assert "5000 rows" in response.json()["error"]["details"][0]["message"]
    wide = ",".join(f"c{i}" for i in range(51)).encode() + b"\n"
    assert "50 columns" in upload(client, wide).json()["error"]["details"][0]["message"]
    assert upload(client, make_xlsx([["a"]] * 5001), "big.xlsx").status_code == 400
    assert upload(client, b"").status_code == 400
    assert upload(client, b"\x00\x01\x02binary").status_code == 400
    assert upload(client, CSV, kind="payslips").status_code == 400
    assert upload(client, CSV, month="2031-13").status_code == 400
    assert not ImportBatch.objects.exists()


def test_an_import_file_keeps_its_own_small_limit(pw: PayWorld, settings: Any) -> None:
    """Attachments may be 100 MB, but a spreadsheet is parsed in memory: 10 MB at most."""
    assert settings.ORGFLOW_FILES_MAX_BYTES >= 100 * 1024 * 1024
    response = upload(pw.officer(), b"Code,Absent\n" + b"E4,1\n" * (2 * 1024 * 1024))
    assert response.status_code == 413
    assert "10 MB" in response.json()["error"]["message"]
    assert not ImportBatch.objects.exists()


@pytest.mark.parametrize("declaration", ['<!DOCTYPE x [<!ENTITY a "aaaa">]>', "<!ENTITY b 'b'>"])
def test_an_excel_file_with_a_doctype_or_entity_is_refused(pw: PayWorld, declaration: str) -> None:
    client = pw.officer()
    content = make_xlsx([["Code"], ["E4"]], workbook_extra=declaration)
    response = upload(client, content, "evil.xlsx")
    assert response.status_code == 400
    assert "unsafe XML" in response.json()["error"]["details"][0]["message"]
    assert not FileObject.objects.exists() and not ImportBatch.objects.exists()


def test_a_zip_bomb_is_refused_without_inflating_it(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    import io
    import zipfile

    from orgflow.common import xlsx

    monkeypatch.setattr(xlsx, "MAX_SHEET_BYTES", 256 * 1024)
    buffer = io.BytesIO()
    with (
        zipfile.ZipFile(io.BytesIO(make_xlsx([["z"]]))) as src,
        zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as out,
    ):
        for item in src.infolist():
            data = src.read(item)
            if item.filename.endswith("sheet1.xml"):
                data = b"<worksheet>" + b" " * (8 * 1024 * 1024) + b"</worksheet>"
            out.writestr(item.filename, data)
    response = upload(pw.officer(), buffer.getvalue(), "bomb.xlsx")
    assert (
        response.status_code == 400
        and "too large" in response.json()["error"]["details"][0]["message"]
    )


# --- permissions and gates -----------------------------------------------------------------------


def test_imports_need_the_permission_and_the_feature(pw: PayWorld) -> None:
    nobody = pw.client("dina")
    assert upload(nobody, CSV).status_code == 403
    assert nobody.get(f"{V}payroll/imports").status_code == 403
    admin = pw.lw.client("dan") if "dan" in pw.lw.w.users else None
    assert admin is not None and admin.get(f"{V}payroll/imports").status_code == 403
    officer = pw.officer()
    batch = upload(officer, CSV).json()
    # A narrower scope is not enough for a bulk import (organization wide only).
    scoped = pw.client("carol", ("payroll.import.manage", "reports"))
    assert scoped.get(f"{V}payroll/imports/{batch['id']}").status_code == 403
    module_services.set_feature("payroll.imports", False, actor=SYSTEM_ACTOR)
    refused = officer.get(f"{V}payroll/imports")
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "FEATURE_DISABLED"
    assert officer.get(f"{V}payroll/runs").status_code == 200  # other features keep working
    audited = AuditEntry.objects.filter(action__startswith="payroll_import").values_list(
        "action", flat=True
    )
    assert set(audited) == {"payroll_import.upload"}
