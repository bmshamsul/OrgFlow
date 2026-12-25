"""What lateness, half days and unapproved absence cost in pay: pure arithmetic (BR-54).

The company rules are resolved into each employee's snapshot under the key ``attendance`` by
``attendance_pay.resolve`` (only while at least one effect is switched on, so a run stored before
the rules existed computes exactly as before). ``calc.compute`` calls these functions with that
dictionary and the month's counts.

"One day's pay" (``day_pay``) is the basic or the gross salary (a choice) divided by the days of the
month, the working days of the month, or a fixed number such as 30 or 26, rounded half up to two
decimals. Every rule below uses that one figure:

* late, ``every_n``: after the free lates, ``carry_in + lates`` are counted; each full group of
  ``every_n`` costs one day's pay and the rest is carried to next month or dropped;
* late, ``per_late``: a fixed amount for every late after the free ones;
* half days: half of one day's pay (itself rounded) for each half day;
* unapproved absence: one day's pay for each day.

The gross used for the day's pay is the basic plus the fixed and percent-of-basic earnings of the
structure before pro rata (overtime, bonuses, per-day lines and adjustments are not part of it).
"""

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

ZERO = Decimal("0.00")
LEAVE_FIRST = "leave_first"
LATE_CODE, HALF_DAY_CODE, ABSENCE_CODE = "LATE", "HALF_DAY", "ABSENT_UNAPPR"
LATE_NAME, HALF_DAY_NAME, ABSENCE_NAME = "Late arrival", "Half days", "Unapproved absence"


