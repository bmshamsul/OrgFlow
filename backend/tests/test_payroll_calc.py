"""The payroll calculation: every component type, pro rata, rounding, adjustments, snapshots."""

import datetime as dt
from decimal import Decimal
from typing import Any

import pytest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.payroll import calc, runs
from orgflow.modules.payroll.models import PayrollRun, RunLine
from tests.pay_world import FEB, PayWorld

D = Decimal


def snap(**over: Any) -> dict[str, Any]:
    """One employee's snapshot for February 2031 (28 calendar days, 20 working days)."""
    base: dict[str, Any] = {
        "basic": "40000.00",
        "days": {"calendar": 28, "employed": 28, "working_month": 20, "working_employed": 20},
        "components": [],
        "inputs": {},
        "adjustments": [],
    }
    base.update(over)
    return base


def comp(code: str, kind: str, calculation: str, *, amount: Any = None, percent: Any = None) -> Any:
    return {
        "code": code,
        "name": code.title(),
        "kind": kind,
        "calculation": calculation,
        "amount": amount,
        "percent": percent,
        "order": 10,
    }


def amounts(result: calc.Result) -> dict[str, Decimal]:
    return {i.code: i.amount for i in result.items}


# --- every component type ----------------------------------------------------------------------


def test_a_full_month_pays_basic_allowances_and_deductions() -> None:
    result = calc.compute(
        snap(
            components=[
                comp("HRA", "earning", "percent_of_basic", percent="50"),
                comp("MED", "earning", "fixed", amount="1500"),
                comp("PF", "deduction", "percent_of_basic", percent="10"),
            ]
        )
    )
    assert amounts(result) == {
        "BASIC": D("40000.00"),
        "HRA": D("20000.00"),
        "MED": D("1500.00"),
        "PF": D("4000.00"),
    }
    assert (result.gross, result.deductions, result.net) == (D("61500"), D("4000"), D("57500"))
    assert result.days_payable == 20 and result.working_days == 20


def test_per_day_counts_payable_days() -> None:
    result = calc.compute(
        snap(
            components=[comp("MEAL", "earning", "per_day", amount="100")],
            inputs={"unpaid_leave_days": "2", "absent_days": "1"},
        )
    )
    assert result.days_payable == 17
    assert amounts(result)["MEAL"] == D("1700.00")


def test_unpaid_leave_defaults_to_the_daily_rate_or_uses_the_components_amount() -> None:
    inputs = {"unpaid_leave_days": "2"}
    by_rate = calc.compute(
        snap(components=[comp("UNPAID", "deduction", "per_unpaid_day")], inputs=inputs)
    )
    assert amounts(by_rate)["UNPAID"] == D("4000.00")  # 2 days x 40000 / 20
    assert "daily rate" in next(i.basis for i in by_rate.items if i.code == "UNPAID")
    fixed = calc.compute(
        snap(
            components=[comp("UNPAID", "deduction", "per_unpaid_day", amount="500")], inputs=inputs
        )
    )
    assert amounts(fixed)["UNPAID"] == D("1000.00")


def test_unpaid_leave_reduces_salary_even_without_a_component() -> None:
    result = calc.compute(snap(inputs={"unpaid_leave_days": "1.5"}))
    assert amounts(result)["UNPAID_LEAVE"] == D("3000.00")
    assert result.net == D("37000.00")
    # With the employee's own per-unpaid-day line the built-in deduction is not added twice.
    both = calc.compute(
        snap(
            components=[comp("UNPAID", "deduction", "per_unpaid_day")],
            inputs={"unpaid_leave_days": "1.5"},
        )
    )
    assert "UNPAID_LEAVE" not in amounts(both) and amounts(both)["UNPAID"] == D("3000.00")


def test_absent_days_and_overtime_hours() -> None:
    result = calc.compute(
        snap(
            components=[
                comp("ABSENT", "deduction", "per_absent_day"),
                comp("OT", "earning", "per_overtime_hour", amount="150"),
            ],
            inputs={"absent_days": "1.5", "overtime_hours": "3"},
        )
    )
    assert amounts(result)["ABSENT"] == D("3000.00") and amounts(result)["OT"] == D("450.00")
    assert result.absent_days == D("1.5") and result.overtime_hours == 3


