"""Statutory payroll (PO decision 2026-12-24): income tax, provident fund, gratuity, bonuses.

The first half tests the pure arithmetic (``statutory`` and ``calc.compute`` on stored snapshots);
the second half runs payroll for the shared pay world: settings, audit, runs, snapshots that keep
old runs unchanged, the fund ledger, gratuity, permissions and the payslip PDF.
"""

import datetime as dt
import json
from decimal import Decimal
from typing import Any

import pytest

from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.payroll import calc, config, defaults, runs, statutory, statutory_config
from orgflow.modules.payroll.models import PayrollRun, PayrollSettings, RunLine
from orgflow.modules.people.models import Employee
from tests.pay_world import PayWorld, V
from tests.test_payroll_payslips import published, slip_of
from tests.test_pdf import strings

D = Decimal

SLABS: list[dict[str, str | None]] = [
    {"up_to": "350000", "rate": "0"},
    {"up_to": "450000", "rate": "5"},
    {"up_to": "750000", "rate": "10"},
    {"up_to": "1150000", "rate": "15"},
    {"up_to": "1650000", "rate": "20"},
    {"up_to": None, "rate": "25"},
]


# A simple year: nothing up to 350,000, then 6% (600,000 -> 15,000 -> 1,250 a month).
SIMPLE: list[dict[str, str | None]] = [
    {"up_to": "350000", "rate": "0"},
    {"up_to": None, "rate": "6"},
]


def year(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "label": "2026-27",
        "slabs": SLABS,
        "minimum_tax": "5000",
        "rebate_percent": "15",
        "rebate_cap_percent": "3",
        "rebate_cap_amount": "1000000",
    }
    return {**base, **over}


# --- slabs ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("taxable", "tax"),
    [
        ("0", "0"),
        ("350000", "0"),  # the threshold is the first band at 0%
        ("350001", "0.05"),
        ("450000", "5000"),  # a band edge
        ("450001", "5000.10"),
        ("600000", "20000"),  # 5,000 in the 5% band and 15,000 in the 10% band
        ("750000", "35000"),
        ("1150000", "95000"),
        ("1650000", "195000"),
        ("2000000", "282500"),
    ],
)
def test_slab_tax_at_the_band_edges(taxable: str, tax: str) -> None:
    assert statutory.q2(statutory.slab_tax(SLABS, D(taxable))) == D(tax)


def test_a_single_open_band_taxes_everything() -> None:
    assert statutory.slab_tax([{"up_to": None, "rate": "10"}], D("1000")) == D("100")


def test_negative_taxable_income_is_taxed_as_zero() -> None:
    assert statutory.yearly_tax(year(), D("-5"), D(0))["tax"] == D("0.00")


# --- minimum tax and rebate ----------------------------------------------------------------------


def test_minimum_tax_applies_only_above_the_threshold() -> None:
    assert statutory.yearly_tax(year(), D("350000"), D(0))["tax"] == D("0.00")
    assert statutory.yearly_tax(year(), D("400000"), D(0))["tax"] == D("5000.00")  # 2500 < 5000
    assert statutory.yearly_tax(year(minimum_tax="0"), D("400000"), D(0))["tax"] == D("2500.00")


def test_rebate_is_a_percent_of_the_investment() -> None:
    result = statutory.yearly_tax(year(minimum_tax="0"), D("600000"), D("40000"))
    assert result == {"slab_tax": D("20000.00"), "rebate": D("6000.00"), "tax": D("14000.00")}


def test_rebate_is_capped_by_a_percent_of_taxable_income() -> None:
    # 15% of 1,000,000 = 150,000 but 3% of 600,000 = 18,000 (the tax is 20,000)
    result = statutory.yearly_tax(year(minimum_tax="0"), D("600000"), D("1000000"))
    assert result["rebate"] == D("18000.00") and result["tax"] == D("2000.00")
    tight = statutory.yearly_tax(
        year(minimum_tax="0", rebate_cap_percent="1"), D("600000"), D("1000000")
    )
    assert tight["rebate"] == D("6000.00") and tight["tax"] == D("14000.00")


def test_rebate_is_capped_by_an_amount_and_never_exceeds_the_tax() -> None:
    capped = statutory.yearly_tax(
        year(minimum_tax="0", rebate_cap_amount="2000"), D("600000"), D("1000000")
    )
    assert capped["rebate"] == D("2000.00") and capped["tax"] == D("18000.00")
    none = statutory.yearly_tax(
        year(minimum_tax="0", rebate_cap_percent=None, rebate_cap_amount=None),
        D("600000"),
        D("1000000"),
    )
    assert none["rebate"] == D("20000.00")  # 150,000 wanted, the tax is 20,000
    assert none["tax"] == D("0.00")


def test_the_minimum_tax_applies_after_the_rebate() -> None:
    assert statutory.yearly_tax(year(), D("600000"), D("1000000"))["tax"] == D("5000.00")


def test_no_rebate_without_tax_or_investment() -> None:
    assert statutory.yearly_tax(year(), D("300000"), D("50000"))["rebate"] == D("0.00")
    assert statutory.yearly_tax(year(), D("600000"), D(0))["rebate"] == D("0.00")


# --- monthly withholding -------------------------------------------------------------------------


def tax_terms(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "year": year(slabs=SIMPLE, minimum_tax="0", rebate_percent="0"),
        "investment": "0",
        "other_income": "0",
        "paid_elsewhere": "0",
        "ytd_taxable": "0",
        "ytd_withheld": "0",
        "remaining_months": 12,
    }
    return {**base, **over}


def test_the_documented_example_yearly_600000_is_1250_a_month() -> None:
    amount, basis, memory = statutory.withhold(
        tax_terms(), current=D(50000), run_rate=D(50000), one_off=D(0)
    )
    assert amount == D("1250.00")
    assert "projected yearly taxable 600,000.00 -> tax 15,000.00 / 12 months" in basis
    assert memory["yearly_tax"] == "15000.00" and memory["taxable"] == "50000.00"


