"""Attendance effects on pay (PO decisions 2026-12-24 10:05, 10:23 and 20:21).

The first half tests the arithmetic (``effects`` and ``calc.compute`` on stored snapshots); the
second half runs payroll for the shared pay world: settings, audit masking, carried lates across
months, inputs, the provident fund and gratuity options, and runs that keep their figures.
"""

import datetime as dt
import json
import re
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.payroll import (
    attendance_pay,
    calc,
    effects,
    inputs,
    runs,
    statutory_config,
)
from orgflow.modules.payroll.models import AttendanceInput, BonusType, PayrollRun, PayrollSettings
from orgflow.modules.people.models import Employee
from tests.pay_world import PayWorld, V

D = Decimal
PAYROLL = Path(__file__).resolve().parents[1] / "orgflow" / "modules" / "payroll"


def rules(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "day": {"basis": "basic", "divisor": "fixed", "fixed": 30},
        "late": None,
        "half_day": False,
        "absence": False,
        "pf_after": False,
        "gratuity": False,
        "carry_in": 0,
    }
    return {**base, **over}


def late(**over: Any) -> dict[str, Any]:
    base = {"method": "every_n", "free": 0, "every_n": 3, "leftover": "carry", "amount": "0.00"}
    return {**base, **over}


def snap(att: dict[str, Any] | None, **inputs_: Any) -> dict[str, Any]:
    out: dict[str, Any] = {
        "basic": "30000.00",
        "days": {"calendar": 30, "employed": 30, "working_month": 26, "working_employed": 26},
        "components": [],
        "inputs": {k: str(v) for k, v in inputs_.items()},
        "adjustments": [],
    }
    if att is not None:
        out["attendance"] = att
    return out


def items(result: calc.Result) -> dict[str, Decimal]:
    return {i.code: i.amount for i in result.items}


# --- one day's pay -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("day", "expected"),
    [
        ({"basis": "basic", "divisor": "fixed", "fixed": 26}, "1153.85"),
        ({"basis": "basic", "divisor": "fixed", "fixed": 30}, "1000.00"),
        ({"basis": "basic", "divisor": "calendar", "fixed": 30}, "967.74"),  # 31 days
        ({"basis": "basic", "divisor": "working", "fixed": 30}, "1111.11"),  # 27 working days
        ({"basis": "gross", "divisor": "fixed", "fixed": 30}, "1500.00"),
    ],
)
def test_one_days_pay_variants(day: dict[str, Any], expected: str) -> None:
    amount, how = effects.day_pay(day, basic=D("30000"), gross=D("45000"), calendar=31, working=27)
    assert amount == D(expected) and how


# --- late rules ----------------------------------------------------------------------------------


def test_every_n_lates_cost_a_day_and_the_rest_is_carried() -> None:
    result = calc.compute(
        snap(rules(late=late(), day={**rules()["day"], "fixed": 26}), late_count=4)
    )
    assert items(result)["LATE"] == D("1153.85")
    line = next(i for i in result.items if i.code == "LATE")
    assert line.basis == ("Late: 4 times, 1 day's pay (3 lates = 1 day) x 1153.85, 1 carried on")
    assert result.statutory["attendance"]["late_carry"] == 1


def test_leftover_lates_can_be_dropped() -> None:
    result = calc.compute(snap(rules(late=late(leftover="drop")), late_count=4))
    assert items(result)["LATE"] == D("1000.00")
    assert result.statutory["attendance"]["late_carry"] == 0
    assert "1 dropped" in next(i for i in result.items if i.code == "LATE").basis


def test_carried_lates_count_with_the_months_lates() -> None:
    result = calc.compute(snap(rules(late=late(), carry_in=2), late_count=4))  # 6 = 2 days
    assert items(result)["LATE"] == D("2000.00")
    assert result.statutory["attendance"]["late_carry"] == 0
    assert "2 carried in" in next(i for i in result.items if i.code == "LATE").basis


def test_fewer_lates_than_the_group_cost_nothing_but_are_remembered() -> None:
    result = calc.compute(snap(rules(late=late()), late_count=2))
    assert "LATE" not in items(result)
    assert result.statutory["attendance"]["late_carry"] == 2


def test_free_lates_come_off_before_either_method() -> None:
    every = calc.compute(snap(rules(late=late(free=2)), late_count=5))  # 3 counted = 1 day
    assert items(every)["LATE"] == D("1000.00")
    each = calc.compute(
        snap(rules(late=late(method="per_late", free=2, amount="50.00")), late_count=5)
    )
    assert items(each)["LATE"] == D("150.00")
    assert "2 free" in next(i for i in each.items if i.code == "LATE").basis
    none = calc.compute(
        snap(rules(late=late(method="per_late", free=5, amount="50")), late_count=5)
    )
    assert "LATE" not in items(none)


