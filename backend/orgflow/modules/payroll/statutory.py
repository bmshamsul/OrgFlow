"""Statutory payroll arithmetic: income tax withholding, provident fund, bonuses and gratuity.

Everything here is a pure function of plain values (strings, numbers, dictionaries read from a run
snapshot), so a run can always be recomputed from what it stored (BR-54). Nothing is hard-coded:
the slabs, rates, limits and schedules come from the settings HR keeps (``statutory_config``).
The defaults the product ships with are common Bangladesh values and are all "to confirm".

Rounding: every amount is rounded half up to 2 decimals where it becomes a pay line; the
intermediate figures (projected yearly income, yearly tax) are kept exact until then.

Income tax (monthly withholding)
    projected yearly taxable = taxable income already paid this tax year (finalized runs)
                             + this month's regular taxable income
                             + the full-month run rate x (remaining months - 1)
                             + one-off taxable income of this month (overtime, taxable bonuses,
                               adjustments)
                             + the other income HR declared
    yearly tax  = slab tax - rebate, but at least the minimum tax when the slab tax is above zero
    this month  = (yearly tax - tax withheld so far - tax paid elsewhere) / remaining months,
                  never below zero. "Remaining months" counts this month and ends at the end of
                  the tax year or the month the person leaves.
"""

import datetime as dt
from collections.abc import Mapping, Sequence
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

ZERO = Decimal("0.00")
HUNDRED = Decimal(100)
TAX_CODE = "INCOME_TAX"
PF_EMPLOYEE_CODE = "PF_EMP"
PF_COMPANY_CODE = "PF_CO"
BONUS_CODE = "BONUS"
STATUTORY_CODES = frozenset({TAX_CODE, PF_EMPLOYEE_CODE, PF_COMPANY_CODE, BONUS_CODE})


def q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def D(value: Any) -> Decimal:  # noqa: N802
    return Decimal(str(value))


def money(value: Decimal) -> str:
    return f"{value:,.2f}"


def plain(value: Decimal) -> str:
    return f"{value.normalize():f}"


# --- service ------------------------------------------------------------------------------------


def months_between(start: dt.date, end_exclusive: dt.date) -> int:
    """Whole months from ``start`` up to (not including) ``end_exclusive``."""
    months = (end_exclusive.year - start.year) * 12 + end_exclusive.month - start.month
    if end_exclusive.day < start.day:
        months -= 1
    return max(months, 0)


def service_of(
    joined_on: dt.date | None, left_on: dt.date | None, month_start: dt.date, month_end: dt.date
) -> dict[str, Any]:
    """Whole months of service at the end of the pay month (or the leaving day), and within the
    twelve calendar months that end with the pay month. ``None`` when the joining date is
    unknown."""
    if joined_on is None:
        return {"months_total": None, "months_last_12": None}
    last = min(left_on, month_end) if left_on else month_end
    end_exclusive = last + dt.timedelta(days=1)
    index = month_start.year * 12 + month_start.month - 1 - 11
    year, month = divmod(index, 12)
    window_start = dt.date(year, month + 1, 1)
    return {
        "months_total": months_between(joined_on, end_exclusive),
        "months_last_12": min(months_between(max(joined_on, window_start), end_exclusive), 12),
    }


# --- income tax ---------------------------------------------------------------------------------


def slab_tax(slabs: Sequence[Mapping[str, Any]], taxable: Decimal) -> Decimal:
    """Tax on ``taxable`` through ordered bands. Each band's ``up_to`` is the cumulative upper
    limit (``None`` for the last band); the first band is normally the 0% tax-free threshold."""
    tax = Decimal(0)
    lower = Decimal(0)
    for band in slabs:
        upper = None if band.get("up_to") in (None, "") else D(band["up_to"])
        top = taxable if upper is None else min(taxable, upper)
        if top > lower:
            tax += (top - lower) * D(band["rate"]) / HUNDRED
        if upper is None or taxable <= upper:
            break
        lower = upper
    return tax


def yearly_tax(
    year: Mapping[str, Any], taxable: Decimal, investment: Decimal
) -> dict[str, Decimal]:
    """The slab tax, the rebate and the tax due for a yearly taxable income."""
    taxable = max(taxable, Decimal(0))
    before = q2(slab_tax(year.get("slabs") or [], taxable))
    rebate = ZERO
    if before > 0 and investment > 0 and D(year.get("rebate_percent") or 0) > 0:
        wanted = investment * D(year["rebate_percent"]) / HUNDRED
        if year.get("rebate_cap_percent") not in (None, ""):
            wanted = min(wanted, taxable * D(year["rebate_cap_percent"]) / HUNDRED)
        if year.get("rebate_cap_amount") not in (None, ""):
            wanted = min(wanted, D(year["rebate_cap_amount"]))
        rebate = min(q2(wanted), before)
    due = before - rebate
    minimum = D(year.get("minimum_tax") or 0)
    if before > 0 and due < minimum:
        due = q2(minimum)
    return {"slab_tax": before, "rebate": rebate, "tax": q2(due)}


def exempt_part(
    amount: Decimal, rule: Mapping[str, Any] | None, basic: Decimal, share: Decimal
) -> Decimal:
    """The part of a taxable component that is not taxed: at most the yearly amount over twelve
    and at most a percent of the basic salary (``share`` is the part of the month worked)."""
    if not rule:
        return ZERO
    limit = amount
    if rule.get("amount") not in (None, ""):
        limit = min(limit, D(rule["amount"]) / 12 * share)
    if rule.get("percent") not in (None, ""):
        limit = min(limit, basic * D(rule["percent"]) / HUNDRED)
    return max(q2(limit), ZERO)