def test_withholding_catches_up_over_the_remaining_months() -> None:
    # six months paid at 1,250 each: the next months continue at 1,250
    amount, _, _ = statutory.withhold(
        tax_terms(ytd_taxable="300000", ytd_withheld="7500", remaining_months=6),
        current=D(50000),
        run_rate=D(50000),
        one_off=D(0),
    )
    assert amount == D("1250.00")
    # nothing was withheld for six months: the rest is spread over the six that remain
    behind, _, _ = statutory.withhold(
        tax_terms(ytd_taxable="300000", ytd_withheld="0", remaining_months=6),
        current=D(50000),
        run_rate=D(50000),
        one_off=D(0),
    )
    assert behind == D("2500.00")


def test_a_mid_year_joiner_is_taxed_on_what_they_earn_in_the_year() -> None:
    amount, _, _ = statutory.withhold(
        tax_terms(remaining_months=8), current=D(50000), run_rate=D(50000), one_off=D(0)
    )
    # 8 x 50,000 = 400,000 -> 3,000 over 8 months
    assert amount == D("375.00")


def test_a_mid_year_salary_change_reprojects_the_rest_of_the_year() -> None:
    amount, _, memory = statutory.withhold(
        tax_terms(ytd_taxable="300000", ytd_withheld="7500", remaining_months=6),
        current=D(100000),
        run_rate=D(100000),
        one_off=D(0),
    )
    # 300,000 + 6 x 100,000 = 900,000 -> 33,000; 25,500 still to withhold over 6 months
    assert memory["yearly_tax"] == "33000.00"
    assert amount == D("4250.00")


def test_withholding_is_never_negative() -> None:
    amount, _, _ = statutory.withhold(
        tax_terms(ytd_taxable="300000", ytd_withheld="99999", remaining_months=6),
        current=D(50000),
        run_rate=D(50000),
        one_off=D(0),
    )
    assert amount == D("0.00")


def test_the_last_month_takes_what_is_left() -> None:
    amount, _, _ = statutory.withhold(
        tax_terms(ytd_taxable="550000", ytd_withheld="13000", remaining_months=1),
        current=D(50000),
        run_rate=D(0),
        one_off=D(0),
    )
    assert amount == D("2000.00")


def test_tax_paid_elsewhere_and_other_income_move_the_withholding() -> None:
    elsewhere, _, _ = statutory.withhold(
        tax_terms(paid_elsewhere="6000"), current=D(50000), run_rate=D(50000), one_off=D(0)
    )
    assert elsewhere == D("750.00")  # (15,000 - 6,000) / 12
    other, _, _ = statutory.withhold(
        tax_terms(other_income="150000"), current=D(50000), run_rate=D(50000), one_off=D(0)
    )
    assert other == D("2000.00")  # 750,000 -> 24,000 / 12


def test_one_off_income_is_added_once() -> None:
    amount, _, memory = statutory.withhold(
        tax_terms(), current=D(50000), run_rate=D(50000), one_off=D(60000)
    )
    assert memory["projected_taxable"] == "660000.00"
    assert amount == D("1550.00")  # 660,000 -> 18,600 / 12


def test_the_rebate_uses_the_declared_investment() -> None:
    amount, _, memory = statutory.withhold(
        tax_terms(year=year(slabs=SIMPLE, minimum_tax="0"), investment="40000"),
        current=D(50000),
        run_rate=D(50000),
        one_off=D(0),
    )
    assert memory["rebate"] == "6000.00" and amount == D("750.00")


# --- exemptions ----------------------------------------------------------------------------------


def test_exemption_by_yearly_amount_and_percent_of_basic() -> None:
    rule = {"amount": "120000", "percent": "50"}
    # house rent 30,000 a month: at most 10,000 (120,000 / 12) and at most 50% of basic 16,000
    assert statutory.exempt_part(D(30000), rule, D(40000), D(1)) == D("10000.00")
    assert statutory.exempt_part(D(30000), rule, D(16000), D(1)) == D("8000.00")
    assert statutory.exempt_part(D(5000), rule, D(40000), D(1)) == D("5000.00")
    assert statutory.exempt_part(D(30000), None, D(40000), D(1)) == D("0.00")
    assert statutory.exempt_part(D(30000), {"amount": "120000"}, D(40000), D("0.5")) == D("5000.00")


# --- service, provident fund, gratuity, bonuses --------------------------------------------------


def test_service_months_are_whole_months() -> None:
    feb = (dt.date(2031, 2, 1), dt.date(2031, 2, 28))
    assert statutory.service_of(dt.date(2031, 2, 1), None, *feb)["months_total"] == 1
    assert statutory.service_of(dt.date(2031, 2, 2), None, *feb)["months_total"] == 0
    assert statutory.service_of(dt.date(2030, 2, 1), None, *feb)["months_total"] == 13
    assert statutory.service_of(None, None, *feb) == {"months_total": None, "months_last_12": None}
    # a leaver counts to the leaving day
    left = statutory.service_of(dt.date(2030, 2, 1), dt.date(2030, 12, 31), *feb)
    assert left["months_total"] == 11


def test_months_in_the_last_twelve_are_capped_and_start_at_joining() -> None:
    feb = (dt.date(2031, 2, 1), dt.date(2031, 2, 28))
    assert statutory.service_of(dt.date(2020, 1, 1), None, *feb)["months_last_12"] == 12
    assert statutory.service_of(dt.date(2030, 9, 1), None, *feb)["months_last_12"] == 6
    dec = (dt.date(2030, 12, 1), dt.date(2030, 12, 31))
    assert statutory.service_of(dt.date(2020, 1, 1), None, *dec)["months_last_12"] == 12


def fund(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "employee": {"mode": "percent", "value": "10"},
        "company": {"mode": "percent", "value": "10"},
        "eligible_months": 12,
        "vesting": [
            {"years": 3, "percent": "50"},
            {"years": 5, "percent": "75"},
            {"years": 10, "percent": "100"},
        ],
    }
    return {**base, **over}