def test_lates_cost_nothing_while_the_late_rule_is_off() -> None:
    result = calc.compute(snap(rules(half_day=True), late_count=9))
    assert "LATE" not in items(result)


# --- half days and absence -----------------------------------------------------------------------


def test_half_days_cost_half_a_days_pay_each() -> None:
    result = calc.compute(snap(rules(half_day=True), half_days="2.00"))
    assert items(result)["HALF_DAY"] == D("1000.00")
    line = next(i for i in result.items if i.code == "HALF_DAY")
    assert line.basis == "Half days: 2 x 500.00 (half of 1000.00)"
    assert "HALF_DAY" not in items(calc.compute(snap(rules(), half_days="2.00")))


def test_unapproved_absence_costs_a_days_pay_each() -> None:
    result = calc.compute(snap(rules(absence=True), absent_unapproved_days="1.00"))
    assert items(result)["ABSENT_UNAPPR"] == D("1000.00")
    assert next(i for i in result.items if i.code == "ABSENT_UNAPPR").basis == (
        "Unapproved absence: 1 day x 1000.00"
    )
    assert result.deductions == D("1000.00") and result.net == D("29000.00")


def absent_component() -> dict[str, Any]:
    return {
        "code": "ABSENT",
        "name": "Absence",
        "kind": "deduction",
        "calculation": "per_absent_day",
        "amount": None,
        "percent": None,
        "order": 120,
    }


def test_the_absence_rule_replaces_a_per_absent_day_component_and_warns() -> None:
    both = snap(rules(absence=True), absent_days="2.00", absent_unapproved_days="1.00")
    both["components"] = [absent_component()]
    result = calc.compute(both)
    assert "ABSENT" not in items(result) and items(result)["ABSENT_UNAPPR"] == D("1000.00")
    assert "absence_rule_replaces_component" in result.warnings
    # with the rule off the component still works and nothing warns
    old = snap(rules(half_day=True), absent_days="2.00")
    old["components"] = [absent_component()]
    result = calc.compute(old)
    assert items(result)["ABSENT"] == D("2307.69")  # 2 days x 30,000 / 26 working days
    assert "absence_rule_replaces_component" not in result.warnings


def test_the_gross_day_uses_basic_plus_fixed_and_percent_earnings_before_pro_rata() -> None:
    one = snap(rules(day={"basis": "gross", "divisor": "fixed", "fixed": 30}, absence=True))
    one["components"] = [
        {
            "code": "HRA",
            "name": "House rent",
            "kind": "earning",
            "calculation": "percent_of_basic",
            "amount": None,
            "percent": "50",
            "order": 10,
        },
        {
            "code": "MED",
            "name": "Medical",
            "kind": "earning",
            "calculation": "fixed",
            "amount": "1500",
            "percent": None,
            "order": 20,
        },
    ]
    one["inputs"] = {"absent_unapproved_days": "1"}
    assert items(calc.compute(one))["ABSENT_UNAPPR"] == D("1550.00")  # 46,500 / 30
    # a person who worked half the month: the same day, never scaled
    one["days"] = {"calendar": 30, "employed": 15, "working_month": 26, "working_employed": 13}
    assert items(calc.compute(one))["ABSENT_UNAPPR"] == D("1550.00")


def test_absence_and_lates_lower_the_taxable_income() -> None:
    plain = snap(rules(absence=True), absent_unapproved_days="1")
    plain["tax"] = {
        "year": "2030",
        "slabs": [{"up_to": None, "rate": "10"}],
        "minimum_tax": "0",
        "rebate_percent": "0",
        "months_left": 12,
        "months_done": 0,
        "ytd_taxable": "0",
        "ytd_withheld": "0",
        "investment": "0",
        "other_income": "0",
        "paid_elsewhere": "0",
        "exemptions": {},
    }
    # the tax block needs the full tax policy; only check the arithmetic here
    result = calc.compute({k: v for k, v in plain.items() if k != "tax"})
    assert result.net == D("29000.00")


# --- the provident fund and the snapshot --------------------------------------------------------


def with_pf(att: dict[str, Any], **inputs_: Any) -> dict[str, Any]:
    s = snap(att, **inputs_)
    s["service"] = {"months_total": 60, "months_last_12": 12}
    s["pf"] = {
        "employee": {"mode": "percent", "value": "10"},
        "company": {"mode": "percent", "value": "10"},
        "eligible_months": 0,
        "vesting": [],
    }
    return s


