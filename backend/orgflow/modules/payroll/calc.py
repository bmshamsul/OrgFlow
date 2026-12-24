"""The payroll calculation: a pure function of one employee's snapshot (BR-54).

``compute`` reads only the dictionary built by ``runs.build_snapshot`` (salary, structure lines,
resolved inputs, days, adjustments), so a run can always be recomputed from what it stored and a
change to a structure or salary after the run never reaches a past payslip.

Rules (docs/planning/phase-3-implementation-plan.md section 3):

* Monthly pay. ``basic`` is the monthly basic salary; every amount is rounded half up to 2
  decimals, line by line (never rounded again when summed).
* Pro rata: a person who joined or left inside the month is paid for the calendar days of
  employment in it (``employed / calendar`` days); fixed amounts and percentages of basic are
  scaled by that fraction, while per-day and per-hour amounts are not (they count real days).
* Working days: the days of the month that are not weekly off days (and not holidays while Leave
  provides them). The daily rate is ``basic / working days of the whole month``; for a person
  employed part of the month it is the pro-rata basic over their working days, so no number of
  unpaid days takes more than the pro-rata basic.
* Unpaid leave reduces salary: through a ``per_unpaid_day`` component, or, when the employee's
  lines have none, through the built-in "Unpaid leave" deduction at the daily rate.
* Statutory items (PO decision 2026-12-24, ``statutory.py``): bonuses, income tax and the
  provident fund are added only when the snapshot carries their settings (``bonuses``, ``tax``,
  ``pf``), so a run stored before they existed computes exactly as it did.
"""

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from orgflow.modules.payroll import effects, statutory

ZERO = Decimal("0.00")
BASIC_CODE = "BASIC"
UNPAID_CODE = "UNPAID_LEAVE"
EARNING = "earning"
DEDUCTION = "deduction"


def q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def D(value: Any) -> Decimal:  # noqa: N802
    return Decimal(str(value))


def money(value: Decimal) -> str:
    return f"{value:.2f}"


@dataclass
class Item:
    code: str
    name: str
    kind: str
    amount: Decimal
    basis: str = ""


@dataclass
class Result:
    items: list[Item] = field(default_factory=list)
    gross: Decimal = ZERO
    deductions: Decimal = ZERO
    net: Decimal = ZERO
    working_days: Decimal = ZERO
    days_payable: Decimal = ZERO
    unpaid_days: Decimal = ZERO
    absent_days: Decimal = ZERO
    overtime_hours: Decimal = ZERO
    warnings: list[str] = field(default_factory=list)
    # Lines shown on the payslip that are not paid or deducted (the company's fund part), and what
    # later months need to remember (tax withheld, taxable income, fund contributions).
    info: list[Item] = field(default_factory=list)
    statutory: dict[str, Any] = field(default_factory=dict)


def _span(employed: int, calendar: int) -> str:
    return f" x {employed}/{calendar} days" if employed != calendar else ""


def scaled_basic(basic: Decimal, employed: int, calendar: int) -> Decimal:
    return basic * employed / calendar if calendar else Decimal(0)


def overtime_pay(
    terms: dict[str, Any], hours: Decimal, basic: Decimal
) -> tuple[Decimal, str] | None:
    """The overtime amount and its basis from the terms stored in the snapshot (see
    ``overtime.py``), or ``None`` when overtime is not paid. The hourly rate is a 2-decimal
    amount (half up); the amount is hours x that rate, rounded half up once."""
    kind = terms.get("kind")
    if kind == "fixed":
        rate = q2(D(terms["rate"]))
        how = (
            f"Personal rate {money(rate)} / h"
            if terms.get("source") == "person"
            else f"Fixed {money(rate)} / h"
        )
    elif kind == "ratio":
        multiplier, divisor = D(terms["multiplier"]), D(terms["divisor"])
        rate = q2(basic / divisor * multiplier)
        how = f"{money(multiplier)} x basic / {divisor.normalize():f} h"
    else:
        return None
    if terms.get("source") == "position":
        how = f"Position: {terms.get('position', '')}, {how}"
    return q2(hours * rate), f"{hours.normalize():f} hours x {money(rate)} ({how})"


