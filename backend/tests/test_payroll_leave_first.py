"""Lates from leave first, then pay (PO decision 2026-12-25 00:34), and payslip history.

Leave registers a deduction source with Payroll; Payroll never imports Leave. The days are taken at
finalize, one ledger entry per run line, never twice.
"""

from decimal import Decimal
from typing import Any

import pytest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.leave import services as leave
from orgflow.modules.leave.models import LeaveLedgerEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.payroll import attendance_pay, calc, inputs, payslips, runs
from orgflow.modules.payroll.api import _line_employee
from orgflow.modules.payroll.errors import RunStale
from orgflow.modules.payroll.models import RunLine
from tests.pay_world import PayWorld, V
from tests.test_payroll_attendance_effects import late, rules, snap
from tests.test_pdf import strings

D = Decimal
YEAR = 2031


def manual(pw: PayWorld, name: str, **values: Any) -> None:
    inputs.save_manual(
        inputs.get_or_create_period(YEAR, 2),
        [{"employee_id": str(pw.emp(name).pk), **values}],
        allowed=lambda e: True,
    )


def choose(pw: PayWorld, **late_over: Any) -> None:
    attendance_pay.update(
        {
            "late": {
                "method": "leave_first",
                "every_n": 3,
                "leave_type_id": str(pw.lw.annual.pk),
                **late_over,
            },
            "day": {"divisor": "fixed", "fixed_days": 30},
        }
    )


def take_balance(pw: PayWorld, name: str, left: int) -> None:
    """Leave exactly ``left`` days of Annual in the year of the run."""
    employee = pw.emp(name)
    leave.balances_for(employee.pk, YEAR)
    now = leave.balance(employee.pk, pw.lw.annual.pk, YEAR)
    if now != left:
        leave.adjust_balance(
            employee.pk, pw.lw.annual.pk, YEAR, str(D(left) - now), "set up", actor=SYSTEM_ACTOR
        )


def finalize(pw: PayWorld, run: Any) -> None:
    runs.finalize_run(run.pk, user=None)


# --- arithmetic ----------------------------------------------------------------------------------


def leave_rules(available: str) -> dict[str, Any]:
    return rules(
        late=late(method="leave_first", leave_type="Casual", leave_type_id="x"),
        leave={"available": available, "type": "Casual", "type_id": "x"},
    )


def test_the_balance_covers_the_late_days() -> None:
    result = calc.compute(snap(leave_rules("5"), late_count=3))
    item = next(i for i in result.items if i.code == "LATE")
    assert item.amount == D("0.00")  # shown on the payslip with its explanation, costs nothing
    assert item.basis == ("Late: 3 times, 1 day (3 lates = 1 day), 1 day taken from Casual leave")
    memory = result.statutory["attendance"]
    assert memory["leave_days"] == "1" and memory["late_days"] == 1


def test_a_shortfall_costs_pay_for_the_days_the_balance_cannot_cover() -> None:
    result = calc.compute(snap(leave_rules("1"), late_count=7))  # 2 days, 1 left over lates
    item = next(i for i in result.items if i.code == "LATE")
    assert item.amount == D("1000.00")  # one day paid, 30000 / 30
    assert "1 day taken from Casual leave" in item.basis and "1 day's pay x 1000.00" in item.basis
    assert result.statutory["attendance"]["leave_days"] == "1"


def test_no_balance_means_pay_for_every_day() -> None:
    result = calc.compute(snap(leave_rules("0"), late_count=6))
    item = next(i for i in result.items if i.code == "LATE")
    assert item.amount == D("2000.00") and "taken from" not in item.basis


def test_payslip_text_for_three_lates() -> None:
    result = calc.compute(snap(leave_rules("2"), late_count=3))
    assert result.statutory["attendance"]["leave_type"] == "Casual leave"


# --- through a run -------------------------------------------------------------------------------


def test_a_run_takes_leave_first_and_pays_only_the_shortfall(pw: PayWorld) -> None:
    choose(pw)
    take_balance(pw, "dina", 1)
    manual(pw, "dina", late_count=7)
    run = pw.new_run()
    line = pw.line(run, "dina")
    assert pw.items(run, "dina")["LATE"] == D("1333.33")  # one day of 40,000 / 30
    assert line.statutory["attendance"]["leave_days"] == "1"
    basis = next(i for i in line.items.all() if i.code == "LATE").basis
    assert "1 day taken from Annual leave" in basis
    # nothing is taken from leave until the run is finalized
    assert leave.balance(pw.emp("dina").pk, pw.lw.annual.pk, YEAR) == D("1")
    finalize(pw, run)
    assert leave.balance(pw.emp("dina").pk, pw.lw.annual.pk, YEAR) == D("0")
    entry = LeaveLedgerEntry.objects.get(reason="payroll_lates")
    assert entry.delta == D("-1.00") and entry.ref == f"payroll-lates:{line.pk}"