def contribution(pf: dict[str, Any], months: int | None, **over: Any) -> dict[str, Any]:
    args: dict[str, Any] = {
        "basic": D(40000),
        "scaled_basic": D(40000),
        "share": D(1),
        **over,
    }
    return statutory.provident_fund(pf, {"months_total": months}, **args)


def test_the_fund_is_waited_for_by_whole_months_of_service() -> None:
    assert contribution(fund(), 11)["waiting"] is True
    assert contribution(fund(), 12)["waiting"] is False
    assert contribution(fund(), None) == {"waiting": True, "unknown_date": True}
    assert contribution(fund(eligible_months=0), None)["waiting"] is False


def test_fund_contributions_by_percent_and_fixed() -> None:
    result = contribution(fund(), 24)
    assert result["employee"] == D("4000.00") and result["company"] == D("4000.00")
    mixed = contribution(
        fund(
            employee={"mode": "fixed", "value": "1500"}, company={"mode": "fixed", "value": "900"}
        ),
        24,
    )
    assert mixed["employee"] == D("1500.00") and mixed["company"] == D("900.00")
    half = contribution(fund(), 24, scaled_basic=D(20000), share=D("0.5"))
    assert half["employee"] == D("2000.00")
    part = contribution(
        fund(employee={"mode": "fixed", "value": "1500"}), 24, scaled_basic=D(20000), share=D("0.5")
    )
    assert part["employee"] == D("750.00")


@pytest.mark.parametrize(
    ("months", "percent"),
    [
        (0, "0"),
        (35, "0"),
        (36, "50"),
        (59, "50"),
        (60, "75"),
        (119, "75"),
        (120, "100"),
        (400, "100"),
    ],
)
def test_vesting_steps(months: int, percent: str) -> None:
    assert statutory.vested_percent(fund()["vesting"], months) == D(percent)


def test_everything_is_vested_without_a_schedule() -> None:
    assert statutory.vested_percent([], 1) == D(100)
    assert statutory.vested_percent(fund()["vesting"], None) == D(0)


def test_bonus_by_percent_of_basic_gross_and_fixed() -> None:
    svc = {"months_total": 40, "months_last_12": 12}
    basic = {"calculation": "percent_of_basic", "value": "100", "pro_rata": False}
    assert statutory.bonus_amount(basic, svc, basic=D(40000), gross=D(62500)) == (
        D("40000.00"),
        "100% of basic 40,000.00",
    )
    gross = {"calculation": "percent_of_gross", "value": "10", "pro_rata": False}
    assert statutory.bonus_amount(gross, svc, basic=D(40000), gross=D(62500))[0] == D("6250.00")
    fixed = {"calculation": "fixed", "value": "5000", "pro_rata": False}
    assert statutory.bonus_amount(fixed, svc, basic=D(40000), gross=D(62500))[0] == D("5000.00")


def test_bonus_eligibility_and_pro_rata() -> None:
    bonus = {
        "calculation": "percent_of_basic",
        "value": "100",
        "eligible_after_months": 3,
        "pro_rata": True,
    }
    args = {"basic": D(40000), "gross": D(0)}
    assert (
        statutory.bonus_amount(bonus, {"months_total": 2, "months_last_12": 2}, **args) == "waiting"
    )
    three = statutory.bonus_amount(bonus, {"months_total": 3, "months_last_12": 3}, **args)
    assert three[0] == D("10000.00") and three[1].endswith("x 3/12 months")
    year_in = statutory.bonus_amount(bonus, {"months_total": 90, "months_last_12": 12}, **args)
    assert year_in[0] == D("40000.00")
    assert statutory.bonus_amount(
        bonus, {"months_total": None, "months_last_12": None}, **args
    ) == ("no_joining_date")
    plain = {**bonus, "eligible_after_months": 0, "pro_rata": False}
    assert statutory.bonus_amount(plain, {"months_total": None}, **args)[0] == D("40000.00")


@pytest.mark.parametrize(
    ("months", "entitled", "amount"),
    [
        (0, False, "0"),
        (59, False, "0"),  # four years and eleven months
        (60, True, "200000"),  # five completed years: 5 x 40,000
        (71, True, "200000"),  # the sixth year is not complete
        (72, True, "240000"),
    ],
)
def test_gratuity_at_the_boundaries(months: int, entitled: bool, amount: str) -> None:
    result = statutory.gratuity({"months_per_year": "1", "min_years": 5}, months, D(40000))
    assert result["entitled"] is entitled and result["amount"] == D(amount)


def test_gratuity_follows_the_months_per_year_and_needs_a_joining_date() -> None:
    half = statutory.gratuity({"months_per_year": "0.5", "min_years": 1}, 24, D(40000))
    assert half["amount"] == D("40000.00")
    assert (
        statutory.gratuity({"months_per_year": "1", "min_years": 0}, 11, D(40000))["entitled"]
        is False
    )
    unknown = statutory.gratuity({"months_per_year": "1", "min_years": 5}, None, D(40000))
    assert unknown["entitled"] is False and unknown["service_years"] is None
    assert (
        statutory.gratuity({"months_per_year": "1", "min_years": 5}, 80, None)["entitled"] is False
    )


# --- calc.compute with statutory snapshots -------------------------------------------------------


def snap(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "basic": "40000.00",
        "days": {"calendar": 28, "employed": 28, "working_month": 20, "working_employed": 20},
        "components": [
            {
                "code": "HRA",
                "name": "House rent",
                "kind": "earning",
                "calculation": "percent_of_basic",
                "amount": None,
                "percent": "50",
                "order": 10,
                "taxable": True,
            },
            {
                "code": "MED",
                "name": "Medical",
                "kind": "earning",
                "calculation": "fixed",
                "amount": "1500",
                "percent": None,
                "order": 20,
                "taxable": False,
            },
        ],
        "inputs": {},
        "adjustments": [],
        "service": {"months_total": 40, "months_last_12": 12},
    }
    return {**base, **over}


def items(result: calc.Result) -> dict[str, Decimal]:
    return {i.code: i.amount for i in result.items}