def compute(snap: dict[str, Any]) -> Result:
    """The pay of one employee for one month from their snapshot."""
    result = Result()
    basic = D(snap["basic"])
    days = snap["days"]
    calendar, employed = int(days["calendar"]), int(days["employed"])
    working_month, working_employed = int(days["working_month"]), int(days["working_employed"])
    inputs = snap.get("inputs", {})
    raw_unpaid = D(inputs.get("unpaid_leave_days") or 0)
    raw_absent = D(inputs.get("absent_days") or 0)
    overtime = D(inputs.get("overtime_hours") or 0)
    unpaid = min(raw_unpaid, Decimal(working_employed))
    absent = min(raw_absent, Decimal(working_employed) - unpaid)
    if unpaid < raw_unpaid:
        result.warnings.append("unpaid_days_capped")
    if absent < raw_absent:
        result.warnings.append("absent_days_capped")
    payable = max(Decimal(working_employed) - unpaid - absent, Decimal(0))
    sources = snap.get("sources", {})
    if (
        sources.get("absent_days") == "attendance"
        and absent > 0
        and D(inputs.get("present_days") or 0) == 0
    ):
        # The OrgFlow modules counted every day as absent and no day as present: the person may
        # simply have no attendance records, which is not the same as being absent.
        result.warnings.append("no_attendance_records")
    if employed == calendar:
        daily_rate = basic / Decimal(working_month) if working_month else Decimal(0)
    else:
        # A part-month person is paid pro rata, so a day without pay costs a share of what they
        # earn in the month and never more than it (all days unpaid takes the whole pro-rata basic).
        daily_rate = scaled_basic(basic, employed, calendar) / Decimal(working_employed or 1)

    def scaled(value: Decimal) -> Decimal:
        return value * employed / calendar if calendar else Decimal(0)

    earnings: list[Item] = [
        Item(
            BASIC_CODE,
            "Basic salary",
            EARNING,
            q2(scaled(basic)),
            f"Basic {money(basic)}{_span(employed, calendar)}",
        )
    ]
    deductions: list[Item] = []
    has_unpaid_component = False
    overtime_placed = False
    overtime_unpaid = False
    tax_cfg = snap.get("tax")
    tax_on = bool(tax_cfg and "year" in tax_cfg)
    taxable_items: list[tuple[str, Decimal]] = []  # (component code, amount) of taxable earnings
    reducers = ZERO  # unpaid leave and absence reduce the taxable income of the month
    one_off = ZERO  # taxable income that does not repeat every month
    att = snap.get("attendance")
    share_of = Decimal(employed) / Decimal(calendar) if calendar else Decimal(0)
    # Basic plus the fixed and percent-of-basic earnings before pro rata: the gross "one day's
    # pay" can be taken from (attendance rules only).
    regular_full = basic
    replaced_absence = False
    for line in sorted(snap.get("components", []), key=lambda c: (c["order"], c["code"])):
        calc, kind = line["calculation"], line["kind"]
        amount = D(line["amount"]) if line.get("amount") is not None else None
        percent = D(line["percent"]) if line.get("percent") is not None else None
        if att and att.get("absence") and calc == "per_absent_day":
            # The company's unapproved-absence rule replaces a per-absent-day component.
            replaced_absence = True
            continue
        value: Decimal | None = None
        basis = ""
        if calc == "fixed" and amount is not None:
            value, basis = q2(scaled(amount)), f"Fixed {money(amount)}{_span(employed, calendar)}"
        elif calc == "percent_of_basic" and percent is not None:
            value = q2(scaled(basic * percent / 100))
            basis = f"{percent.normalize():f}% of basic {money(basic)}{_span(employed, calendar)}"
        elif calc == "per_day" and amount is not None:
            value, basis = (
                q2(amount * payable),
                f"{payable.normalize():f} payable days x {money(amount)}",
            )
        elif calc in ("per_unpaid_day", "per_absent_day"):
            count = unpaid if calc == "per_unpaid_day" else absent
            has_unpaid_component = has_unpaid_component or calc == "per_unpaid_day"
            rate = amount if amount is not None else daily_rate
            value = q2(rate * count)
            what = "unpaid" if calc == "per_unpaid_day" else "absent"
            where = "" if amount is not None else " (daily rate)"
            basis = f"{count.normalize():f} {what} days x {money(q2(rate))}{where}"
        elif calc == "per_overtime_hour" and "overtime" in snap:
            # Overtime terms were resolved when the snapshot was built (company method, position
            # rule or personal rate). The line only marks where the item sits among the others.
            paid = overtime_pay(snap["overtime"], overtime, basic)
            if paid is None:
                overtime_unpaid = True
                continue
            value, basis = paid
            overtime_placed = True
        elif calc == "per_overtime_hour" and amount is not None:
            value, basis = (
                q2(amount * overtime),
                f"{overtime.normalize():f} hours x {money(amount)}",
            )
        if value is None:
            result.warnings.append(f"no_amount:{line['code']}")
            continue
        if value == 0:
            continue
        item = Item(line["code"], line["name"], kind, value, basis)
        (earnings if kind == EARNING else deductions).append(item)
        if kind == EARNING and calc in ("fixed", "percent_of_basic"):
            regular_full += value / share_of if share_of else value
        if calc == "per_overtime_hour" and kind == EARNING:
            one_off += value
        elif kind == EARNING and line.get("taxable"):
            taxable_items.append((line["code"], value))
        elif kind == DEDUCTION and calc in ("per_unpaid_day", "per_absent_day"):
            reducers += value
    terms = snap.get("overtime")
    if terms is not None and not overtime_placed and not overtime_unpaid and overtime > 0:
        # No overtime component on this employee's lines: the built-in item.
        paid = overtime_pay(terms, overtime, basic)
        if paid is not None and paid[0] != 0:
            earnings.append(Item(terms["code"], terms["name"], EARNING, *paid))
            one_off += paid[0]
        overtime_unpaid = paid is None
    if terms is not None and overtime_unpaid and overtime > 0:
        result.warnings.append("overtime_not_paid")
    service = snap.get("service") or {}
    for bonus in snap.get("bonuses") or []:
        gross_now = sum((i.amount for i in earnings), ZERO)
        given = statutory.bonus_amount(bonus, service, basic=basic, gross=gross_now)
        if isinstance(given, str):
            if given == "no_joining_date":
                result.warnings.append("no_joining_date")
            continue
        if given[0] == 0:
            continue
        earnings.append(Item(statutory.BONUS_CODE, bonus["name"], EARNING, given[0], given[1]))
        if bonus.get("taxable"):
            one_off += given[0]
    if unpaid > 0 and not has_unpaid_component:
        built_in = q2(daily_rate * unpaid)
        deductions.append(
            Item(
                UNPAID_CODE,
                "Unpaid leave",
                DEDUCTION,
                built_in,
                f"{unpaid.normalize():f} unpaid days x {money(q2(daily_rate))} (daily rate)",
            )
        )
        reducers += built_in
    pf_cut = ZERO
    if att:
        fx = effects.compute(
            att,
            inputs,
            basic=basic,
            gross=regular_full,
            calendar=calendar,
            working=working_month,
        )
        for charge in fx.charges:
            deductions.append(
                Item(charge.code, charge.name, DEDUCTION, charge.amount, charge.basis)
            )
            reducers += charge.amount
        if (att.get("late") or {}).get("leave_fallback"):
            result.warnings.append("leave_first_unavailable")
        if replaced_absence and (
            raw_absent > 0 or D(inputs.get("absent_unapproved_days") or 0) > 0
        ):
            result.warnings.append("absence_rule_replaces_component")
        if att.get("pf_after"):
            pf_cut = fx.absence_total
        result.statutory["attendance"] = fx.memory
    for adjustment in snap.get("adjustments", []):
        item = Item(
            adjustment["code"] or "ADJUSTMENT",
            adjustment["label"],
            adjustment["kind"],
            q2(D(adjustment["amount"])),
            "Adjustment" + (f": {adjustment['note']}" if adjustment.get("note") else ""),
        )
        (earnings if item.kind == EARNING else deductions).append(item)
        if item.kind == EARNING and adjustment.get("taxable", True):
            one_off += item.amount
    share = Decimal(employed) / Decimal(calendar) if calendar else Decimal(0)
    if tax_on:
        rules = (tax_cfg or {}).get("exemptions") or {}
        month_basic = q2(scaled_basic(basic, employed, calendar))
        current = month_basic
        run_rate = basic
        for code, value in taxable_items:
            rule = rules.get(code)
            current += value - statutory.exempt_part(value, rule, month_basic, share)
            full = value / share if share else value
            run_rate += full - statutory.exempt_part(full, rule, basic, Decimal(1))
        current = max(current - reducers, Decimal(0))
        withheld, tax_basis, memory = statutory.withhold(
            tax_cfg or {}, current=current, run_rate=max(run_rate, Decimal(0)), one_off=one_off
        )
        result.statutory["tax"] = memory
        if withheld > 0:
            deductions.append(
                Item(statutory.TAX_CODE, "Income tax", DEDUCTION, withheld, tax_basis)
            )
    elif tax_cfg and tax_cfg.get("missing"):
        result.warnings.append("no_tax_year")
    pf_cfg = snap.get("pf")
    if pf_cfg:
        pf_scaled = q2(scaled_basic(basic, employed, calendar))
        pf_shown = basic
        if pf_cut > 0:
            # The fund counts the basic left after the absence and half-day charges.
            pf_scaled = max(pf_scaled - pf_cut, ZERO)
            pf_shown = max(basic - (pf_cut / share if share else pf_cut), ZERO)
        fund = statutory.provident_fund(
            pf_cfg,
            service,
            basic=pf_shown,
            scaled_basic=pf_scaled,
            share=share,
        )
        if fund["waiting"]:
            if fund.get("unknown_date"):
                result.warnings.append("no_joining_date")
        else:
            if fund["employee"] > 0:
                deductions.append(
                    Item(
                        statutory.PF_EMPLOYEE_CODE,
                        "Provident fund (employee)",
                        DEDUCTION,
                        fund["employee"],
                        fund["employee_basis"],
                    )
                )
            if fund["company"] > 0:
                result.info.append(
                    Item(
                        statutory.PF_COMPANY_CODE,
                        "Provident fund (company)",
                        EARNING,
                        fund["company"],
                        fund["company_basis"],
                    )
                )
            result.statutory["pf"] = {
                "employee": str(fund["employee"]),
                "company": str(fund["company"]),
                "vested_percent": str(fund["vested_percent"]),
            }
    if result.info:
        result.statutory["info"] = [
            {"code": i.code, "name": i.name, "amount": str(i.amount), "basis": i.basis}
            for i in result.info
        ]
    result.items = [*earnings, *deductions]
    result.gross = sum((i.amount for i in earnings), ZERO)
    result.deductions = sum((i.amount for i in deductions), ZERO)
    result.net = result.gross - result.deductions
    if result.net < 0:
        result.warnings.append("negative_net")
    result.working_days = Decimal(working_employed)
    result.days_payable = payable
    result.unpaid_days = unpaid
    result.absent_days = absent
    result.overtime_hours = overtime
    return result