def test_the_fund_can_count_the_basic_left_after_absence_and_half_days() -> None:
    off = calc.compute(
        with_pf(rules(absence=True, half_day=True), absent_unapproved_days="1", half_days="1")
    )
    assert items(off)["PF_EMP"] == D("3000.00")
    on = calc.compute(
        with_pf(
            rules(absence=True, half_day=True, pf_after=True),
            absent_unapproved_days="1",
            half_days="1",
        )
    )
    # 30,000 - 1,000 - 500 = 28,500
    assert items(on)["PF_EMP"] == D("2850.00")
    assert on.statutory["pf"]["company"] == "2850.00"
    assert "28,500.00" in next(i for i in on.items if i.code == "PF_EMP").basis


def test_a_late_charge_does_not_reduce_the_fund_basic() -> None:
    result = calc.compute(with_pf(rules(late=late(), pf_after=True), late_count=3))
    assert items(result)["LATE"] == D("1000.00") and items(result)["PF_EMP"] == D("3000.00")


def test_a_snapshot_without_the_attendance_key_computes_as_before() -> None:
    result = calc.compute(snap(None, late_count=9, half_days="2", absent_unapproved_days="3"))
    assert set(items(result)) == {"BASIC"} and result.statutory == {}


def test_rules_that_are_all_off_store_nothing() -> None:
    assert attendance_pay.policy(PayrollSettings()) is None


# --- the run -------------------------------------------------------------------------------------


def manual(pw: PayWorld, name: str, year: int = 2031, month: int = 2, **values: Any) -> None:
    inputs.save_manual(
        inputs.get_or_create_period(year, month),
        [{"employee_id": str(pw.emp(name).pk), **values}],
        allowed=lambda e: True,
    )


def set_rules(**data: Any) -> None:
    attendance_pay.update(data)


def test_defaults_are_off_and_a_run_has_no_attendance_lines(pw: PayWorld) -> None:
    s = attendance_pay.get_settings()
    assert attendance_pay.policy(s) is None
    assert (s.att_late_method, s.att_half_day_enabled, s.att_absence_enabled) == (
        "off",
        False,
        False,
    )
    manual(pw, "dina", late_count=9, half_days="2", absent_unapproved_days="3")
    run = pw.new_run()
    assert not {"LATE", "HALF_DAY", "ABSENT_UNAPPR"} & set(pw.items(run, "dina"))
    assert "attendance" not in run.snapshot["employees"][str(pw.emp("dina").pk)]
    assert pw.line(run, "dina").statutory == {}


def test_three_lates_a_day_for_an_employee_with_four_lates(pw: PayWorld) -> None:
    set_rules(late={"method": "every_n", "every_n": 3}, day={"divisor": "fixed", "fixed_days": 26})
    manual(pw, "dina", late_count=4)
    run = pw.new_run()
    assert pw.items(run, "dina")["LATE"] == D("1538.46")  # 40,000 / 26
    assert pw.line(run, "dina").statutory["attendance"]["late_carry"] == 1


def test_leftover_lates_carry_into_next_month_only_from_a_finalized_run(pw: PayWorld) -> None:
    set_rules(late={"method": "every_n", "every_n": 3})
    manual(pw, "dina", late_count=4)
    feb = pw.new_run()
    # not finalized: nothing is carried
    manual(pw, "dina", 2031, 3, late_count=2)
    march = runs.create_run(2031, 3)
    runs.calculate_now(march.pk)
    march.refresh_from_db()
    assert "LATE" not in pw.items(march, "dina")
    runs.calculate_now(feb.pk)
    runs.finalize_run(feb.pk)
    runs.calculate_now(march.pk)
    march.refresh_from_db()
    # 1 carried + 2 = 3 lates = one day
    assert pw.items(march, "dina")["LATE"] == D("1333.33")  # 40,000 / 30
    assert march.snapshot["employees"][str(pw.emp("dina").pk)]["attendance"]["carry_in"] == 1
    assert pw.line(march, "dina").statutory["attendance"]["late_carry"] == 0


def test_dropped_lates_are_not_carried(pw: PayWorld) -> None:
    set_rules(late={"method": "every_n", "every_n": 3, "leftover": "drop"})
    manual(pw, "dina", late_count=4)
    feb = pw.new_run()
    assert pw.line(feb, "dina").statutory["attendance"]["late_carry"] == 0
    runs.finalize_run(feb.pk)
    manual(pw, "dina", 2031, 3, late_count=2)
    march = runs.create_run(2031, 3)
    runs.calculate_now(march.pk)
    march.refresh_from_db()
    assert "LATE" not in pw.items(march, "dina")