def test_zero_amount_lines_are_left_out_and_a_missing_amount_is_a_warning() -> None:
    result = calc.compute(
        snap(
            components=[
                comp("OT", "earning", "per_overtime_hour", amount="150"),
                comp("BROKEN", "earning", "fixed"),
            ]
        )
    )
    assert "OT" not in amounts(result)  # no overtime this month
    assert "no_amount:BROKEN" in result.warnings and "BROKEN" not in amounts(result)


def test_days_are_capped_at_the_working_days_of_the_person() -> None:
    result = calc.compute(snap(inputs={"unpaid_leave_days": "25", "absent_days": "3"}))
    assert result.unpaid_days == 20 and result.absent_days == 0 and result.days_payable == 0
    assert {"unpaid_days_capped", "absent_days_capped"} <= set(result.warnings)


# --- pro rata, rounding and adjustments --------------------------------------------------------


def test_a_joiner_is_paid_for_the_calendar_days_of_employment() -> None:
    result = calc.compute(
        snap(
            days={"calendar": 28, "employed": 14, "working_month": 20, "working_employed": 10},
            components=[
                comp("HRA", "earning", "percent_of_basic", percent="50"),
                comp("MED", "earning", "fixed", amount="1500"),
                comp("PF", "deduction", "percent_of_basic", percent="10"),
            ],
        )
    )
    assert amounts(result) == {
        "BASIC": D("20000.00"),
        "HRA": D("10000.00"),
        "MED": D("750.00"),
        "PF": D("2000.00"),
    }
    assert "x 14/28 days" in result.items[0].basis


def test_pro_rata_amounts_round_half_up_line_by_line() -> None:
    result = calc.compute(
        snap(
            basic="30000.00",
            days={"calendar": 28, "employed": 10, "working_month": 20, "working_employed": 6},
            components=[comp("MED", "earning", "fixed", amount="1500")],
        )
    )
    assert amounts(result)["BASIC"] == D("10714.29")  # 10714.2857...
    assert amounts(result)["MED"] == D("535.71")  # 535.714...
    # The total is the sum of rounded lines, never rounded again.
    assert result.gross == D("10714.29") + D("535.71")


def test_rounding_is_half_up_not_bankers() -> None:
    result = calc.compute(
        snap(
            components=[comp("OT", "earning", "per_overtime_hour", amount="0.01")],
            inputs={"overtime_hours": "0.5"},
        )
    )
    assert amounts(result)["OT"] == D("0.01")  # 0.005 rounds up (banker's rounding gives 0.00)
    assert calc.q2(D("2.675")) == D("2.68") and calc.q2(D("2.665")) == D("2.67")


def test_per_day_amounts_are_not_prorated_and_unpaid_days_use_the_part_month_daily_rate() -> None:
    result = calc.compute(
        snap(
            days={"calendar": 28, "employed": 14, "working_month": 20, "working_employed": 10},
            components=[comp("MEAL", "earning", "per_day", amount="100")],
            inputs={"unpaid_leave_days": "2"},
        )
    )
    assert amounts(result)["MEAL"] == D("800.00")  # 8 payable days of the 10 worked
    assert amounts(result)["UNPAID_LEAVE"] == D(
        "4000.00"
    )  # 2 x (40000 x 14/28 = 20000) / 10 working days employed


def test_a_joiner_with_every_working_day_unpaid_never_goes_below_zero_for_basic() -> None:
    # Joined on the 21st of a 30-day month: 10 days employed, 8 of the month's 22 working days.
    days = {"calendar": 30, "employed": 10, "working_month": 22, "working_employed": 8}
    result = calc.compute(snap(days=days, inputs={"unpaid_leave_days": "8"}))
    assert amounts(result)["BASIC"] == D("13333.33")
    assert amounts(result)["UNPAID_LEAVE"] == D("13333.33")  # the whole pro-rata basic, no more
    assert result.net == D("0.00")
    assert "negative_net" not in result.warnings
    absent = calc.compute(
        snap(
            days=days,
            components=[comp("ABSENT", "deduction", "per_absent_day")],
            inputs={"absent_days": "8"},
        )
    )
    assert absent.net == D("0.00")