def q2(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def D(value: Any) -> Decimal:  # noqa: N802
    return Decimal(str(value))


def money(value: Decimal) -> str:
    return f"{value:.2f}"


def plain(value: Decimal) -> str:
    return f"{value.normalize():f}"


@dataclass
class Charge:
    code: str
    name: str
    amount: Decimal
    basis: str


@dataclass
class Effects:
    charges: list[Charge] = field(default_factory=list)
    memory: dict[str, Any] = field(default_factory=dict)
    day_pay: Decimal = ZERO
    # What the absence and half-day charges took off the basic (for the provident fund option).
    absence_total: Decimal = ZERO


def day_pay(
    day: dict[str, Any], *, basic: Decimal, gross: Decimal, calendar: int, working: int
) -> tuple[Decimal, str]:
    """One day's pay and how it was found, from the stored day rule."""
    base = gross if day["basis"] == "gross" else basic
    which = "gross" if day["basis"] == "gross" else "basic"
    if day["divisor"] == "fixed":
        divisor, how = int(day["fixed"]), f"{int(day['fixed'])} days"
    elif day["divisor"] == "working":
        divisor, how = working, f"{working} working days"
    else:
        divisor, how = calendar, f"{calendar} days"
    amount = q2(base / Decimal(divisor)) if divisor else ZERO
    return amount, f"{which} {money(base)} / {how}"


def late_charge(
    rule: dict[str, Any],
    lates: int,
    carry_in: int,
    one_day: Decimal,
    leave: dict[str, Any] | None = None,
) -> tuple[Charge | None, dict[str, Any]]:
    """The charge for the month's lates and what is remembered for next month."""
    free = int(rule.get("free") or 0)
    counted = max(lates - free, 0)
    memory: dict[str, Any] = {"late_count": lates}
    free_text = f", {free} free" if free else ""
    if rule["method"] == "per_late":
        amount = q2(D(rule["amount"]) * counted)
        memory["late_carry"] = 0
        if amount == 0:
            return None, memory
        return (
            Charge(
                LATE_CODE,
                LATE_NAME,
                amount,
                f"Late: {lates} times{free_text}, {counted} x {money(D(rule['amount']))}",
            ),
            memory,
        )
    every = int(rule["every_n"])
    total = carry_in + counted
    days, left = divmod(total, every)
    memory["late_carry"] = left if rule.get("leftover") == "carry" else 0
    memory["late_days"] = days
    if days == 0:
        return None, memory
    carried = f", {carry_in} carried in" if carry_in else ""
    kept = ""
    if left:
        kept = f", {left} carried on" if rule.get("leftover") == "carry" else f", {left} dropped"
    if rule["method"] == LEAVE_FIRST and leave is not None:
        return _leave_first(rule, lates, carry_in, one_day, days, left, leave, memory)
    day_text = "1 day's pay" if days == 1 else f"{days} days' pay"
    return (
        Charge(
            LATE_CODE,
            LATE_NAME,
            q2(one_day * days),
            f"Late: {lates} times{free_text}{carried}, {day_text} ({every} lates = 1 day)"
            f" x {money(one_day)}{kept}",
        ),
        memory,
    )


def _days(n: int) -> str:
    return "1 day" if n == 1 else f"{n} days"


def _leave_first(
    rule: dict[str, Any],
    lates: int,
    carry_in: int,
    one_day: Decimal,
    days: int,
    left: int,
    leave: dict[str, Any],
    memory: dict[str, Any],
) -> tuple[Charge | None, dict[str, Any]]:
    """Each late day comes off the person's leave while whole days remain; the rest costs pay."""
    taken = min(days, int(D(leave.get("available") or 0)))
    paid = days - taken
    name = str(leave.get("type") or "leave")
    if not name.lower().endswith("leave"):
        name += " leave"
    memory.update(
        {"leave_days": str(taken), "leave_type_id": leave.get("type_id"), "leave_type": name}
    )
    if rule.get("leftover") != "carry":
        memory["late_carry"] = 0
    free = int(rule.get("free") or 0)
    text = f"Late: {lates} times"
    if free:
        text += f", {free} free"
    if carry_in:
        text += f", {carry_in} carried in"
    text += f", {_days(days)} ({int(rule['every_n'])} lates = 1 day)"
    if taken:
        text += f", {_days(taken)} taken from {name}"
    if paid:
        pay_text = "1 day's pay" if paid == 1 else f"{paid} days' pay"
        text += f", {pay_text} x {money(one_day)}"
    if left:
        text += f", {left} carried on" if rule.get("leftover") == "carry" else f", {left} dropped"
    return Charge(LATE_CODE, LATE_NAME, q2(one_day * paid), text), memory


def compute(
    att: dict[str, Any],
    inputs: dict[str, Any],
    *,
    basic: Decimal,
    gross: Decimal,
    calendar: int,
    working: int,
) -> Effects:
    """The charges of one employee's month. ``att`` is the snapshot's ``attendance`` key."""
    out = Effects()
    one_day, how = day_pay(att["day"], basic=basic, gross=gross, calendar=calendar, working=working)
    out.day_pay = one_day
    lates = int(D(inputs.get("late_count") or 0))
    halves = D(inputs.get("half_days") or 0)
    absent = D(inputs.get("absent_unapproved_days") or 0)
    late_rule = att.get("late")
    if late_rule and late_rule.get("method") in ("every_n", "per_late", LEAVE_FIRST):
        leave = att.get("leave") if late_rule["method"] == LEAVE_FIRST else None
        if leave is None and late_rule["method"] == LEAVE_FIRST:
            leave = {"available": "0", "type": late_rule.get("leave_type"), "type_id": None}
        charge, memory = late_charge(
            late_rule, lates, int(att.get("carry_in") or 0), one_day, leave
        )
        out.memory.update(memory)
        if charge is not None:
            out.charges.append(charge)
    if att.get("half_day") and halves > 0:
        each = q2(one_day / 2)
        out.charges.append(
            Charge(
                HALF_DAY_CODE,
                HALF_DAY_NAME,
                q2(halves * each),
                f"Half days: {plain(halves)} x {money(each)} (half of {money(one_day)})",
            )
        )
        out.absence_total += out.charges[-1].amount
    if att.get("absence") and absent > 0:
        out.charges.append(
            Charge(
                ABSENCE_CODE,
                ABSENCE_NAME,
                q2(absent * one_day),
                f"Unapproved absence: {plain(absent)} "
                f"{'day' if absent == 1 else 'days'} x {money(one_day)}",
            )
        )
        out.absence_total += out.charges[-1].amount
    if absent > 0:
        out.memory["absent_unapproved"] = str(absent)
    out.memory["day_pay"] = f"{money(one_day)} ({how})"
    return out