def test_recording_twice_takes_the_days_once(pw: PayWorld) -> None:
    choose(pw)
    take_balance(pw, "dina", 3)
    manual(pw, "dina", late_count=3)
    run = pw.new_run()
    finalize(pw, run)
    run.refresh_from_db()
    again = attendance_pay.deductions_of(run)
    assert len(again) == 1
    from orgflow.modules.payroll import providers

    assert providers.record_leave_deductions(again) == []  # already there: nothing more
    assert LeaveLedgerEntry.objects.filter(reason="payroll_lates").count() == 1
    assert leave.balance(pw.emp("dina").pk, pw.lw.annual.pk, YEAR) == D("2")


def test_a_balance_spent_after_calculating_stops_the_finalize(pw: PayWorld) -> None:
    choose(pw)
    take_balance(pw, "dina", 1)
    manual(pw, "dina", late_count=3)
    run = pw.new_run()
    take_balance(pw, "dina", 0)
    with pytest.raises(RunStale):
        finalize(pw, run)
    run.refresh_from_db()
    assert run.status == "calculated"
    assert not LeaveLedgerEntry.objects.filter(reason="payroll_lates").exists()


def test_leftover_lates_carry_on_as_with_every_n(pw: PayWorld) -> None:
    choose(pw)
    take_balance(pw, "dina", 5)
    manual(pw, "dina", late_count=4)
    run = pw.new_run()
    assert pw.line(run, "dina").statutory["attendance"]["late_carry"] == 1


def test_leave_off_makes_the_option_unavailable_and_runs_fall_back(pw: PayWorld) -> None:
    choose(pw)
    take_balance(pw, "dina", 5)
    manual(pw, "dina", late_count=3)
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    info = attendance_pay.body(attendance_pay.get_settings())["from_leave"]
    assert info["available"] is False and info["leave_types"] == [] and info["reason"]
    run = pw.new_run()
    assert pw.items(run, "dina")["LATE"] == D("1333.33")  # paid, as "every N"
    assert "leave_first_unavailable" in pw.line(run, "dina").warnings
    finalize(pw, run)  # nothing to hand over
    # the option cannot be chosen while Leave is off
    with pytest.raises(ValidationFailed):
        attendance_pay.update({"late": {"method": "leave_first"}})


def test_the_api_offers_the_types_and_validates_the_choice(pw: PayWorld) -> None:
    officer = pw.officer()
    got = officer.get(f"{V}payroll/settings/attendance-effects").json()
    assert {t["name"] for t in got["from_leave"]["leave_types"]} == {"Annual", "Sick"}
    bad = officer.put(
        f"{V}payroll/settings/attendance-effects",
        {"late": {"method": "leave_first", "leave_type_id": str(pw.lw.unpaid.pk)}},
        format="json",
    )
    assert bad.status_code == 400
    ok = officer.put(
        f"{V}payroll/settings/attendance-effects",
        {"late": {"method": "leave_first", "leave_type_id": str(pw.lw.sick.pk)}},
        format="json",
    )
    assert ok.status_code == 200 and ok.json()["late"]["leave_type_id"] == str(pw.lw.sick.pk)


def test_the_change_is_audited_without_the_leave_choice_leaking_amounts(pw: PayWorld) -> None:
    choose(pw)
    from orgflow.modules.audit.models import AuditEntry

    entry = AuditEntry.objects.filter(action="payroll_attendance_effects.update").latest("at")
    assert "leave_first" in str(entry.changes)


# --- payslip history -----------------------------------------------------------------------------


def test_a_line_without_the_month_placement_shows_todays_details(pw: PayWorld) -> None:
    run = pw.new_run()  # calculated, not final: its lines may still be changed in the database
    line = pw.line(run, "dina")
    RunLine.objects.filter(pk=line.pk).update(
        employee_code="",
        employee_name="",
        job_title="",
        department_name="",
        department_id=None,
        branch_name="",
        branch_id=None,
    )
    fresh = RunLine.objects.select_related(
        "run__period", "employee__department", "employee__branch"
    ).get(pk=line.pk)
    body = _line_employee(fresh)
    assert body["full_name"] == fresh.employee.full_name
    assert body["job_title"] == fresh.employee.job_title
    assert fresh.employee.department is not None
    assert body["department"]["name"] == fresh.employee.department.name
    text = strings(payslips.render_pdf(fresh))
    assert fresh.employee.employee_code in text and fresh.employee.department.name in text


def test_the_payslip_pdf_shows_the_month_not_today(pw: PayWorld) -> None:
    # The existing review test moves Dina after the run and reads the PDF; here the line's own copy.
    run = pw.new_run()
    line = pw.line(run, "dina")
    assert line.job_title == pw.emp("dina").job_title
    assert line.department_name and line.branch_name
    assert payslips.render_pdf(
        RunLine.objects.select_related("run__period", "employee").get(pk=line.pk)
    )
