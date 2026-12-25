"""The arithmetic of a final settlement: pure functions of one snapshot (BR-54).

Nothing here reads the database or the clock. ``settlements.build_snapshot`` gathers the inputs
(salary in force on the last working day, the month's attendance, leave balances, advances, the
provident fund ledger, the gratuity read, the tax year) and ``compute`` turns them into lines.

Every line carries its basis, the sentence that shows how the amount was found:

* **Salary** to the last working day. The share of the month is ``elapsed / divisor`` (never more
  than 1; a whole month is exactly 1): ``elapsed`` counts the days from the first day worked in
  the month to the last working day and the divisor follows the company's day rule of the
  attendance effects (days in the month, working days of the month, or a fixed number such as 30).
  Basic and every fixed or percent-of-basic component of the salary are multiplied by the share.
  Fixed and percent-of-basic deductions of the structure are shared the same way.
* **Unpaid leave** of the month, and the **attendance effects** of the month when the company has
  them on: one day's pay (the same day rule) times the days, as in a payroll run. "Lates from
  leave first" is not recorded here: the lates cost pay, as in a run when Leave is off.
* **Leave encashment**: for the chosen leave types, the balance on the last working day (at most
  the cap in all) times one day's basic or gross pay of a whole month.
* **Gratuity**: from the statutory rule, only for the exit types HR chose and only when the person
  is eligible.
* **Provident fund**: what the person paid plus the vested part of the company's, from the ledger
  of finalized runs. Either a payment line or information only.
* **Notice shortfall**: ``required - given`` days (when the exit type calls for notice) times one
  day's pay, deducted unless waived or switched off.
* **Advances**: what the person still owes, deducted or shown.
* **Manual lines** with a reason.
* **Income tax**: when income tax is on, the tax of the year is settled in this last month: the
  projected taxable income is the year so far, this month's taxable salary and the taxable
  one-off lines; what was already withheld is taken off (``statutory.withhold``, one month left).
"""

from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from orgflow.modules.payroll import effects, statutory

ZERO = Decimal("0.00")
EARNING, DEDUCTION, INFO = "earning", "deduction", "info"


def q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def D(value: Any) -> Decimal:  # noqa: N802
    return Decimal(str(value))


def money(value: Decimal) -> str:
    return f"{value:,.2f}"


def _line(
    code: str, name: str, kind: str, amount: Decimal, basis: str, **extra: Any
) -> dict[str, Any]:
    return {
        "code": code,
        "name": name,
        "kind": kind,
        "amount": str(q2(amount)),
        "basis": basis,
        **extra,
    }


def _divisor(day: dict[str, Any], calendar: int, working: int) -> tuple[int, str]:
    if day["divisor"] == "fixed":
        return int(day["fixed"]), f"{int(day['fixed'])} days"
    if day["divisor"] == "working":
        return working, f"{working} working days"
    return calendar, f"{calendar} days"


def _gross_full(basic: Decimal, components: list[dict[str, Any]]) -> Decimal:
    """Basic plus the fixed and percent-of-basic earnings of a whole month."""
    total = basic
    for line in components:
        if line["kind"] != EARNING:
            continue
        if line["calculation"] == "fixed" and line.get("amount") is not None:
            total += D(line["amount"])
        elif line["calculation"] == "percent_of_basic" and line.get("percent") is not None:
            total += q2(basic * D(line["percent"]) / 100)
    return total