def test_adjustments_add_earnings_and_deductions() -> None:
    result = calc.compute(
        snap(
            adjustments=[
                {
                    "kind": "earning",
                    "code": "BONUS",
                    "label": "Eid bonus",
                    "amount": "5000",
                    "note": "x",
                },
                {
                    "kind": "deduction",
                    "code": None,
                    "label": "Advance",
                    "amount": "1000",
                    "note": "",
                },
            ]
        )
    )
    assert amounts(result)["BONUS"] == D("5000.00") and amounts(result)["ADJUSTMENT"] == D(
        "1000.00"
    )
    assert result.gross == D("45000.00") and result.net == D("44000.00")
    assert next(i.basis for i in result.items if i.code == "BONUS") == "Adjustment: x"
    assert [i.kind for i in result.items] == ["earning", "earning", "deduction"]  # earnings first


def test_a_negative_net_is_flagged() -> None:
    result = calc.compute(
        snap(
            adjustments=[
                {"kind": "deduction", "code": None, "label": "Loan", "amount": "50000", "note": ""}
            ]
        )
    )
    assert result.net == D("-10000.00") and "negative_net" in result.warnings


def test_zero_working_days_in_a_month_do_not_divide_by_zero() -> None:
    result = calc.compute(
        snap(
            days={"calendar": 28, "employed": 28, "working_month": 0, "working_employed": 0},
            inputs={"unpaid_leave_days": "2"},
        )
    )
    assert result.net == D("40000.00") and result.unpaid_days == 0


# --- runs from the database --------------------------------------------------------------------


def test_a_run_calculates_every_employee_from_their_salary(pw: PayWorld) -> None:
    run = pw.new_run()
    assert run.status == "calculated" and run.employee_count == 5 and run.currency == "BDT"
    assert pw.items(run, "dina") == {
        "BASIC": D("40000.00"),
        "HRA": D("20000.00"),
        "MED": D("1500.00"),
        "CONV": D("1000.00"),
        "PF": D("4000.00"),
    }
    line = pw.line(run, "dina")
    assert (line.gross, line.deductions, line.net) == (D("62500"), D("4000"), D("58500"))
    assert (line.calendar_days, line.employed_days, line.working_days) == (28, 28, 20)
    assert run.total_net == sum(row.net for row in RunLine.objects.filter(run=run))
    assert run.period.status == "calculated" and not run.stale


def test_a_joiner_and_a_leaver_are_paid_pro_rata(pw: PayWorld) -> None:
    from orgflow.modules.people.models import Employee

    Employee.objects.filter(pk=pw.emp("fin").pk).update(joined_on=dt.date(2031, 2, 15))
    Employee.objects.filter(pk=pw.emp("bob").pk).update(
        status="inactive", left_on=dt.date(2031, 2, 10)
    )
    run = pw.new_run()
    fin = pw.line(run, "fin")
    assert (fin.employed_days, fin.working_days) == (14, 10)
    assert pw.items(run, "fin") == {
        "BASIC": D("10000.00"),
        "HRA": D("5000.00"),
        "MED": D("750.00"),
        "CONV": D("500.00"),
        "PF": D("1000.00"),
    }
    assert fin.net == D("15250.00")
    bob = pw.line(run, "bob")
    assert (bob.employed_days, bob.working_days) == (10, 6)  # 1-10 February; 6 working days
    assert pw.items(run, "bob") == {
        "BASIC": D("10714.29"),
        "HRA": D("5357.14"),
        "MED": D("535.71"),
        "CONV": D("357.14"),
        "PF": D("1071.43"),
    }
    # Someone who left before the month, and someone who joins after it, are not in the run.
    Employee.objects.filter(pk=pw.emp("alice").pk).update(joined_on=dt.date(2031, 3, 1))
    Employee.objects.filter(pk=pw.emp("carol").pk).update(
        status="inactive", left_on=dt.date(2031, 1, 31)
    )
    again = runs.calculate_now(run.pk)
    assert again.employee_count == 3
    assert not RunLine.objects.filter(
        run=run, employee__in=[pw.emp("alice"), pw.emp("carol")]
    ).exists()


def test_the_salary_in_force_on_the_last_day_of_employment_applies(pw: PayWorld) -> None:
    from orgflow.modules.payroll import config

    config.assign_salary(
        pw.emp("dina").pk,
        {"structure_id": str(pw.structure.pk), "basic": "50000", "effective_from": "2031-02-20"},
    )
    assert pw.line(pw.new_run(), "dina").items.get(code="BASIC").amount == D("50000.00")
    # The new salary ended the earlier record the day before (history does not overlap).
    from orgflow.modules.payroll.models import EmployeeSalary

    first, second = EmployeeSalary.objects.filter(employee=pw.emp("dina")).order_by(
        "effective_from"
    )
    assert first.effective_to == dt.date(2031, 2, 19) and second.effective_to is None


