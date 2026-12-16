"""Payroll inputs: three sources, precedence (BR-52), unpaid leave and holidays from Leave, and
independence from Attendance and Leave (BR-50, BR-51)."""

import ast
import datetime as dt
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.leave.models import Holiday, LeaveApplication
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from orgflow.modules.payroll import inputs, providers, runs
from orgflow.modules.payroll.models import AttendanceInput, PayrollPeriod
from tests.attendance_world import AttWorld
from tests.pay_world import FEB, PayWorld, V
from tests.test_attendance_days import rec

D = Decimal
PAYROLL = Path(__file__).resolve().parents[1] / "orgflow" / "modules" / "payroll"


def period() -> PayrollPeriod:
    return inputs.get_or_create_period(2031, 2)


def manual(pw: PayWorld, name: str, **values: Any) -> None:
    inputs.save_manual(
        period(), [{"employee_id": str(pw.emp(name).pk), **values}], allowed=lambda e: True
    )


def stored(pw: PayWorld, name: str, source: str) -> AttendanceInput:
    return AttendanceInput.objects.get(period=period(), employee=pw.emp(name), source=source)


def unpaid_leave(
    pw: PayWorld, name: str, start: dt.date, end: dt.date, days: str, **extra: Any
) -> None:
    LeaveApplication.objects.create(
        employee=pw.emp(name),
        leave_type=pw.lw.unpaid,
        start_date=start,
        end_date=end,
        days=D(days),
        status="approved",
        created_by=pw.user("dina"),
        **extra,
    )


def fake_attendance(
    monkeypatch: pytest.MonkeyPatch, values: dict[str, dict[str, Any]], pw: PayWorld
) -> None:
    """Stand in for the Attendance module's source (the real one has its own tests)."""
    by_id = {pw.emp(name).pk: v for name, v in values.items()}
    monkeypatch.setitem(
        providers._attendance,
        "attendance",
        providers._Registered("attendance", None, lambda ids, start, end: by_id),
    )
    module_services.set_module("attendance", True, actor=SYSTEM_ACTOR)


# --- precedence ---------------------------------------------------------------------------------


def test_the_strongest_source_wins_per_field_and_every_override_is_kept() -> None:
    values, sources, overrides = inputs.resolve_fields(
        {
            "manual": {"absent_days": D("1")},
            "import": {"absent_days": D("2"), "present_days": D("18")},
            "attendance": {
                "absent_days": D("3"),
                "present_days": D("17"),
                "overtime_hours": D("2"),
            },
        }
    )
    assert values == {"absent_days": D("1"), "present_days": D("18"), "overtime_hours": D("2")}
    assert sources == {
        "absent_days": "manual",
        "present_days": "import",
        "overtime_hours": "attendance",
    }
    assert {o["field"]: o for o in overrides} == {
        "absent_days": {
            "field": "absent_days",
            "used": "manual",
            "value": "1",
            "ignored": [
                {"source": "import", "value": "2"},
                {"source": "attendance", "value": "3"},
            ],
        },
        "present_days": {
            "field": "present_days",
            "used": "import",
            "value": "18",
            "ignored": [{"source": "attendance", "value": "17"}],
        },
    }


def test_a_weaker_source_that_agrees_is_not_an_override() -> None:
    _, _, overrides = inputs.resolve_fields(
        {"manual": {"absent_days": D("1")}, "attendance": {"absent_days": D("1.00")}}
    )
    assert overrides == []