def test_a_snapshot_without_statutory_keys_computes_as_before() -> None:
    result = calc.compute(snap())
    assert set(items(result)) == {"BASIC", "HRA", "MED"}
    assert result.info == [] and result.statutory == {}
    assert result.gross == D("61500.00")


def test_income_tax_counts_basic_and_taxable_components_only() -> None:
    result = calc.compute(snap(tax=tax_terms(remaining_months=12)))
    # taxable = basic 40,000 + house rent 20,000; the medical allowance is not taxable
    assert result.statutory["tax"]["taxable"] == "60000.00"
    # 60,000 now and 11 x 60,000 later = 720,000 -> 22,200 / 12
    assert items(result)["INCOME_TAX"] == D("1850.00")
    tax_item = next(i for i in result.items if i.code == "INCOME_TAX")
    assert tax_item.kind == "deduction" and "Tax year 2026-27" in tax_item.basis
    assert result.net == result.gross - result.deductions


def test_an_exempt_part_of_a_taxable_component_is_left_out() -> None:
    terms = tax_terms(
        remaining_months=12, exemptions={"HRA": {"amount": "120000", "percent": None}}
    )
    result = calc.compute(snap(tax=terms))
    assert result.statutory["tax"]["taxable"] == "50000.00"  # 10,000 of the 20,000 is exempt


def test_unpaid_leave_lowers_the_taxable_income_of_the_month() -> None:
    terms = tax_terms(remaining_months=12)
    plain_result = calc.compute(snap(tax=terms))
    unpaid = calc.compute(snap(tax=terms, inputs={"unpaid_leave_days": "2"}))
    assert unpaid.statutory["tax"]["taxable"] == "56000.00"  # 2 days at 2,000 a day = 4,000
    assert D(unpaid.statutory["tax"]["taxable"]) < D(plain_result.statutory["tax"]["taxable"])


def test_overtime_bonuses_and_adjustments_are_one_off_income() -> None:
    s = snap(
        tax=tax_terms(remaining_months=12),
        bonuses=[
            {
                "name": "Eid",
                "calculation": "fixed",
                "value": "30000",
                "pro_rata": False,
                "taxable": True,
                "eligible_after_months": 0,
            },
            {
                "name": "Gift",
                "calculation": "fixed",
                "value": "9000",
                "pro_rata": False,
                "taxable": False,
                "eligible_after_months": 0,
            },
        ],
        adjustments=[
            {"code": "ADJ", "label": "Arrears", "kind": "earning", "amount": "1000", "note": ""},
            {
                "code": "ADJ",
                "label": "Refund",
                "kind": "earning",
                "amount": "700",
                "note": "",
                "taxable": False,
            },
        ],
    )
    result = calc.compute(s)
    # regular 60,000 now + 60,000 x 11 later + taxable one-offs 30,000 (bonus) + 1,000 (arrears)
    assert result.statutory["tax"]["projected_taxable"] == "751000.00"
    assert result.statutory["tax"]["taxable"] == "91000.00"


def test_tax_is_a_line_with_zero_withholding_remembered() -> None:
    result = calc.compute(snap(tax=tax_terms(remaining_months=12, ytd_withheld="999999")))
    assert "INCOME_TAX" not in items(result)
    assert result.statutory["tax"]["withheld"] == "0.00"


def test_a_part_month_joiner_is_projected_at_the_full_month_rate() -> None:
    s = snap(
        days={"calendar": 28, "employed": 14, "working_month": 20, "working_employed": 10},
        tax=tax_terms(remaining_months=6),
    )
    result = calc.compute(s)
    # this month: 20,000 basic + 10,000 rent; the five months after it at 60,000 each
    assert result.statutory["tax"]["taxable"] == "30000.00"
    assert result.statutory["tax"]["projected_taxable"] == "330000.00"


def test_a_missing_tax_year_warns_and_withholds_nothing() -> None:
    result = calc.compute(snap(tax={"missing": "no_tax_year"}))
    assert "no_tax_year" in result.warnings and "INCOME_TAX" not in items(result)


def test_the_company_part_of_the_fund_is_information_not_pay() -> None:
    result = calc.compute(snap(pf=fund()))
    assert items(result)["PF_EMP"] == D("4000.00")
    assert result.gross == D("61500.00")
    assert result.deductions == D("4000.00") and result.net == D("57500.00")
    assert [(i.code, i.amount) for i in result.info] == [("PF_CO", D("4000.00"))]
    assert "50% vested" in result.info[0].basis  # 40 months of service: the 3 year step
    assert result.statutory["pf"] == {
        "employee": "4000.00",
        "company": "4000.00",
        "vested_percent": "50",
    }
    assert result.statutory["info"][0]["name"] == "Provident fund (company)"


def test_a_person_still_waiting_for_the_fund_gets_no_lines() -> None:
    result = calc.compute(snap(pf=fund(), service={"months_total": 11, "months_last_12": 11}))
    assert "PF_EMP" not in items(result) and result.info == [] and "pf" not in result.statutory
    unknown = calc.compute(snap(pf=fund(), service={"months_total": None, "months_last_12": None}))
    assert "no_joining_date" in unknown.warnings


def test_fund_contributions_are_scaled_for_a_part_month() -> None:
    s = snap(
        pf=fund(),
        days={"calendar": 28, "employed": 14, "working_month": 20, "working_employed": 10},
    )
    assert items(calc.compute(s))["PF_EMP"] == D("2000.00")  # 10% of the 20,000 earned


def test_bonuses_add_earning_lines_with_their_basis() -> None:
    bonus = {
        "name": "Eid-ul-Fitr bonus",
        "calculation": "percent_of_basic",
        "value": "100",
        "eligible_after_months": 3,
        "pro_rata": True,
        "taxable": True,
    }
    result = calc.compute(snap(bonuses=[bonus]))
    line = next(i for i in result.items if i.code == "BONUS")
    assert line.name == "Eid-ul-Fitr bonus" and line.kind == "earning"
    assert line.amount == D("40000.00") and line.basis == "100% of basic 40,000.00 x 12/12 months"
    assert result.gross == D("101500.00")
    short = calc.compute(snap(bonuses=[bonus], service={"months_total": 2, "months_last_12": 2}))
    assert "BONUS" not in items(short)