def withhold(
    tax: Mapping[str, Any], *, current: Decimal, run_rate: Decimal, one_off: Decimal
) -> tuple[Decimal, str, dict[str, str]]:
    """This month's income tax, its basis and what to remember for later months."""
    year = tax["year"]
    remaining = max(int(tax["remaining_months"]), 1)
    other = D(tax.get("other_income") or 0)
    projected = (
        D(tax.get("ytd_taxable") or 0) + current + run_rate * (remaining - 1) + one_off + other
    )
    result = yearly_tax(year, projected, D(tax.get("investment") or 0))
    done = D(tax.get("ytd_withheld") or 0) + D(tax.get("paid_elsewhere") or 0)
    amount = q2(max(result["tax"] - done, Decimal(0)) / remaining)
    basis = (
        f"Tax year {year['label']}: projected yearly taxable {money(q2(projected))}"
        f" -> tax {money(result['tax'])}"
    )
    if done > 0:
        basis += f" - already paid {money(q2(done))}"
    basis += f" / {remaining} month{'s' if remaining != 1 else ''}"
    memory = {
        "taxable": str(q2(current + one_off)),
        "projected_taxable": str(q2(projected)),
        "yearly_tax": str(result["tax"]),
        "rebate": str(result["rebate"]),
        "withheld": str(amount),
    }
    return amount, basis, memory


# --- provident fund -----------------------------------------------------------------------------


def vested_percent(schedule: Sequence[Mapping[str, Any]], months_total: int | None) -> Decimal:
    """The share of the company part that belongs to the person after ``months_total`` months of
    service. With no schedule everything is vested; before the first step nothing is."""
    if not schedule:
        return Decimal(100)
    best = Decimal(0)
    for step in sorted(schedule, key=lambda s: D(s["years"])):
        if months_total is not None and months_total >= D(step["years"]) * 12:
            best = D(step["percent"])
    return best


def _part(
    part: Mapping[str, Any], basic: Decimal, scaled_basic: Decimal, share: Decimal
) -> tuple[Decimal, str]:
    value = D(part["value"])
    if part["mode"] == "percent":
        return q2(scaled_basic * value / HUNDRED), f"{plain(value)}% of basic {money(basic)}"
    return q2(value * share), f"Fixed {money(value)}"


def provident_fund(
    pf: Mapping[str, Any],
    service: Mapping[str, Any],
    *,
    basic: Decimal,
    scaled_basic: Decimal,
    share: Decimal,
) -> dict[str, Any]:
    """The employee and company contributions of the month. ``waiting`` is true while the person
    is not in the fund yet (the waiting period counts whole months of service)."""
    months = service.get("months_total")
    needed = int(pf.get("eligible_months") or 0)
    if needed and (months is None or months < needed):
        return {"waiting": True, "unknown_date": months is None}
    employee, employee_basis = _part(pf["employee"], basic, scaled_basic, share)
    company, company_basis = _part(pf["company"], basic, scaled_basic, share)
    vested = vested_percent(pf.get("vesting") or [], months)
    return {
        "waiting": False,
        "employee": employee,
        "employee_basis": employee_basis,
        "company": company,
        "company_basis": f"{company_basis}, {plain(vested)}% vested, not paid out",
        "vested_percent": vested,
    }


# --- bonuses ------------------------------------------------------------------------------------


def bonus_amount(
    bonus: Mapping[str, Any],
    service: Mapping[str, Any],
    *,
    basic: Decimal,
    gross: Decimal,
) -> tuple[Decimal, str] | str:
    """The amount and basis of one bonus, or the reason the person gets none: ``"waiting"`` (not
    enough service) or ``"no_joining_date"``."""
    months = service.get("months_total")
    needed = int(bonus.get("eligible_after_months") or 0)
    pro_rata = bool(bonus.get("pro_rata"))
    if months is None and (needed or pro_rata):
        return "no_joining_date"
    if needed and months is not None and months < needed:
        return "waiting"
    value = D(bonus["value"])
    if bonus["calculation"] == "percent_of_basic":
        amount, basis = basic * value / HUNDRED, f"{plain(value)}% of basic {money(basic)}"
    elif bonus["calculation"] == "percent_of_gross":
        amount, basis = gross * value / HUNDRED, f"{plain(value)}% of gross {money(gross)}"
    else:
        amount, basis = value, f"Fixed {money(value)}"
    if pro_rata:
        recent = int(service.get("months_last_12") or 0)
        amount = amount * recent / 12
        basis += f" x {recent}/12 months"
    return q2(amount), basis


# --- gratuity -----------------------------------------------------------------------------------


def gratuity(
    settings: Mapping[str, Any], months_total: int | None, basic: Decimal | None
) -> dict[str, Any]:
    """The gratuity a person has earned so far: ``months_per_year`` months of the last basic for
    each completed year of service, once the minimum service is reached. No payout is made."""
    years = None if months_total is None else months_total // 12
    minimum = int(settings.get("min_years") or 0)
    per_year = D(settings.get("months_per_year") or 0)
    entitled = years is not None and years >= max(minimum, 1) and basic is not None
    amount = q2(basic * per_year * years) if entitled and basic is not None and years else ZERO
    return {
        "service_months": months_total,
        "service_years": years,
        "entitled": entitled,
        "amount": amount,
        "months_per_year": per_year,
        "min_years": minimum,
    }
