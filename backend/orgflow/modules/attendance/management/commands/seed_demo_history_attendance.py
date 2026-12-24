"""Demo history, attendance: check-in and check-out records for every working day since the start
date, explanations and corrections decided in the past (development and test databases only).

For every person with a job title (the China head office included) who was employed on a
working day (not a weekly day off, not a public holiday, not on approved leave) a record is
written: most arrive on time, some late,
a few very late, a few leave early, and about two in a hundred days have no record at all (an
unapproved absence). Late arrivals beyond the very-late limit and early leaves are explained by
most people; the line manager accepts or rejects the explanation (through a decided approval
request). A few days with a forgotten check-out are corrected and approved. Nothing is written for
a day that already has a record, so a second run adds nothing. The yearly day-outcome cache is
refreshed at the end.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import (
    ZONE,
    at,
    days_between,
    month_end,
    month_starts,
    parse_day,
    require_dev,
    roll,
)
from orgflow.modules.accounts.interface import User, active_user_for_employee
from orgflow.modules.approvals.interface import line_approver_for, write_history_request
from orgflow.modules.attendance import availability, outcomes, timeutil
from orgflow.modules.attendance.config import ShiftIndex, get_settings, is_working_weekday
from orgflow.modules.attendance.models import (
    AttendanceCorrection,
    AttendanceExplanation,
    AttendanceRecord,
)
from orgflow.modules.people.interface import employees

OPEN_EXPLANATIONS = 3
REASONS = {
    "very_late": (
        "Heavy traffic on the way from Mirpur.",
        "Rain and waterlogging on the road.",
        "Took a family member to the doctor first.",
        "Bus broke down, waited for another.",
    ),
    "early_leave": (
        "Left early for a doctor's appointment.",
        "Family emergency at home.",
        "Bank work that could not be done later.",
    ),
}


class Command(BaseCommand):
    help = "Create attendance history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_attendance")
        start = parse_day(options["from_date"], "--from")
        now = clock.now()
        today = now.astimezone(timeutil.zone()).date()
        people = [e for e in employees(include_inactive=True) if e.joined_on and e.job_title]
        settings_row = get_settings()
        off = timeutil.weekly_off_indexes()
        shifts = ShiftIndex.load([e.pk for e in people], start, today)
        holidays = availability.holidays_between(start, today)
        hr_user = User.objects.get(email="hr.officer@zoje.test")
        counts = {"records": 0, "explanations": 0, "corrections": 0, "open_explanations": 0}
        opened = AttendanceExplanation.objects.filter(status="pending").count()
        approvers = {e.pk: line_approver_for(e.pk) for e in people}
        users = {e.pk: active_user_for_employee(e.pk) for e in people}
        for first in month_starts(start, today):
            last = min(month_end(first), today)
            window_start = max(first, start)
            have = set(
                AttendanceRecord.objects.filter(work_date__range=(window_start, last)).values_list(
                    "employee_id", "work_date"
                )
            )
            on_leave: dict[dt.date, set[Any]] = {}
            rows: list[AttendanceRecord] = []
            planned: list[tuple[Any, dt.date, str, dt.datetime]] = []
            for day in days_between(window_start, last):
                if day in holidays or day.weekday() in off:
                    continue
                active = [
                    e
                    for e in people
                    if (e.joined_on and e.joined_on <= day)
                    and (e.left_on is None or day <= e.left_on)
                ]
                if not active:
                    continue
                on_leave[day] = availability.employees_on_leave([e.pk for e in active], day)
                for e in active:
                    shift = shifts.shift(e.pk, day)
                    if (
                        (e.pk, day) in have
                        or e.pk in on_leave[day]
                        or not is_working_weekday(shift, day, off)
                    ):
                        continue
                    row = self._record(e, day, shift, settings_row, now)
                    if row is None:
                        continue
                    record, kinds = row
                    rows.append(record)
                    for kind in kinds:
                        planned.append((e, day, kind, record.check_in_at))
            AttendanceRecord.objects.bulk_create(rows, batch_size=1000)
            counts["records"] += len(rows)
            for employee, day, kind, _check_in in planned:
                made, pending = self._explain(
                    employee,
                    day,
                    kind,
                    approvers[employee.pk],
                    users[employee.pk] or hr_user,
                    today,
                    opened,
                    settings_row,
                )
                counts["explanations"] += made
                counts["open_explanations"] += pending
                opened += pending
            counts["corrections"] += self._corrections(rows, approvers, users, hr_user, today)
            by_people = people
            outcomes.refresh(by_people, window_start, last)
        self.stdout.write(
            f"attendance: records {counts['records']}, explanations {counts['explanations']} "
            f"(open {counts['open_explanations']}), corrections {counts['corrections']}"
        )

    @staticmethod
    def _record(
        employee: Any, day: dt.date, shift: Any, rules: Any, now: dt.datetime
    ) -> tuple[AttendanceRecord, list[str]] | None:
        code = employee.employee_code
        start_time = shift.start_time if shift else dt.time(9, 0)
        end_time = shift.end_time if shift else dt.time(18, 0)
        r = roll(code, day, "k", modulo=1000)
        kinds: list[str] = []
        if r < 20:
            return None  # an unapproved absence: no record
        if r < 45:
            delay = rules.very_late_minutes + 1 + roll(code, day, "vl", modulo=60)
            kinds.append("very_late")
        elif r < 160:
            delay = (
                rules.grace_minutes
                + 1
                + roll(code, day, "l", modulo=rules.very_late_minutes - rules.grace_minutes)
            )
        else:
            delay = roll(code, day, "o", modulo=rules.grace_minutes + 25) - 25
        check_in = dt.datetime.combine(day, start_time, tzinfo=ZONE) + dt.timedelta(
            minutes=delay, seconds=roll(code, day, "s", modulo=60)
        )
        early = roll(code, day, "e", modulo=1000) < 30 and "very_late" not in kinds
        if early:
            out = rules.early_leave_minutes + 1 + roll(code, day, "el", modulo=90)
            check_out = dt.datetime.combine(day, end_time, tzinfo=ZONE) - dt.timedelta(minutes=out)
            kinds.append("early_leave")
        else:
            check_out = dt.datetime.combine(day, end_time, tzinfo=ZONE) + dt.timedelta(
                minutes=roll(code, day, "x", modulo=80), seconds=roll(code, day, "xs", modulo=60)
            )
        if check_in >= now:
            return None
        closed = check_out < now
        source = "mobile" if roll(code, day, "src", modulo=10) < 8 else "web"
        record = AttendanceRecord(
            employee=employee,
            work_date=day,
            check_in_at=check_in,
            check_out_at=check_out if closed else None,
            source=source,
            check_out_source=source if closed else "",
            received_at=check_in,
            out_received_at=check_out if closed else None,
            late=delay > rules.grace_minutes,
            early_leave=early,
            note="Synthetic demo record",
            created_at=check_in,
            updated_at=check_out if closed else check_in,
        )
        return record, kinds

    def _explain(
        self,
        employee: Any,
        day: dt.date,
        kind: str,
        approver: tuple[Any, Any],
        by: Any,
        today: dt.date,
        opened: int,
        rules: Any,
    ) -> tuple[int, int]:
        user, escalated = approver
        if (
            user is None
            or AttendanceExplanation.objects.filter(
                employee=employee, work_date=day, kind=kind
            ).exists()
        ):
            return 0, 0
        r = roll(employee.employee_code, day, kind, "x", modulo=100)
        if r >= 70:
            return 0, 0  # never explained: the deadline passes and the day counts against pay
        deadline = month_end((day.replace(day=28) + dt.timedelta(days=4)).replace(day=1))
        sent = at(day + dt.timedelta(days=1 + r % 4), 10, 30 + r % 25)
        recent = day >= today - dt.timedelta(days=6)
        if recent:
            sent = at(min(today, day + dt.timedelta(days=1)), 11, 0)
        decided = sent + dt.timedelta(hours=2 + r % 20)
        pending = recent and opened < OPEN_EXPLANATIONS and r % 2 == 0
        if recent and not pending:
            return 0, 0
        status = "pending" if pending else ("accepted" if r < 55 else "rejected")
        reasons = REASONS[kind]
        with clock.frozen(sent):
            explanation = AttendanceExplanation.objects.create(
                employee=employee,
                work_date=day,
                kind=kind,
                reason=reasons[roll(employee.employee_code, day, "why", modulo=len(reasons))],
                status="pending",
                deadline=deadline,
                created_by=by,
            )
        request = write_history_request(
            "attendance.explanation",
            explanation.pk,
            requested_by=by,
            requester_employee_id=employee.pk,
            outcome="pending" if pending else ("approved" if status == "accepted" else "rejected"),
            approver=user,
            submitted_at=sent,
            decided_at=decided,
            comment="" if status != "rejected" else "Not a valid reason; please be on time.",
            escalated_from=escalated,
        )
        explanation.approval_request_id = request.pk
        explanation.status = status
        if not pending:
            explanation.decided_by = user
            explanation.decided_at = decided
        with clock.frozen(decided if not pending else sent):
            explanation.save()
        return 1, int(pending)

    @staticmethod
    def _corrections(
        rows: list[AttendanceRecord],
        approvers: dict[Any, tuple[Any, Any]],
        users: dict[Any, Any],
        hr_user: Any,
        today: dt.date,
    ) -> int:
        """A forgotten check-out: the original stays (auto-closed); a correction fixes it"""
        made = 0
        for original in rows:
            if (
                original.work_date >= today - dt.timedelta(days=2)
                or original.check_out_at is None
                or roll(original.employee.employee_code, original.work_date, "corr", modulo=900)
                != 0
            ):
                continue
            user, escalated = approvers[original.employee_id]
            if user is None:
                continue
            real_out = original.check_out_at
            original.check_out_at = None
            original.check_out_source = ""
            original.out_received_at = None
            original.auto_closed_at = original.check_in_at + dt.timedelta(hours=16)
            original.save(
                update_fields=[
                    "check_out_at",
                    "check_out_source",
                    "out_received_at",
                    "auto_closed_at",
                ]
            )
            asked = at(original.work_date + dt.timedelta(days=1), 10, 20)
            decided = asked + dt.timedelta(hours=5)
            by = users[original.employee_id] or hr_user
            with clock.frozen(asked):
                correction = AttendanceCorrection.objects.create(
                    employee_id=original.employee_id,
                    work_date=original.work_date,
                    requested_check_in_at=original.check_in_at,
                    requested_check_out_at=real_out,
                    reason="Forgot to check out; I left at the usual time.",
                    status="pending",
                    created_by=by,
                )
            request = write_history_request(
                "attendance.correction",
                correction.pk,
                requested_by=by,
                requester_employee_id=original.employee_id,
                outcome="approved",
                approver=user,
                submitted_at=asked,
                decided_at=decided,
                escalated_from=escalated,
            )
            correction.approval_request_id = request.pk
            correction.status = "approved"
            with clock.frozen(decided):
                correction.save()
                AttendanceRecord.objects.create(
                    employee_id=original.employee_id,
                    work_date=original.work_date,
                    check_in_at=original.check_in_at,
                    check_out_at=real_out,
                    source="correction",
                    check_out_source="correction",
                    received_at=decided,
                    out_received_at=decided,
                    late=original.late,
                    early_leave=original.early_leave,
                    correction=correction,
                    created_by=user,
                    note="Approved correction",
                )
            made += 1
        return made