def test_a_bonus_of_percent_of_gross_uses_the_pay_before_adjustments() -> None:
    bonus = {
        "name": "Share",
        "calculation": "percent_of_gross",
        "value": "10",
        "eligible_after_months": 0,
        "pro_rata": False,
        "taxable": False,
    }
    adj = [{"code": "ADJ", "label": "Extra", "kind": "earning", "amount": "5000", "note": ""}]
    result = calc.compute(snap(bonuses=[bonus], adjustments=adj))
    assert items(result)["BONUS"] == D("6150.00")  # 10% of 61,500, not of 66,500


# --- the run: settings, snapshots, ledger, gratuity ---------------------------------------------


def set_joined(pw: PayWorld, name: str, day: dt.date | None) -> None:
    Employee.objects.filter(pk=pw.emp(name).pk).update(joined_on=day)


def make_year(**over: Any) -> Any:
    return statutory_config.create_tax_year(
        {
            "label": "2030-31",
            "start_date": "2030-07-01",
            "end_date": "2031-06-30",
            "slabs": [{"up_to": "100000", "rate": "0"}, {"up_to": None, "rate": "10"}],
            **over,
        }
    )


def taxable_world(pw: PayWorld) -> None:
    for code in ("HRA", "MED", "CONV"):
        config.update_component(pw.components[code].pk, {"taxable": True})
    statutory_config.update_statutory({"tax_enabled": True})
    make_year()


def test_defaults_are_off_and_idempotent(pw: PayWorld) -> None:
    first = defaults.apply_defaults()
    assert first["tax_year"] and first["bonus_type"]
    s = PayrollSettings.objects.get(key="main")
    assert not (s.tax_enabled or s.pf_enabled or s.gratuity_enabled)
    again = defaults.apply_defaults()
    assert not again["tax_year"] and not again["bonus_type"]
    year_row = statutory_config.tax_years().get()
    assert year_row.label == "2026-27" and not year_row.is_active
    assert year_row.slabs[0] == {"up_to": "350000.00", "rate": "0.00"}
    eid = statutory_config.bonus_types().get()
    assert (eid.name, eid.value, eid.eligible_after_months, eid.is_active) == (
        "Eid-ul-Fitr bonus",
        D("100.00"),
        3,
        False,
    )
    assert defaults.apply_defaults(mark_earnings_taxable=True)["taxable"] == 4  # HRA MED CONV OT


def test_a_run_with_everything_off_is_unchanged(pw: PayWorld) -> None:
    defaults.apply_defaults()
    run = pw.new_run()
    assert set(pw.items(run, "dina")) == {"BASIC", "HRA", "MED", "CONV", "PF"}
    assert run.lines.get(employee=pw.emp("dina")).statutory == {}
    assert "tax" not in run.snapshot["employees"][str(pw.emp("dina").pk)]


def test_income_tax_is_withheld_from_the_taxable_components(pw: PayWorld) -> None:
    taxable_world(pw)
    run = pw.new_run()
    # Feb 2031 .. Jun 2031 = 5 months; 62,500 now and 4 x 62,500 later = 312,500 -> 21,250 / 5
    assert pw.items(run, "dina")["INCOME_TAX"] == D("4250.00")
    line = pw.line(run, "dina")
    assert line.statutory["tax"]["taxable"] == "62500.00"
    item = line.items.get(code="INCOME_TAX")
    assert item.kind == "deduction" and "projected yearly taxable 312,500.00" in item.basis
    assert line.net == line.gross - line.deductions
    stored = run.snapshot["employees"][str(pw.emp("dina").pk)]["tax"]
    assert stored["year"]["label"] == "2030-31" and stored["remaining_months"] == 5


def test_a_declaration_changes_the_withholding(pw: PayWorld) -> None:
    taxable_world(pw)
    year_row = statutory_config.tax_years().get()
    statutory_config.save_declaration(
        pw.emp("dina").pk, year_row.pk, {"other_income": "100000", "tax_paid_elsewhere": "1000"}
    )
    run = pw.new_run()
    # 412,500 -> 31,250; minus 1,000 paid elsewhere; / 5
    assert pw.items(run, "dina")["INCOME_TAX"] == D("6050.00")
    assert "INCOME_TAX" in pw.items(run, "carol")


def test_tax_off_or_no_active_tax_year_means_no_tax(pw: PayWorld) -> None:
    taxable_world(pw)
    statutory_config.update_tax_year(statutory_config.tax_years().get().pk, {"is_active": False})
    run = pw.new_run()
    assert "INCOME_TAX" not in pw.items(run, "dina")
    assert "no_tax_year" in pw.line(run, "dina").warnings
    statutory_config.update_statutory({"tax_enabled": False})
    runs.calculate_now(run.pk)
    assert "no_tax_year" not in pw.line(run, "dina").warnings


def test_withholding_follows_the_finalized_months_of_the_tax_year(pw: PayWorld) -> None:
    taxable_world(pw)
    february = pw.new_run()
    runs.finalize_run(february.pk)
    march = pw.new_run(2031, 3)
    # 62,500 taxable and 4,250 withheld in February; 4 months remain: still 4,250 a month
    assert pw.items(march, "dina")["INCOME_TAX"] == D("4250.00")
    line = pw.line(march, "dina")
    assert line.statutory["tax"]["projected_taxable"] == "312500.00"
    assert march.snapshot["employees"][str(pw.emp("dina").pk)]["tax"]["ytd_withheld"] == "4250.00"


def test_only_finalized_months_of_the_same_tax_year_count(pw: PayWorld) -> None:
    taxable_world(pw)
    pw.new_run()  # calculated, not finalized
    march = pw.new_run(2031, 3)
    terms = march.snapshot["employees"][str(pw.emp("dina").pk)]["tax"]
    assert terms["ytd_taxable"] == "0" and terms["ytd_withheld"] == "0"