def test_a_person_without_a_salary_is_skipped_and_listed(pw: PayWorld) -> None:
    from orgflow.modules.people import interface as people

    stranger = people.create_employee(
        {
            "employee_code": "E99",
            "first_name": "Zed",
            "department_id": pw.lw.w.departments["HR"].pk,
            "branch_id": pw.lw.w.branches["HQ"].pk,
        }
    )
    run = pw.new_run()
    assert run.employee_count == 5
    assert {"employee_id": str(stranger.pk), "code": "E99", "reason": "no_salary"} in run.snapshot[
        "skipped"
    ]


def test_a_structure_line_or_an_employee_override_replaces_the_components_default(
    pw: PayWorld,
) -> None:
    from orgflow.modules.payroll import config

    config.update_structure(
        pw.structure.pk,
        {
            "lines": [
                {"component_id": str(pw.components["MED"].pk), "amount": "2000"},
                {"component_id": str(pw.components["HRA"].pk)},
            ]
        },
    )
    config.assign_salary(
        pw.emp("carol").pk,
        {
            "structure_id": str(pw.structure.pk),
            "basic": "60000",
            "effective_from": "2031-01-01",
            "overrides": [
                {"component_id": str(pw.components["MED"].pk), "amount": "3000"},
                {
                    "component_id": str(pw.components["CONV"].pk),
                    "amount": "400",
                },  # not in structure
            ],
        },
    )
    run = pw.new_run()
    assert pw.items(run, "dina")["MED"] == D("2000.00") and "CONV" not in pw.items(run, "dina")
    carol = pw.items(run, "carol")
    assert carol["MED"] == D("3000.00") and carol["CONV"] == D("400.00")
    assert carol["HRA"] == D("30000.00")


def test_an_inactive_component_is_not_paid(pw: PayWorld) -> None:
    from orgflow.modules.payroll import config

    config.update_component(pw.components["CONV"].pk, {"is_active": False})
    assert "CONV" not in pw.items(pw.new_run(), "dina")


def test_the_calculation_of_a_component_in_use_cannot_change(pw: PayWorld) -> None:
    from orgflow.common.errors import DependencyViolation
    from orgflow.modules.payroll import config

    with pytest.raises(DependencyViolation):
        config.update_component(pw.components["MED"].pk, {"calculation": "percent_of_basic"})
    # Other settings of a used component still change, and an unused one may change calculation.
    config.update_component(pw.components["MED"].pk, {"name": "Medical allowance"})
    spare = config.create_component(
        {"code": "SPARE", "name": "Spare", "kind": "earning", "calculation": "fixed"}
    )
    updated = config.update_component(spare.pk, {"calculation": "percent_of_basic"})
    assert updated.calculation == "percent_of_basic"


def test_per_unpaid_and_per_absent_day_components_must_be_deductions(pw: PayWorld) -> None:
    from orgflow.modules.payroll import config

    for calculation in ("per_unpaid_day", "per_absent_day"):
        with pytest.raises(ValidationFailed):
            config.create_component(
                {"code": "BAD", "name": "Bad", "kind": "earning", "calculation": calculation}
            )
    with pytest.raises(ValidationFailed):
        config.update_component(pw.components["UNPAID"].pk, {"kind": "earning"})
    spare = config.create_component(
        {"code": "SPARE", "name": "Spare", "kind": "earning", "calculation": "fixed"}
    )
    with pytest.raises(ValidationFailed):
        config.update_component(spare.pk, {"calculation": "per_absent_day"})


# --- the snapshot (BR-54) and immutability (BR-55) --------------------------------------------


def test_a_run_can_be_recomputed_from_its_snapshot_alone(pw: PayWorld) -> None:
    run = pw.new_run()
    again = runs.lines_from_snapshot(run.snapshot)
    for line in RunLine.objects.filter(run=run):
        result = again[str(line.employee_id)]
        assert (result.gross, result.deductions, result.net) == (
            line.gross,
            line.deductions,
            line.net,
        )
    snapshot = run.snapshot["employees"][str(pw.emp("dina").pk)]
    assert snapshot["basic"] == "40000.00" and snapshot["structure"] == "Standard"
    assert {c["code"] for c in snapshot["components"]} >= {"HRA", "PF"}
    assert run.snapshot["calendar"]["working_days"] == 20


