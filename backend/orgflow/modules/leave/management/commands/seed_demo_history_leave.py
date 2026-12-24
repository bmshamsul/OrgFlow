"""Demo history, leave: public holidays of 2024 and 2025, yearly entitlements and a few leave
applications per person and year, with approvals decided in the past (development and test
databases only).

Entitlements and carry-forward come from the real leave rules (``ensure_entitlement``), applications
are written directly with their ledger entries, and each application has a decided approval request
(``approvals.interface.write_history_request``). Dates avoid weekly days off and public holidays and
never overlap another application of the same person. A few applications for the coming days wait
for their approver, so the approvals inbox shows a handful of open requests. Idempotent: a person
and year that already has an application is left alone.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import ZONE, at, parse_day, require_dev, roll
from orgflow.modules.accounts.interface import User, active_user_for_employee
from orgflow.modules.approvals.interface import line_approver_for, write_history_request
from orgflow.modules.leave import services
from orgflow.modules.leave.models import Holiday, LeaveApplication, LeaveLedgerEntry, LeaveType
from orgflow.modules.people.interface import employees

FIXED = (
    (2, 21, "International Mother Language Day"),
    (3, 26, "Independence Day"),
    (4, 14, "Pohela Boishakh (Bengali New Year)"),
    (5, 1, "May Day"),
    (12, 16, "Victory Day"),
    (12, 25, "Christmas Day"),
)
# Eid follows the moon: stand-in dates for the demonstration only, marked "(demo)".
MOVABLE = {
    2024: ((4, 10, "Eid-ul-Fitr"), (6, 17, "Eid-ul-Adha")),
    2025: ((3, 31, "Eid-ul-Fitr"), (6, 7, "Eid-ul-Adha")),
}
REASONS = {
    "AL": (
        "Family trip",
        "Annual rest",
        "Visiting home town",
        "Wedding in the family",
        "Short break",
    ),
    "CL": ("Personal work", "Bank and paperwork", "Family matter", "Home repair visit"),
    "SL": ("Fever and cold", "Not feeling well", "Doctor's advice, rest", "Stomach infection"),
    "UL": ("Personal matter, no balance left", "Extended family visit"),
}
PENDING_LIMIT = 4


class Command(BaseCommand):
    help = "Create leave history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_leave")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        holidays = self._holidays(start, today)
        types = {t.code: t for t in LeaveType.objects.filter(is_active=True)}
        if not types:
            self.stdout.write("leave: no leave types; nothing to do")
            return
        hr_user = User.objects.get(email="hr.officer@zoje.test")
        off = services.weekly_off_indexes()
        counts = {"applications": 0, "pending": 0, "entitlements": 0}
        pending = LeaveApplication.objects.filter(status="pending").count()
        for employee in employees(include_inactive=True):
            if (
                not employee.joined_on
                or not employee.job_title
                or employee.branch is None
                or employee.branch.code == "CN"
            ):
                continue
            for year in range(start.year, today.year + 1):
                lo = max(employee.joined_on, dt.date(year, 1, 1), start)
                hi = min(employee.left_on or dt.date(year, 12, 31), dt.date(year, 12, 31))
                if hi < lo or (hi - lo).days < 20:
                    continue
                with clock.frozen(at(lo, 9)):
                    for code in ("AL", "SL", "CL"):
                        before = LeaveLedgerEntry.objects.filter(employee=employee).count()
                        services.ensure_entitlement(employee.pk, types[code], year)
                        counts["entitlements"] += int(
                            LeaveLedgerEntry.objects.filter(employee=employee).count() > before
                        )
                if LeaveApplication.objects.filter(
                    employee=employee, start_date__year=year
                ).exists():
                    continue
                own = active_user_for_employee(employee.pk)
                approver, escalated = line_approver_for(employee.pk)
                if approver is None:
                    continue
                busy: list[tuple[dt.date, dt.date]] = []
                plan = self._plan(employee.employee_code, year)
                for code, n, length in plan:
                    for i in range(n):
                        span = (min(hi, today + dt.timedelta(days=10)) - lo).days
                        if span < 5:
                            continue
                        first = lo + dt.timedelta(
                            days=roll(employee.employee_code, year, code, i, "d", modulo=span)
                        )
                        half = (
                            code == "CL"
                            and roll(employee.employee_code, year, i, "half", modulo=5) == 0
                        )
                        days = (
                            1
                            if half
                            else 1
                            + roll(employee.employee_code, year, code, i, "len", modulo=length)
                        )
                        last = first if half else first + dt.timedelta(days=days - 1)
                        if last > hi or any(first <= b and a <= last for a, b in busy):
                            continue
                        counted = services.day_counts(
                            first, last, half_day=half, off=off, holidays=holidays
                        )
                        total = services.q2(sum(counted.values(), Decimal(0)))
                        if total <= 0:
                            continue
                        kind = types[code]
                        left = services.balance(employee.pk, kind.pk, year)
                        if kind.paid and left < total:
                            continue
                        future = first > today
                        if future and pending >= PENDING_LIMIT:
                            continue
                        busy.append((first, last))
                        self._write(
                            employee,
                            kind,
                            first,
                            last,
                            half,
                            total,
                            counted,
                            today,
                            own or hr_user,
                            approver,
                            escalated,
                            i,
                            future,
                            code,
                        )
                        counts["applications"] += 1
                        if future:
                            pending += 1
                            counts["pending"] += 1
        self.stdout.write(
            f"leave: entitlements {counts['entitlements']}, applications {counts['applications']} "
            f"(open {counts['pending']})"
        )

    @staticmethod
    def _holidays(start: dt.date, today: dt.date) -> frozenset[dt.date]:
        for year in range(start.year, today.year + 1):
            for month, day, name in (*FIXED, *MOVABLE.get(year, ())):
                date = dt.date(year, month, day)
                if year in MOVABLE and not Holiday.objects.filter(date=date).exists():
                    Holiday.objects.create(date=date, name=f"{name} (demo)")
        return services.holiday_dates(dt.date(start.year, 1, 1), dt.date(today.year + 1, 12, 31))

    @staticmethod
    def _plan(code: str, year: int) -> list[tuple[str, int, int]]:
        """(type, how many, longest length) for this person and year."""
        plan = [
            ("AL", 1 + roll(code, year, "al", modulo=3), 5),
            ("CL", 1 + roll(code, year, "cl", modulo=3), 2),
            ("SL", roll(code, year, "sl", modulo=3), 3),
        ]
        if roll(code, year, "ul", modulo=9) == 0:
            plan.append(("UL", 1, 3))
        return plan

    def _write(
        self,
        employee: Any,
        kind: LeaveType,
        first: dt.date,
        last: dt.date,
        half: bool,
        total: Decimal,
        counted: dict[int, Decimal],
        today: dt.date,
        by: Any,
        approver: Any,
        escalated: Any,
        index: int,
        future: bool,
        code: str,
    ) -> None:
        reason = REASONS[code][
            roll(employee.employee_code, first, "why", modulo=len(REASONS[code]))
        ]
        # Sick leave is entered the day it starts; the others a few days ahead.
        ahead = 0 if code == "SL" else 2 + roll(employee.employee_code, first, "ahead", modulo=12)
        applied = max(at(first - dt.timedelta(days=ahead), 10, 15), at(employee.joined_on, 10))
        if future:
            applied = at(today - dt.timedelta(days=1 + index % 3), 11, 5)
        decided = applied + dt.timedelta(
            hours=3 + roll(employee.employee_code, first, "h", modulo=26)
        )
        roll_state = roll(employee.employee_code, first, "state", modulo=100)
        outcome = "pending" if future else "approved"
        if not future and code in ("AL", "CL") and roll_state >= 90:
            outcome = "rejected"
        elif not future and roll_state >= 94:
            outcome = "cancelled"
        with clock.frozen(applied):
            application = LeaveApplication.objects.create(
                employee=employee,
                leave_type=kind,
                start_date=first,
                end_date=last,
                half_day=half,
                days=total,
                reason=reason,
                created_by=by,
                status="pending",
            )
            for year, amount in counted.items():
                services._add_entry(
                    employee.pk,
                    kind.pk,
                    year,
                    -amount,
                    LeaveLedgerEntry.Reason.TAKEN,
                    ref=application.pk,
                    note=f"{kind.name} {services.format_range(first, last)}",
                    by=by,
                )
        request = write_history_request(
            "leave.application",
            application.pk,
            requested_by=by,
            requester_employee_id=employee.pk,
            outcome=outcome,
            approver=approver,
            submitted_at=applied,
            decided_at=decided,
            comment="Not possible this week, please choose other dates."
            if outcome == "rejected"
            else "",
            escalated_from=escalated,
        )
        application.approval_request_id = request.pk
        application.status = outcome if outcome != "pending" else "pending"
        if outcome == "cancelled":
            application.cancelled_by = by
        with clock.frozen(decided if outcome != "pending" else applied):
            application.save()
            if outcome in ("rejected", "cancelled"):
                for year, amount in counted.items():
                    services._add_entry(
                        employee.pk,
                        kind.pk,
                        year,
                        amount,
                        LeaveLedgerEntry.Reason.CANCELLED,
                        ref=application.pk,
                        note=f"{kind.name}: {outcome}",
                        by=approver if outcome == "rejected" else by,
                    )