def test_an_exemption_is_resolved_by_component_code(pw: PayWorld) -> None:
    taxable_world(pw)
    statutory_config.update_tax_year(
        statutory_config.tax_years().get().pk,
        {"exemptions": [{"component_id": str(pw.components["HRA"].pk), "amount": "120000"}]},
    )
    run = pw.new_run()
    # 10,000 of the 20,000 house rent is exempt: 52,500 a month -> 262,500 -> 16,250 / 5
    assert pw.items(run, "dina")["INCOME_TAX"] == D("3250.00")


def test_old_runs_keep_their_figures_until_calculated_again(pw: PayWorld) -> None:
    run = pw.new_run()
    before = pw.items(run, "dina")
    taxable_world(pw)
    statutory_config.update_statutory({"pf": {"enabled": True}})
    run.refresh_from_db()
    assert run.stale and pw.items(run, "dina") == before
    assert "tax" not in run.snapshot["employees"][str(pw.emp("dina").pk)]
    runs.calculate_now(run.pk)
    assert "INCOME_TAX" in pw.items(run, "dina")


def test_a_finalized_run_never_changes_when_settings_do(pw: PayWorld) -> None:
    taxable_world(pw)
    run = pw.new_run()
    runs.finalize_run(run.pk)
    before = pw.items(run, "dina")
    stored = PayrollRun.objects.get(pk=run.pk).snapshot
    statutory_config.update_tax_year(
        statutory_config.tax_years().get().pk, {"minimum_tax": "99999"}
    )
    statutory_config.update_statutory({"tax_enabled": False})
    assert pw.items(run, "dina") == before
    assert PayrollRun.objects.get(pk=run.pk).snapshot == stored


def test_the_provident_fund_ledger_and_the_information_line(pw: PayWorld) -> None:
    set_joined(pw, "dina", dt.date(2029, 6, 1))  # 21 whole months at the end of February 2031
    set_joined(pw, "carol", dt.date(2030, 12, 1))  # 3 months: not in the fund yet
    statutory_config.update_statutory(
        {
            "pf": {
                "enabled": True,
                "employee": {"mode": "percent", "value": "10"},
                "company": {"mode": "fixed", "value": "2500"},
                "eligible_months": 12,
            }
        }
    )
    run = pw.new_run()
    dina = pw.line(run, "dina")
    assert pw.items(run, "dina")["PF_EMP"] == D("4000.00")
    assert dina.statutory["pf"]["company"] == "2500.00"
    assert dina.statutory["info"][0]["name"] == "Provident fund (company)"
    assert "PF_EMP" not in pw.items(run, "carol")
    # the company part is not pay: gross and net exclude it
    assert dina.gross == D("62500.00") and dina.net == dina.gross - dina.deductions
    runs.finalize_run(run.pk)
    ledger = statutory_config.pf_ledger(pw.emp("dina"), dt.date(2031, 3, 3))
    assert ledger["employee_total"] == D("4000.00") and ledger["company_total"] == D("2500.00")
    assert ledger["balance"] == D("6500.00") and ledger["vested_percent"] == D("0")
    assert ledger["payable_now"] == D("4000.00")
    assert [e["month"] for e in ledger["entries"]] == ["2031-02"]


def test_the_ledger_is_read_by_the_owner_of_the_record_and_payroll_only(pw: PayWorld) -> None:
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    statutory_config.update_statutory({"pf": {"enabled": True, "eligible_months": 0}})
    run = pw.new_run()
    runs.finalize_run(run.pk)
    path = f"{V}payroll/employees/{pw.emp('dina').pk}/pf-ledger"
    own = pw.client("dina").get(path)
    assert own.status_code == 200
    body = own.json()
    assert body["employee_total"] == "4000.00" and body["vested_percent"] == "100"
    assert body["entries"][0]["month"] == "2031-02"
    assert pw.client("carol").get(path).status_code == 404  # a colleague
    assert pw.officer("bob").get(path).status_code == 200  # payroll.run.view, organization
    assert pw.client("alice", ("payroll.report.view", "organization")).get(path).status_code == 404


def test_gratuity_accrual(pw: PayWorld) -> None:
    set_joined(pw, "dina", dt.date(2025, 1, 1))  # 6 completed years at 2031-03-03
    set_joined(pw, "carol", dt.date(2027, 1, 1))  # 4 years
    statutory_config.update_statutory({"gratuity": {"enabled": True}})
    officer = pw.officer("bob")
    mine = officer.get(f"{V}payroll/employees/{pw.emp('dina').pk}/gratuity").json()
    assert mine["entitled"] is True and mine["service_years"] == 6
    assert mine["amount"] == "240000.00" and mine["basic"] == "40000.00"
    other = officer.get(f"{V}payroll/employees/{pw.emp('carol').pk}/gratuity").json()
    assert other["entitled"] is False and other["amount"] == "0.00"
    assert other["eligible_on"] == "2032-01-01"
    listed = officer.get(f"{V}payroll/gratuity?q=Dina").json()
    assert listed["results"][0]["gratuity"]["amount"] == "240000.00"


def test_a_bonus_run_pays_each_eligible_person_with_a_basis(pw: PayWorld) -> None:
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    set_joined(pw, "carol", dt.date(2031, 1, 1))  # 2 months: not eligible after 3
    eid = statutory_config.create_bonus_type(
        {
            "name": "Eid-ul-Fitr bonus",
            "calculation": "percent_of_basic",
            "value": "100",
            "eligible_after_months": 3,
            "pro_rata": True,
        }
    )
    run = runs.create_run(2031, 2)
    runs.request_calculation(run.pk, bonus_type_ids=[str(eid.pk)])
    run = PayrollRun.objects.get(pk=run.pk)
    assert run.bonus_type_ids == [str(eid.pk)]
    dina = pw.line(run, "dina").items.get(code="BONUS")
    assert dina.amount == D("40000.00") and dina.name == "Eid-ul-Fitr bonus"
    assert dina.basis == "100% of basic 40,000.00 x 12/12 months"
    assert "BONUS" not in pw.items(run, "carol")
    # calculating again without a list keeps the choice; an empty list clears it
    runs.request_calculation(run.pk)
    assert "BONUS" in pw.items(run, "dina")
    runs.request_calculation(run.pk, bonus_type_ids=[])
    assert "BONUS" not in pw.items(run, "dina")