def test_the_run_shows_where_each_input_came_from_and_what_it_replaced(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_attendance(
        monkeypatch, {"dina": {"absent_days": 3, "present_days": 17, "overtime_hours": 2}}, pw
    )
    AttendanceInput.objects.create(
        period=period(), employee=pw.emp("dina"), source="import", absent_days=D("2")
    )
    manual(pw, "dina", absent_days="1")
    run = pw.new_run()
    line = pw.line(run, "dina")
    assert line.absent_days == 1 and line.overtime_hours == 2
    assert line.inputs["sources"] == {
        "absent_days": "manual",
        "present_days": "attendance",
        "overtime_hours": "attendance",
    }
    assert line.inputs["overrides"] == [
        {
            "field": "absent_days",
            "used": "manual",
            "value": "1.00",
            "ignored": [
                {"source": "import", "value": "2.00"},
                {"source": "attendance", "value": "3.00"},
            ],
        }
    ]
    assert pw.items(run, "dina")["ABSENT"] == D("2000.00") and pw.items(run, "dina")["OT"] == D(
        "300.00"
    )
    # What the modules said is kept as its own source, not mixed into the manual entry.
    assert stored(pw, "dina", "attendance").absent_days == 3
    assert stored(pw, "dina", "manual").absent_days == 1
    # Clearing the manual value hands the field to the next source.
    manual(pw, "dina", absent_days=None)
    assert not AttendanceInput.objects.filter(period=period(), source="manual").exists()
    again = runs.calculate_now(run.pk)
    assert pw.line(again, "dina").absent_days == 2
    assert pw.line(again, "dina").inputs["sources"]["absent_days"] == "import"


def test_manual_entry_validates_and_audits_every_change(pw: PayWorld) -> None:
    from orgflow.common.errors import NotFound, ValidationFailed

    manual(pw, "dina", absent_days="1.255", late_count=2)
    row = stored(pw, "dina", "manual")
    assert row.absent_days == D("1.26") and row.late_count == 2
    entry = AuditEntry.objects.filter(action="payroll_input.update").latest("at")
    assert "1.26" not in str(entry.changes)  # days are pay data: the audit log shows no number
    assert "absent_days" in entry.changes
    for bad in (
        {"absent_days": "-1"},
        {"absent_days": "abc"},
        {"absent_days": True},
        {"late_count": "1.5"},
        {"overtime_hours": "100000"},
        {"surprise": 1},
    ):
        with pytest.raises(ValidationFailed):
            manual(pw, "dina", **bad)
    with pytest.raises(ValidationFailed):
        inputs.save_manual(period(), [], allowed=lambda e: True)
    with pytest.raises(ValidationFailed):  # the same person twice
        inputs.save_manual(
            period(),
            [{"employee_id": str(pw.emp("dina").pk)}] * 2,
            allowed=lambda e: True,
        )
    with pytest.raises(NotFound):  # someone the caller's scope does not reach
        inputs.save_manual(
            period(), [{"employee_id": str(pw.emp("dina").pk)}], allowed=lambda e: False
        )
    with pytest.raises(NotFound):  # not an employee of that month
        inputs.save_manual(period(), [{"employee_id": "nobody"}], allowed=lambda e: True)
    # Saving the same value again changes nothing and is not audited again.
    before = AuditEntry.objects.count()
    manual(pw, "dina", absent_days="1.26")
    assert AuditEntry.objects.count() == before


def test_the_input_grid_shows_every_source_and_the_winner(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_attendance(monkeypatch, {"dina": {"absent_days": 3}}, pw)
    manual(pw, "dina", absent_days="1")
    client = pw.officer()
    body = client.get(f"{V}payroll/periods/{FEB}/inputs?q=dina").json()
    row = body["results"][0]
    assert body["period"] == {"month": FEB, "status": "open"}
    assert row["by_source"] == {
        "manual": {"absent_days": "1.00"},
        "attendance": {"absent_days": "3.00"},
    }
    assert row["values"] == {"absent_days": "1.00"} and row["sources"] == {"absent_days": "manual"}
    assert row["overrides"][0]["ignored"] == [{"source": "attendance", "value": "3.00"}]
    saved = client.put(
        f"{V}payroll/periods/{FEB}/inputs",
        {"rows": [{"employee_id": str(pw.emp("carol").pk), "overtime_hours": "4"}]},
        format="json",
    )
    assert saved.status_code == 200 and saved.json() == {"changed": 1}
    assert client.get(f"{V}payroll/periods/2031-13/inputs").status_code == 400


# --- Leave and Attendance as optional sources ---------------------------------------------------


def test_unpaid_leave_from_leave_reduces_salary_and_manual_entry_overrides_it(pw: PayWorld) -> None:
    unpaid_leave(pw, "dina", dt.date(2031, 2, 10), dt.date(2031, 2, 11), "2")
    # Paid leave, leave outside the month and a rejected application do not count.
    LeaveApplication.objects.create(
        employee=pw.emp("dina"),
        leave_type=pw.lw.annual,
        start_date=dt.date(2031, 2, 12),
        end_date=dt.date(2031, 2, 12),
        days=D("1"),
        status="approved",
        created_by=pw.user("dina"),
    )
    unpaid_leave(pw, "dina", dt.date(2031, 3, 4), dt.date(2031, 3, 4), "1")
    unpaid_leave(
        pw,
        "dina",
        dt.date(2031, 2, 17),
        dt.date(2031, 2, 17),
        "1",
    )
    LeaveApplication.objects.filter(start_date=dt.date(2031, 2, 17)).update(status="rejected")
    run = pw.new_run()
    line = pw.line(run, "dina")
    assert line.unpaid_days == 2 and line.inputs["sources"]["unpaid_leave_days"] == "attendance"
    assert pw.items(run, "dina")["UNPAID"] == D("4000.00") and line.net == D("54500.00")
    manual(pw, "dina", unpaid_leave_days="1")
    again = runs.calculate_now(run.pk)
    assert pw.line(again, "dina").unpaid_days == 1
    assert pw.line(again, "dina").inputs["overrides"][0]["ignored"] == [
        {"source": "attendance", "value": "2.00"}
    ]


def test_leave_spanning_months_counts_only_the_days_inside_the_month_and_half_days(
    pw: PayWorld,
) -> None:
    # 26 Feb (Wed) to 5 March: 26, 27 are in February (28 Feb is a Friday: 26, 27, 28 = 3 days).
    unpaid_leave(pw, "carol", dt.date(2031, 2, 26), dt.date(2031, 3, 5), "5")
    unpaid_leave(pw, "alice", dt.date(2031, 2, 18), dt.date(2031, 2, 18), "0.5", half_day=True)
    line_days = {
        pw.emp("carol").pk: D("3"),
        pw.emp("alice").pk: D("0.5"),
    }
    from orgflow.modules.leave.payroll_source import unpaid_leave_days

    found = unpaid_leave_days(list(line_days), dt.date(2031, 2, 1), dt.date(2031, 2, 28))
    assert found == line_days


def test_holidays_count_only_while_leave_provides_them(pw: PayWorld) -> None:
    Holiday.objects.create(date=dt.date(2031, 2, 12), name="Language Day")  # a Wednesday
    on = pw.new_run()
    assert on.snapshot["calendar"]["working_days"] == 19
    assert on.snapshot["calendar"]["holidays"] == ["2031-02-12"]
    assert pw.line(on, "dina").working_days == 19
    assert pw.items(on, "dina")["BASIC"] == D("40000.00")  # a holiday never cuts the pay
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    off = runs.calculate_now(on.pk)
    assert (
        off.snapshot["calendar"]["working_days"] == 20
        and off.snapshot["calendar"]["holidays"] == []
    )


def test_payroll_works_with_attendance_and_leave_switched_off(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake_attendance(monkeypatch, {"dina": {"absent_days": 5}}, pw)
    unpaid_leave(pw, "dina", dt.date(2031, 2, 10), dt.date(2031, 2, 10), "1")
    module_services.set_module("attendance", False, actor=SYSTEM_ACTOR)
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    assert providers.attendance_values(
        [pw.emp("dina").pk], dt.date(2031, 2, 1), dt.date(2031, 2, 28)
    ) == ({}, [])
    run = pw.new_run()
    assert run.snapshot["modules_used"] == [] and run.employee_count == 5
    assert pw.items(run, "dina")["BASIC"] == D("40000.00")
    assert pw.line(run, "dina").absent_days == 0 and pw.line(run, "dina").unpaid_days == 0
    assert not AttendanceInput.objects.filter(source="attendance").exists()
    # Manual entry and imports still work on their own.
    manual(pw, "dina", absent_days="2")
    assert pw.line(runs.calculate_now(run.pk), "dina").absent_days == 2
    # With a source on, the modules that answered are listed on the run.
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    assert runs.calculate_now(run.pk).snapshot["modules_used"] == ["leave"]


def test_a_failing_source_never_stops_payroll(
    pw: PayWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(ids: Any, start: Any, end: Any) -> Any:
        raise RuntimeError("source is down")

    monkeypatch.setitem(
        providers._attendance, "attendance", providers._Registered("attendance", None, boom)
    )
    module_services.set_module("attendance", True, actor=SYSTEM_ACTOR)
    run = pw.new_run()
    assert run.employee_count == 5 and run.snapshot["modules_used"] == ["leave"]


def test_the_attendance_modules_numbers_reach_payroll_through_its_provider(
    aw: AttWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The real Attendance source, end to end: records of two days, the rest of February absent."""
    from orgflow.modules.organization import interface as org
    from orgflow.modules.payroll import config
    from tests.pay_world import PayWorld as World

    org.update_organization({"base_currency": "BDT"})
    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)
    structure = config.create_structure({"name": "Plain", "lines": []})
    config.assign_salary(
        aw.emp("dina"),
        {"structure_id": str(structure.pk), "basic": "40000", "effective_from": "2030-01-01"},
    )
    world = World(aw.lw)
    for day in (dt.date(2031, 2, 3), dt.date(2031, 2, 4)):
        rec(aw, "dina", day)
    run = runs.create_run(2031, 2)
    run = runs.calculate_now(run.pk)
    line = world.line(run, "dina")
    assert line.inputs["sources"]["absent_days"] == "attendance"
    assert line.absent_days == 18  # 20 working days, 2 worked
    assert "attendance" in run.snapshot["modules_used"]
    assert stored_values(line)["present_days"] == "2.00"


def stored_values(line: Any) -> dict[str, str]:
    values: dict[str, str] = line.inputs["values"]
    return values


# --- independence -------------------------------------------------------------------------------


def imports_of(path: Path) -> set[str]:
    tree = ast.parse(path.read_text())
    found: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            found |= {alias.name for alias in node.names}
        elif isinstance(node, ast.ImportFrom) and node.module:
            found.add(node.module)
            found |= {f"{node.module}.{alias.name}" for alias in node.names}
    return found


def test_payroll_does_not_depend_on_attendance_or_leave() -> None:
    registry = current().registry
    payroll = registry.get("payroll")
    assert payroll.requires == ("people",)
    assert "attendance" not in payroll.requires and "leave" not in payroll.requires
    assert set(payroll.optional) == {"attendance", "leave"}
    assert registry.get("attendance").requires == ("people",)
    assert "payroll" not in registry.get("attendance").requires
    offenders = [
        f"{path.name}: {name}"
        for path in PAYROLL.rglob("*.py")
        if "migrations" not in path.parts
        for name in imports_of(path)
        if name.startswith(("orgflow.modules.attendance", "orgflow.modules.leave"))
    ]
    assert offenders == []
    # No payroll table points at a table of Attendance or Leave.
    from django.apps import apps

    for model in apps.get_app_config("payroll").get_models():
        for field in model._meta.get_fields():
            related = getattr(field, "related_model", None)
            if related is not None:
                assert related._meta.app_label not in ("attendance", "leave"), (model, field)


def test_attendance_and_leave_register_their_sources_through_the_payroll_interface() -> None:
    assert "attendance" in providers._attendance and providers._attendance["attendance"].feature
    assert "leave" in providers._unpaid_leave and "leave" in providers._holidays
    for key in ("attendance", "leave"):
        assert "payroll" not in current().registry.get(key).requires
    with pytest.raises(ValueError):
        providers.register_attendance_source("ghost", lambda *a: {})