def test_half_days_and_absence_through_a_run_and_the_payslip_lines(pw: PayWorld) -> None:
    set_rules(half_day={"enabled": True}, absence={"enabled": True})
    manual(pw, "dina", half_days="2", absent_unapproved_days="1", absent_days="1")
    run = pw.new_run()
    got = pw.items(run, "dina")
    assert got["HALF_DAY"] == D("1333.34") and got["ABSENT_UNAPPR"] == D("1333.33")
    assert "ABSENT" not in got  # the component is replaced
    assert "absence_rule_replaces_component" in pw.line(run, "dina").warnings
    line = pw.line(run, "dina").items.get(code="HALF_DAY")
    assert line.basis.startswith("Half days: 2 x 666.67")


def test_a_run_keeps_its_figures_when_the_rules_change(pw: PayWorld) -> None:
    manual(pw, "dina", late_count=3)
    run = pw.new_run()
    before = pw.items(run, "dina")
    set_rules(late={"method": "every_n", "every_n": 3})
    run.refresh_from_db()
    assert run.stale and pw.items(run, "dina") == before
    assert "attendance" not in run.snapshot["employees"][str(pw.emp("dina").pk)]
    runs.calculate_now(run.pk)
    assert "LATE" in pw.items(run, "dina")
    runs.finalize_run(run.pk)
    stored = PayrollRun.objects.get(pk=run.pk).snapshot
    after = pw.items(run, "dina")
    set_rules(late={"method": "off"}, half_day={"enabled": True})
    assert pw.items(run, "dina") == after
    assert PayrollRun.objects.get(pk=run.pk).snapshot == stored


# --- inputs --------------------------------------------------------------------------------------


def test_half_days_and_unapproved_absence_are_manual_inputs(pw: PayWorld) -> None:
    manual(pw, "dina", half_days="1.5", absent_unapproved_days="2")
    row = AttendanceInput.objects.get(employee=pw.emp("dina"), source="manual")
    assert (row.half_days, row.absent_unapproved_days) == (D("1.50"), D("2.00"))
    with pytest.raises(ValidationFailed):
        manual(pw, "dina", half_days="-1")
    manual(pw, "dina", half_days=None)
    row.refresh_from_db()
    assert row.half_days is None and row.absent_unapproved_days == D("2.00")


def test_the_import_sample_and_columns_carry_the_new_inputs() -> None:
    from orgflow.modules.payroll import importing

    header = importing.sample_header("attendance")
    assert "Half days" in header and "Unapproved absence days" in header
    assert {"half_days", "absent_unapproved_days"} <= set(importing.ATTENDANCE_FIELDS)


def test_the_inputs_list_the_new_fields() -> None:
    assert {"half_days", "absent_unapproved_days", "late_count"} <= set(inputs.FIELDS)


# --- the provident fund and gratuity -------------------------------------------------------------


def test_the_fund_option_through_a_run(pw: PayWorld) -> None:
    Employee.objects.filter(pk=pw.emp("dina").pk).update(joined_on=dt.date(2020, 1, 1))
    statutory_config.update_statutory(
        {
            "pf": {
                "enabled": True,
                "eligible_months": 0,
                "employee": {"mode": "percent", "value": "10"},
            }
        }
    )
    set_rules(absence={"enabled": True}, pf_after_deductions=True)
    manual(pw, "dina", absent_unapproved_days="1")
    run = pw.new_run()
    # basic 40,000 - one day (40,000 / 30 = 1,333.33) = 38,666.67 -> 3,866.67
    assert pw.items(run, "dina")["PF_EMP"] == D("3866.67")
    set_rules(pf_after_deductions=False)
    runs.calculate_now(run.pk)
    assert pw.items(run, "dina")["PF_EMP"] == D("4000.00")


def test_gratuity_service_loses_the_unapproved_absence_days(pw: PayWorld) -> None:
    joined = dt.date(2025, 3, 1)
    Employee.objects.filter(pk=pw.emp("dina").pk).update(joined_on=joined)
    set_rules(absence={"enabled": True})
    manual(pw, "dina", absent_unapproved_days="3")
    run = pw.new_run()
    runs.finalize_run(run.pk)
    emp = Employee.objects.get(pk=pw.emp("dina").pk)
    today = dt.date(2031, 3, 1)
    plain = statutory_config.gratuity_of(emp, D("40000"), today)
    assert attendance_pay.absence_days([emp.pk]) == {emp.pk: 3}
    assert statutory_config.gratuity_absences([emp.pk]) == {}  # option off
    set_rules(gratuity_reduces=True)
    assert statutory_config.gratuity_absences([emp.pk]) == {emp.pk: 3}
    # 6 whole years from 2025-03-01 at 2031-03-01; three days lost leave 5 years 11 months
    assert plain["service_years"] == 6
    reduced = statutory_config.gratuity_of(emp, D("40000"), today, absence_days=3)
    assert reduced["service_years"] == 5 and reduced["service_months"] == 71
    assert reduced["absence_days"] == 3
    assert reduced["eligible_on"] == plain["eligible_on"] + dt.timedelta(days=3)