def test_only_active_bonus_types_can_be_chosen(pw: PayWorld) -> None:
    gone = statutory_config.create_bonus_type(
        {"name": "Old", "calculation": "fixed", "value": "10", "is_active": False}
    )
    run = runs.create_run(2031, 2)
    from orgflow.common.errors import ValidationFailed

    with pytest.raises(ValidationFailed):
        runs.request_calculation(run.pk, bonus_type_ids=[str(gone.pk)])
    with pytest.raises(ValidationFailed):
        runs.request_calculation(run.pk, bonus_type_ids=["not-an-id"])


def test_a_bonus_type_used_by_a_run_cannot_be_deleted(pw: PayWorld) -> None:
    from orgflow.common.errors import DependencyViolation

    bonus = statutory_config.create_bonus_type(
        {"name": "Festival", "calculation": "fixed", "value": "100", "pro_rata": False}
    )
    run = runs.create_run(2031, 2)
    runs.request_calculation(run.pk, bonus_type_ids=[str(bonus.pk)])
    with pytest.raises(DependencyViolation):
        statutory_config.delete_bonus_type(bonus.pk)


def test_the_taxable_bonus_raises_the_tax_of_the_month(pw: PayWorld) -> None:
    taxable_world(pw)
    plain_run = pw.new_run()
    bonus = statutory_config.create_bonus_type(
        {
            "name": "Festival",
            "calculation": "fixed",
            "value": "50000",
            "pro_rata": False,
            "taxable": True,  # a new bonus type is not taxable unless HR says so
        }
    )
    runs.request_calculation(plain_run.pk, bonus_type_ids=[str(bonus.pk)])
    assert pw.items(plain_run, "dina")["BONUS"] == D("50000.00")
    # 312,500 + 50,000 = 362,500 -> 26,250 / 5
    assert pw.items(plain_run, "dina")["INCOME_TAX"] == D("5250.00")


# --- validation, audit, permissions -------------------------------------------------------------


def test_tax_year_validation(pw: PayWorld) -> None:
    from orgflow.common.errors import Conflict, ValidationFailed

    with pytest.raises(ValidationFailed):  # does not start on the first of a month
        make_year(label="x", start_date="2030-07-02")
    with pytest.raises(ValidationFailed):  # does not end on the last day of a month
        make_year(label="x", end_date="2031-06-29")
    with pytest.raises(ValidationFailed):  # bands out of order
        make_year(label="x", slabs=[{"up_to": "5", "rate": "0"}, {"up_to": "5", "rate": "1"}])
    with pytest.raises(ValidationFailed):  # the last band must be open ended
        make_year(label="x", slabs=[{"up_to": "5", "rate": "0"}])
    with pytest.raises(ValidationFailed):  # only the last band is open
        make_year(label="x", slabs=[{"up_to": None, "rate": "0"}, {"up_to": None, "rate": "1"}])
    with pytest.raises(ValidationFailed):
        make_year(label="x", slabs=[{"up_to": "5", "rate": "101"}, {"up_to": None, "rate": "1"}])
    make_year()
    with pytest.raises(Conflict):  # one active year at a time per date
        make_year(label="other", start_date="2031-01-01", end_date="2031-12-31")
    inactive = make_year(label="spare", is_active=False)
    with pytest.raises(Conflict):
        statutory_config.update_tax_year(inactive.pk, {"is_active": True})
    make_year(label="next", start_date="2031-07-01", end_date="2032-06-30")


def test_settings_validation(pw: PayWorld) -> None:
    from orgflow.common.errors import ValidationFailed

    for bad_data in (
        {"pf": {"employee": {"mode": "other"}}},
        {"pf": {"employee": {"mode": "percent", "value": "150"}}},
        {"pf": {"vesting": [{"years": 3, "percent": "50"}, {"years": 3, "percent": "60"}]}},
        {"pf": {"eligible_months": -1}},
        {"gratuity": {"months_per_year": "13"}},
        {"tax_enabled": "yes"},
        {"unknown": 1},
    ):
        with pytest.raises(ValidationFailed):
            statutory_config.update_statutory(bad_data)
    saved = statutory_config.update_statutory(
        {"pf": {"vesting": [{"years": 5, "percent": "100"}, {"years": 2, "percent": "40"}]}}
    )
    assert [s["years"] for s in saved.pf_vesting] == [2, 5]


def test_settings_changes_are_security_entries_without_amounts(pw: PayWorld) -> None:
    statutory_config.update_statutory(
        {"pf": {"enabled": True, "employee": {"mode": "fixed", "value": "7777.77"}}}
    )
    make_year(slabs=[{"up_to": "123456", "rate": "7.55"}, {"up_to": None, "rate": "31.25"}])
    statutory_config.create_bonus_type(
        {"name": "Secret bonus", "calculation": "fixed", "value": "98765"}
    )
    statutory_config.save_declaration(
        pw.emp("dina").pk,
        statutory_config.tax_years().get().pk,
        {"investment": "55555", "note": "private words"},
    )
    entries = list(
        AuditEntry.objects.filter(
            action__in=[
                "payroll_statutory.update",
                "tax_year.create",
                "bonus_type.create",
                "tax_declaration.save",
            ]
        )
    )
    assert len(entries) == 4
    for entry in entries:
        assert entry.severity == AuditEntry.Severity.SECURITY
        dumped = json.dumps([entry.changes, entry.context])
        for secret in ("7777", "123456", "98765", "55555", "private words", "7.55", "31.25"):
            assert secret not in dumped, (entry.action, secret)