def test_changing_structures_and_salaries_after_finalizing_never_changes_the_payslip(
    pw: PayWorld,
) -> None:
    from orgflow.modules.payroll import config, payslips
    from orgflow.modules.payroll.errors import RunFinalized

    run = pw.new_run()
    runs.finalize_run(run.pk)
    line = pw.line(PayrollRun.objects.get(pk=run.pk), "dina")
    before = (line.gross, line.net, payslips.render_pdf(line))
    config.update_component(pw.components["HRA"].pk, {"default_percent": "90"})
    config.update_structure(pw.structure.pk, {"lines": []})
    config.assign_salary(
        pw.emp("dina").pk,
        {"structure_id": str(pw.structure.pk), "basic": "99999", "effective_from": "2031-03-01"},
    )
    fresh = RunLine.objects.select_related("run__period", "employee").get(pk=line.pk)
    assert (fresh.gross, fresh.net, payslips.render_pdf(fresh)) == before
    assert PayrollRun.objects.get(pk=run.pk).stale is False  # a final run is never marked stale
    with pytest.raises(RunFinalized):
        runs.calculate_now(run.pk)
    # The next month pays with the new rules.
    march = pw.new_run(2031, 3)
    assert pw.items(march, "dina")["BASIC"] == D("99999.00")


def test_a_finalized_run_refuses_every_change(pw: PayWorld) -> None:
    from orgflow.modules.payroll import inputs
    from orgflow.modules.payroll.errors import RunFinalized

    run = pw.new_run()
    runs.finalize_run(run.pk)
    with pytest.raises(RunFinalized):
        runs.discard_run(run.pk)
    with pytest.raises(RunFinalized):
        runs.add_adjustment(
            run.pk,
            {"employee_id": str(pw.emp("dina").pk), "kind": "earning", "label": "x", "amount": "1"},
        )
    with pytest.raises(RunFinalized):
        runs.finalize_run(run.pk)
    with pytest.raises(RunFinalized):
        inputs.save_manual(
            run.period,
            [{"employee_id": str(pw.emp("dina").pk), "absent_days": "1"}],
            allowed=lambda e: True,
        )


def test_the_database_itself_refuses_to_change_a_finalized_run(pw: PayWorld) -> None:
    from django.db import IntegrityError, transaction

    from orgflow.modules.payroll.models import RunAdjustment, RunLineItem

    run = pw.new_run()
    runs.finalize_run(run.pk)
    line = pw.line(run, "dina")
    attempts = (
        lambda: RunLine.objects.filter(pk=line.pk).update(net=D("1")),
        lambda: RunLine.objects.filter(pk=line.pk).delete(),
        lambda: RunLineItem.objects.filter(line=line).update(amount=D("1")),
        lambda: RunLineItem.objects.filter(line=line).delete(),
        lambda: RunLineItem.objects.create(line=line, code="X", name="x", kind="earning", amount=1),
        lambda: PayrollRun.objects.filter(pk=run.pk).update(total_net=D("1")),
        lambda: PayrollRun.objects.filter(pk=run.pk).update(status="draft"),
        lambda: PayrollRun.objects.filter(pk=run.pk).update(snapshot={}),
        lambda: PayrollRun.objects.filter(pk=run.pk).delete(),
        lambda: RunAdjustment.objects.create(
            run=run, employee=pw.emp("dina"), kind="earning", label="x", amount=D("1")
        ),
    )
    for attempt in attempts:
        with pytest.raises(IntegrityError, match="finalized"), transaction.atomic():
            attempt()
    # Recording who published and when stays possible.
    PayrollRun.objects.filter(pk=run.pk).update(published_by=pw.user("bob"))


def test_a_correction_is_an_adjustment_in_a_later_run(pw: PayWorld) -> None:
    february = pw.new_run()
    runs.finalize_run(february.pk)
    march = runs.create_run(2031, 3)
    adjustment = runs.add_adjustment(
        march.pk,
        {
            "employee_id": str(pw.emp("dina").pk),
            "kind": "earning",
            "label": "February underpayment",
            "amount": "1250.50",
            "corrects_run_id": str(february.pk),
        },
    )
    assert adjustment.corrects_run_id == february.pk
    runs.calculate_now(march.pk)
    assert pw.items(march, "dina")["ADJUSTMENT"] == D("1250.50")
    assert pw.line(PayrollRun.objects.get(pk=february.pk), "dina").net == D("58500.00")
    # Only a finalized run can be corrected, and not itself.
    with pytest.raises(ValidationFailed) as refused:
        runs.add_adjustment(
            march.pk,
            {
                "employee_id": str(pw.emp("dina").pk),
                "kind": "earning",
                "label": "x",
                "amount": "1",
                "corrects_run_id": str(march.pk),
            },
        )
    assert "earlier finalized run" in refused.value.details[0]["message"]