def compute(snap: dict[str, Any]) -> dict[str, Any]:
    lines: list[dict[str, Any]] = []
    warnings: list[str] = []
    memory: dict[str, Any] = {}
    salary = snap["salary"]
    month = snap["month"]
    day = snap["day"]
    exit_ = snap["exit"]
    basic = D(salary["basic"]) if salary.get("found") else ZERO
    components = salary.get("components") or []
    calendar, working = int(month["calendar_days"]), int(month["working_days"])
    gross_full = _gross_full(basic, components)
    one_day, day_how = effects.day_pay(
        day, basic=basic, gross=gross_full, calendar=calendar, working=working
    )
    taxable_current = ZERO
    reducers = ZERO
    one_off = ZERO
    tax_cfg = snap.get("tax")
    paid_already = salary.get("already_paid")

    # --- (a) salary to the last working day -----------------------------------------------------
    if not salary.get("found"):
        warnings.append("no_salary")
    elif paid_already:
        lines.append(
            _line(
                "SALARY",
                "Salary of the last month",
                INFO,
                ZERO,
                f"Already paid in the payroll run {paid_already['run']}; nothing more is due.",
            )
        )
    else:
        divisor, how = _divisor(day, calendar, working)
        elapsed = int(
            month["elapsed_working"] if day["divisor"] == "working" else month["elapsed_calendar"]
        )
        whole_month = int(month["elapsed_calendar"]) >= calendar and (
            month["from"] == month["month_start"]
        )
        share = (
            Decimal(1)
            if whole_month or not divisor
            else min(Decimal(elapsed) / Decimal(divisor), Decimal(1))
        )
        span = (
            ""
            if share == 1
            else f" x {elapsed}/{divisor} ({elapsed} days of {how}, to {exit_['last_working_day']})"
        )
        pay_items: list[tuple[str, str, Decimal, str, bool, str]] = [
            ("BASIC", "Basic salary", q2(basic * share), f"Basic {money(basic)}{span}", True, "")
        ]
        for line in components:
            amount: Decimal | None = None
            basis = ""
            if line["calculation"] == "fixed" and line.get("amount") is not None:
                value = D(line["amount"])
                amount, basis = q2(value * share), f"Fixed {money(value)}{span}"
            elif line["calculation"] == "percent_of_basic" and line.get("percent") is not None:
                percent = D(line["percent"])
                value = q2(basic * percent / 100)
                amount = q2(value * share)
                basis = f"{percent.normalize():f}% of basic {money(basic)}{span}"
            if amount is None or amount == 0:
                continue
            pay_items.append(
                (line["code"], line["name"], amount, basis, bool(line.get("taxable")), line["kind"])
            )
        for code, name, amount, basis, taxable, kind in pay_items:
            if kind == DEDUCTION:
                lines.append(_line(code, name, DEDUCTION, amount, basis))
                continue
            lines.append(_line(code, name, EARNING, amount, basis, taxable=taxable))
            if code == "BASIC":
                taxable_current += amount
            elif taxable:
                rule = ((tax_cfg or {}).get("exemptions") or {}).get(code)
                taxable_current += amount - statutory.exempt_part(
                    amount, rule, q2(basic * share), share
                )
        # unpaid leave of the month
        unpaid = D(snap["attendance"].get("unpaid_leave_days") or 0)
        if unpaid > 0:
            cost = q2(one_day * unpaid)
            lines.append(
                _line(
                    "UNPAID_LEAVE",
                    "Unpaid leave",
                    DEDUCTION,
                    cost,
                    f"{unpaid.normalize():f} unpaid days x {money(one_day)}"
                    f" (one day's pay: {day_how})",
                )
            )
            reducers += cost
        rules = snap["attendance"].get("rules")
        if rules and snap["attendance"].get("apply"):
            fx = effects.compute(
                rules,
                snap["attendance"].get("inputs") or {},
                basic=basic,
                gross=gross_full,
                calendar=calendar,
                working=working,
            )
            for charge in fx.charges:
                lines.append(
                    _line(charge.code, charge.name, DEDUCTION, charge.amount, charge.basis)
                )
                reducers += charge.amount
            memory["attendance"] = fx.memory

    # --- (b) leave encashment --------------------------------------------------------------------
    leave = snap["leave"]
    if leave["chosen"]:
        if not leave["enabled"]:
            warnings.append("leave_unavailable")
        else:
            rate, rate_how = effects.day_pay(
                {"basis": leave["basis"], "divisor": day["divisor"], "fixed": day["fixed"]},
                basic=basic,
                gross=gross_full,
                calendar=calendar,
                working=working,
            )
            cap = int(leave["cap"])
            left_cap = Decimal(cap) if cap else None
            for balance in leave["balances"]:
                if balance["id"] not in leave["chosen"]:
                    continue
                days = D(balance["days"])
                if left_cap is not None:
                    days = min(days, left_cap)
                    left_cap -= days
                if days <= 0:
                    continue
                amount = q2(days * rate)
                capped = " (capped)" if cap and days < D(balance["days"]) else ""
                lines.append(
                    _line(
                        "LEAVE_ENCASH",
                        f"Leave encashment: {balance['name']}",
                        EARNING,
                        amount,
                        f"{days.normalize():f} of {D(balance['days']).normalize():f} days{capped}"
                        f" x {money(rate)} ({rate_how})",
                        taxable=bool(leave["taxable"]),
                        leave_type_id=balance["id"],
                        days=str(days),
                    )
                )
                if leave["taxable"]:
                    one_off += amount

    # --- (c) gratuity -----------------------------------------------------------------------------
    gratuity = snap["gratuity"]
    if gratuity["enabled"]:
        result = gratuity["result"]
        if not gratuity["payable_for_type"]:
            lines.append(
                _line(
                    "GRATUITY",
                    "Gratuity",
                    INFO,
                    ZERO,
                    f"Not paid for this kind of exit ({exit_['type_name']}).",
                )
            )
        elif not result["entitled"]:
            years = result.get("service_years")
            lines.append(
                _line(
                    "GRATUITY",
                    "Gratuity",
                    INFO,
                    ZERO,
                    f"Not eligible: {years if years is not None else 'unknown'} completed years of"
                    f" service, {result['min_years']} needed.",
                )
            )
        elif D(result["amount"]) > 0:
            amount = D(result["amount"])
            lines.append(
                _line(
                    "GRATUITY",
                    "Gratuity",
                    EARNING,
                    amount,
                    f"{D(result['months_per_year']).normalize():f} month(s) of basic"
                    f" {money(D(result['basic'])) if result.get('basic') else ''}"
                    f" x {result['service_years']} years",
                    taxable=bool(gratuity["taxable"]),
                )
            )
            if gratuity["taxable"]:
                one_off += amount

    # --- (d) provident fund ----------------------------------------------------------------------
    pf = snap["pf"]
    if pf["enabled"] and pf["mode"] != "off":
        employee_part, company_part = D(pf["employee"]), D(pf["company_vested"])
        kind = EARNING if pf["mode"] == "included" else INFO
        suffix = "" if kind == EARNING else " (paid through the fund, not with this settlement)"
        if employee_part > 0:
            lines.append(
                _line(
                    "PF_EMPLOYEE",
                    "Provident fund (employee part)",
                    kind,
                    employee_part,
                    f"Contributions of the finalized runs{suffix}",
                    taxable=False,
                )
            )
        if company_part > 0:
            lines.append(
                _line(
                    "PF_COMPANY",
                    "Provident fund (company part, vested)",
                    kind,
                    company_part,
                    f"{D(pf['vested_percent']).normalize():f}% of the company's "
                    f"{money(D(pf['company']))}{suffix}",
                    taxable=False,
                )
            )

    # --- (e) notice shortfall --------------------------------------------------------------------
    notice = snap["notice"]
    if notice["applies"] and notice["shortfall"] > 0:
        cost = q2(one_day * int(notice["shortfall"]))
        text = (
            f"Notice: {notice['required']} days required, {notice['given']} given,"
            f" {notice['shortfall']} short x {money(one_day)}"
        )
        if notice["waived"]:
            lines.append(
                _line(
                    "NOTICE",
                    "Notice shortfall",
                    INFO,
                    ZERO,
                    f"{text}. Waived: {notice['waive_reason']}",
                )
            )
        elif not notice["deduct"]:
            lines.append(_line("NOTICE", "Notice shortfall", INFO, cost, f"{text} (not deducted)"))
        else:
            lines.append(_line("NOTICE", "Notice shortfall", DEDUCTION, cost, text))

    # --- (f) outstanding advances ----------------------------------------------------------------
    advances = snap["advances"]
    if advances["items"] and not advances["available"]:
        warnings.append("advances_unavailable")
    for item in advances["items"]:
        owed = D(item["outstanding"])
        label = f"Advance {item['number']}" if item.get("number") else "Advance"
        lines.append(
            _line(
                "ADVANCE",
                label,
                DEDUCTION if advances["deduct"] else INFO,
                owed,
                f"Still owed: {item.get('purpose', '')}".strip()
                + ("" if advances["deduct"] else " (not deducted)"),
                advance_id=item["id"],
            )
        )

    # --- (g) manual lines ------------------------------------------------------------------------
    for item in snap.get("manual") or []:
        amount = D(item["amount"])
        kind = EARNING if item["kind"] == EARNING else DEDUCTION
        lines.append(
            _line(
                "MANUAL",
                item["label"],
                kind,
                amount,
                f"Added by hand: {item['reason']}",
                manual_id=item["id"],
                taxable=bool(item.get("taxable")) if kind == EARNING else False,
            )
        )
        if kind == EARNING and item.get("taxable"):
            one_off += amount

    # --- (h) income tax --------------------------------------------------------------------------
    if tax_cfg and "year" in tax_cfg:
        current = max(taxable_current - reducers, ZERO) if not paid_already else ZERO
        withheld, basis, tax_memory = statutory.withhold(
            tax_cfg, current=current, run_rate=ZERO, one_off=one_off
        )
        memory["tax"] = tax_memory
        if withheld > 0:
            lines.append(_line(statutory.TAX_CODE, "Income tax", DEDUCTION, withheld, basis))
    elif tax_cfg and tax_cfg.get("missing"):
        warnings.append("no_tax_year")

    earnings = sum((D(x["amount"]) for x in lines if x["kind"] == EARNING), ZERO)
    deductions = sum((D(x["amount"]) for x in lines if x["kind"] == DEDUCTION), ZERO)
    net = earnings - deductions
    if net < 0:
        warnings.append("negative_net")
    return {
        "lines": lines,
        "gross": str(q2(earnings)),
        "deductions": str(q2(deductions)),
        "net": str(q2(net)),
        "one_day": str(one_day),
        "one_day_basis": day_how,
        "warnings": warnings,
        "memory": memory,
    }