def test_statutory_routes_need_the_settings_permission(pw: PayWorld) -> None:
    officer = pw.officer("bob")
    assert officer.get(f"{V}payroll/settings/statutory").status_code == 200
    changed = officer.put(
        f"{V}payroll/settings/statutory",
        {"pf": {"enabled": True, "employee": {"mode": "percent", "value": "5"}}},
        format="json",
    )
    assert changed.status_code == 200 and changed.json()["pf"]["employee"]["value"] == "5.00"
    created = officer.post(
        f"{V}payroll/tax-years",
        {
            "label": "2030-31",
            "start_date": "2030-07-01",
            "end_date": "2031-06-30",
            "slabs": [{"up_to": "10", "rate": "0"}, {"up_to": None, "rate": "5"}],
        },
        format="json",
    )
    assert created.status_code == 201, created.content
    year_id = created.json()["id"]
    save = officer.put(
        f"{V}payroll/employees/{pw.emp('dina').pk}/tax-declarations/{year_id}",
        {"investment": "1000", "note": "x"},
        format="json",
    )
    assert save.status_code == 200 and save.json()["declared"] is True
    listed = officer.get(f"{V}payroll/employees/{pw.emp('dina').pk}/tax-declarations").json()
    assert listed[0]["investment"] == "1000.00" and listed[0]["tax_year"]["label"] == "2030-31"
    # a person with only the run permission reads settings, but changes nothing
    viewer = pw.client("alice", ("payroll.run.process", "organization"))
    assert viewer.get(f"{V}payroll/settings/statutory").status_code == 200
    assert viewer.put(f"{V}payroll/settings/statutory", {}, format="json").status_code == 403
    assert viewer.post(f"{V}payroll/tax-years", {}, format="json").status_code == 403
    assert viewer.post(f"{V}payroll/bonus-types", {}, format="json").status_code == 403
    assert (
        viewer.get(f"{V}payroll/employees/{pw.emp('dina').pk}/tax-declarations").status_code == 403
    )
    # nobody else sees any of it
    stranger = pw.client("carol")
    assert stranger.get(f"{V}payroll/settings/statutory").status_code == 403
    assert stranger.get(f"{V}payroll/tax-years").status_code == 403
    assert stranger.get(f"{V}payroll/bonus-types").status_code == 403
    assert stranger.get(f"{V}payroll/gratuity").status_code == 403
    finance = pw.client("dina", ("finance.report.view", "organization"))
    assert finance.put(f"{V}payroll/settings/statutory", {}, format="json").status_code == 403


def test_the_run_api_carries_bonus_choice_and_info_lines(pw: PayWorld) -> None:
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    statutory_config.update_statutory({"pf": {"enabled": True, "eligible_months": 0}})
    bonus = statutory_config.create_bonus_type(
        {"name": "Festival", "calculation": "fixed", "value": "1000", "pro_rata": False}
    )
    officer = pw.officer("bob")
    run = runs.create_run(2031, 2)
    response = officer.post(
        f"{V}payroll/runs/{run.pk}/calculate", {"bonus_type_ids": [str(bonus.pk)]}, format="json"
    )
    assert response.status_code == 200, response.content
    assert response.json()["bonus_type_ids"] == [str(bonus.pk)]
    bad = officer.post(
        f"{V}payroll/runs/{run.pk}/calculate", {"bonus_type_ids": ["nope"]}, format="json"
    )
    assert bad.status_code == 400
    line = RunLine.objects.get(run=run, employee=pw.emp("dina"))
    body = officer.get(f"{V}payroll/runs/{run.pk}/lines/{line.pk}").json()
    assert {i["code"] for i in body["items"]} >= {"BONUS", "PF_EMP"}
    assert body["info"][0]["code"] == "PF_CO" and body["info"][0]["amount"] == "4000.00"


def test_reserved_codes_cannot_be_used_for_components(pw: PayWorld) -> None:
    from orgflow.common.errors import ValidationFailed

    for code in ("INCOME_TAX", "PF_EMP", "PF_CO", "BONUS"):
        with pytest.raises(ValidationFailed):
            config.create_component(
                {"code": code, "name": f"x {code}", "kind": "earning", "calculation": "fixed"}
            )


# --- the payslip ---------------------------------------------------------------------------------


def test_the_payslip_pdf_shows_tax_bonus_and_the_company_fund_part(pw: PayWorld) -> None:
    taxable_world(pw)
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    statutory_config.update_statutory(
        {
            "pf": {
                "enabled": True,
                "eligible_months": 0,
                "employee": {"mode": "percent", "value": "10"},
                "company": {"mode": "percent", "value": "10"},
            }
        }
    )
    bonus = statutory_config.create_bonus_type(
        {"name": "Festival bonus", "calculation": "fixed", "value": "1000", "pro_rata": False}
    )
    run = runs.create_run(2031, 2)
    runs.request_calculation(run.pk, bonus_type_ids=[str(bonus.pk)])
    runs.finalize_run(run.pk)
    from orgflow.modules.payroll import payslips

    pw.officer("bob")
    runs.request_publish(run.pk, user=pw.user("bob"))
    from tests.test_payroll_payslips import run_jobs

    assert run_jobs() == 1
    from tests.test_payroll_payslips import pdf_bytes

    data = pdf_bytes(pw.client("dina"), slip_of(run, pw, "dina"))
    text = strings(data)
    for expected in (
        "Income tax",
        "Festival bonus",
        "Provident fund (employee)",
        "Employer contributions (not paid out)",
        "Provident fund (company)",
        "10% of basic 40,000.00",
        "Tax year 2030-31",
        "Fixed 1,000.00",
    ):
        assert any(expected in t for t in text), expected
    assert payslips.PRINT_KIND == "payroll.payslip_pdf"


def test_the_payslip_api_lists_the_information_lines(pw: PayWorld) -> None:
    set_joined(pw, "dina", dt.date(2020, 1, 1))
    statutory_config.update_statutory({"pf": {"enabled": True, "eligible_months": 0}})
    run = published(pw)
    slip = slip_of(run, pw, "dina")
    body = pw.client("dina").get(f"{V}payroll/payslips/{slip.pk}").json()
    assert body["info"] == [
        {
            "code": "PF_CO",
            "name": "Provident fund (company)",
            "amount": "4000.00",
            "basis": "10% of basic 40,000.00, 100% vested, not paid out",
        }
    ]
    assert body["gross"] == "62500.00"