def test_adjustments_make_a_calculated_run_stale_until_it_is_recalculated(pw: PayWorld) -> None:
    from orgflow.modules.payroll.errors import RunNotCalculated, RunStale

    run = runs.create_run(2031, 2)
    with pytest.raises(RunNotCalculated):
        runs.finalize_run(run.pk)
    runs.calculate_now(run.pk)
    adjustment = runs.add_adjustment(
        run.pk,
        {
            "employee_id": str(pw.emp("dina").pk),
            "kind": "deduction",
            "label": "Advance",
            "amount": "700",
        },
    )
    assert PayrollRun.objects.get(pk=run.pk).stale
    with pytest.raises(RunStale):
        runs.finalize_run(run.pk)
    runs.calculate_now(run.pk)
    assert pw.line(run, "dina").net == D("57800.00") and not PayrollRun.objects.get(pk=run.pk).stale
    runs.remove_adjustment(run.pk, adjustment.pk)
    assert PayrollRun.objects.get(pk=run.pk).stale
    runs.calculate_now(run.pk)
    assert pw.line(run, "dina").net == D("58500.00")
    # Changing a component or a salary also marks the run.
    from orgflow.modules.payroll import config

    config.update_component(pw.components["MED"].pk, {"default_amount": "1600"})
    assert PayrollRun.objects.get(pk=run.pk).stale


def test_a_run_needs_a_currency(pw: PayWorld) -> None:
    from orgflow.modules.organization.models import Organization

    Organization.objects.update(base_currency="")
    run = runs.create_run(2031, 2)
    with pytest.raises(ValidationFailed) as refused:
        runs.request_calculation(run.pk)
    assert refused.value.details[0]["code"] == "NO_CURRENCY"


def test_discarding_a_run_keeps_the_inputs_and_allows_a_new_run(pw: PayWorld) -> None:
    from orgflow.modules.payroll import inputs

    period = inputs.get_or_create_period(2031, 2)
    inputs.save_manual(
        period,
        [{"employee_id": str(pw.emp("dina").pk), "absent_days": "2"}],
        allowed=lambda e: True,
    )
    run = pw.new_run()
    runs.discard_run(run.pk)
    assert not PayrollRun.objects.filter(pk=run.pk).exists()
    again = pw.new_run()
    assert pw.line(again, "dina").absent_days == 2
    assert pw.items(again, "dina")["ABSENT"] == D("4000.00")


def test_one_run_per_month(pw: PayWorld) -> None:
    from orgflow.common.errors import Conflict

    runs.create_run(2031, 2)
    with pytest.raises(Conflict):
        runs.create_run(2031, 2)
    for year, month in ((1999, 1), (2031, 13), (2031, 0), ("2031", 2), (True, 2)):
        with pytest.raises(ValidationFailed):
            runs.create_run(year, month)


def test_the_run_is_for_the_month_label(pw: PayWorld) -> None:
    assert pw.new_run().period.label == FEB


def test_a_person_the_modules_found_no_attendance_for_gets_a_warning() -> None:
    days = {"calendar": 28, "employed": 28, "working_month": 20, "working_employed": 20}
    flagged = calc.compute(
        snap(
            days=days,
            inputs={"absent_days": "20", "present_days": "0"},
            sources={"absent_days": "attendance", "present_days": "attendance"},
        )
    )
    assert "no_attendance_records" in flagged.warnings
    # Somebody who really was absent some days, or an absence typed by hand, is not flagged.
    for inputs_, sources in (
        ({"absent_days": "5", "present_days": "15"}, {"absent_days": "attendance"}),
        ({"absent_days": "20", "present_days": "0"}, {"absent_days": "manual"}),
    ):
        result = calc.compute(snap(days=days, inputs=inputs_, sources=sources))
        assert "no_attendance_records" not in result.warnings