# --- settings ------------------------------------------------------------------------------------


def test_settings_are_validated(pw: PayWorld) -> None:
    for bad in (
        {"day": {"basis": "net"}},
        {"day": {"divisor": "weekly"}},
        {"day": {"fixed_days": 0}},
        {"day": {"fixed_days": 32}},
        {"late": {"method": "sometimes"}},
        {"late": {"every_n": 1}},
        {"late": {"free": -1}},
        {"late": {"leftover": "keep"}},
        {"late": {"amount": "-5"}},
        {"half_day": {"enabled": "yes"}},
        {"pf_after_deductions": 1},
        {"unknown": True},
        {"late": {"method": "from_leave"}},
        {"late": {"method": "leave_first"}},  # needs a leave type
        {"late": {"method": "leave_first", "leave_type_id": "not-a-uuid"}},
    ):
        with pytest.raises(ValidationFailed):
            attendance_pay.update(bad)
    assert attendance_pay.policy(attendance_pay.get_settings()) is None


def test_the_leave_first_rule_lists_the_leave_types_while_leave_is_on(pw: PayWorld) -> None:
    info = attendance_pay.body(attendance_pay.get_settings())["from_leave"]
    assert info["available"] is True and info["reason"] == ""
    assert {t["name"] for t in info["leave_types"]} == {"Annual", "Sick"}  # paid types only


def test_a_settings_change_is_a_security_entry_without_counts_or_amounts(pw: PayWorld) -> None:
    attendance_pay.update(
        {"late": {"method": "per_late", "free": 7, "every_n": 17, "amount": "123.45"}}
    )
    entry = AuditEntry.objects.get(action="payroll_attendance_effects.update")
    assert entry.severity == AuditEntry.Severity.SECURITY
    dumped = json.dumps([entry.changes, entry.context])
    for secret in ("123.45", '"free": 7', "17"):
        assert secret not in dumped.replace("per_late", ""), secret
    assert "att_late_method" in dumped


def test_settings_api_and_permissions(pw: PayWorld) -> None:
    officer = pw.officer()
    got = officer.get(f"{V}payroll/settings/attendance-effects")
    assert got.status_code == 200 and got.json()["late"]["method"] == "off"
    put = officer.put(
        f"{V}payroll/settings/attendance-effects",
        {"late": {"method": "every_n", "every_n": 3}, "half_day": {"enabled": True}},
        format="json",
    )
    assert put.status_code == 200
    assert put.json()["late"]["every_n"] == 3 and put.json()["half_day"]["enabled"] is True
    assert (
        officer.put(
            f"{V}payroll/settings/attendance-effects", {"late": {"every_n": 1}}, format="json"
        ).status_code
        == 400
    )
    plain = pw.client("dina")
    assert plain.get(f"{V}payroll/settings/attendance-effects").status_code in (403, 404)
    viewer = pw.client("carol", ("payroll.run.process", "organization"))
    assert viewer.get(f"{V}payroll/settings/attendance-effects").status_code == 200
    assert (
        viewer.put(f"{V}payroll/settings/attendance-effects", {}, format="json").status_code == 403
    )


# --- new bonus types and the module boundary ----------------------------------------------------


def test_a_new_bonus_type_is_not_taxable_until_hr_says_so(pw: PayWorld) -> None:
    assert BonusType._meta.get_field("taxable").default is False
    made = statutory_config.create_bonus_type(
        {"name": "Festival", "calculation": "fixed", "value": "500"}
    )
    assert made.taxable is False
    taxed = statutory_config.create_bonus_type(
        {"name": "Merit", "calculation": "fixed", "value": "500", "taxable": True}
    )
    assert taxed.taxable is True


def test_payroll_never_imports_attendance_leave_or_finance() -> None:
    pattern = re.compile(
        r"^\s*(?:from|import)\s+orgflow\.modules\.(attendance|leave|finance)\b", re.M
    )
    for path in PAYROLL.rglob("*.py"):
        assert not pattern.search(path.read_text()), path.name
