"""The status of a person on a day, from records, shifts, holidays and leave (never stored).

Statuses: ``present``, ``late``, ``incomplete`` (checked in, no check-out), ``absent`` (a working
day without a record and without approved leave), ``on_leave``, ``holiday``, ``weekly_off`` and,
for today only, ``not_yet`` (the shift has not started). Days after today and days outside the
person's employment have no status.

Records on a holiday or weekly day off show as ``present`` with ``off_day_work`` set; reports count
them apart from working days. Approved corrections supersede the originals of their work date: the
latest correction of a day replaces the originals in the status and the totals, while the originals
stay visible in ``records`` (BR-41).
"""

import datetime as dt
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from orgflow.common import clock
from orgflow.modules.attendance import availability, policy, timeutil
from orgflow.modules.attendance.config import ShiftIndex, get_settings, is_working_weekday
from orgflow.modules.attendance.models import AttendanceExplanation, AttendanceRecord, Shift

PRESENT, LATE, INCOMPLETE = "present", "late", "incomplete"
ABSENT, ON_LEAVE, HOLIDAY, WEEKLY_OFF, NOT_YET = (
    "absent",
    "on_leave",
    "holiday",
    "weekly_off",
    "not_yet",
)
STATUSES = (PRESENT, LATE, INCOMPLETE, ABSENT, ON_LEAVE, HOLIDAY, WEEKLY_OFF, NOT_YET)

# What the rules say about a working day (``Day.classification``).
ON_TIME, VERY_LATE, EARLY_LEAVE, BOTH = "on_time", "very_late", "early_leave", "both"
ABSENT_UNAPPROVED = "absent_unapproved"
CLASSIFICATIONS = (
    ON_TIME,
    LATE,
    VERY_LATE,
    EARLY_LEAVE,
    BOTH,
    ABSENT_UNAPPROVED,
    ON_LEAVE,
    HOLIDAY,
    WEEKLY_OFF,
)

# What a day means for pay (``Day.outcome``); empty when it is not a day of work.
NORMAL, OUTCOME_LATE, HALF_DAY, OUTCOME_ABSENT, PENDING = (
    "normal",
    "late",
    "half_day",
    "absent",
    "pending",
)
OUTCOMES = (NORMAL, OUTCOME_LATE, HALF_DAY, OUTCOME_ABSENT, PENDING)


@dataclass
class Day:
    employee_id: uuid.UUID
    date: dt.date
    status: str
    shift: Shift | None = None
    late: bool = False
    early_leave: bool = False
    incomplete: bool = False
    open: bool = False
    off_day_work: bool = False
    worked_minutes: int = 0
    check_in_at: dt.datetime | None = None
    check_out_at: dt.datetime | None = None
    flagged: bool = False  # outside the check-in area, or sent from the offline queue
    adjusted: bool = False  # an approved correction replaces the original records
    # The rules (policy.py): what the day was, what it means for pay and where the explanations
    # stand. ``needs`` lists the kinds that still wait for an explanation to be sent.
    classification: str = ""
    outcome: str = ""
    late_minutes: int = 0
    early_minutes: int = 0
    needs: list[str] = field(default_factory=list)
    explain_by: dt.date | None = None
    explanations: dict[str, AttendanceExplanation] = field(default_factory=dict)
    records: list[AttendanceRecord] = field(default_factory=list)
    effective: list[AttendanceRecord] = field(default_factory=list)

    @property
    def counts_as_present(self) -> bool:
        return self.status in (PRESENT, LATE, INCOMPLETE) and not self.off_day_work


def _effective(group: list[AttendanceRecord]) -> tuple[list[AttendanceRecord], bool]:
    corrections = [r for r in group if r.source == AttendanceRecord.Source.CORRECTION]
    if corrections:
        latest = max(corrections, key=lambda r: (r.created_at, str(r.pk)))
        return [latest], True
    return sorted(group, key=lambda r: r.check_in_at), False


# A break is unpaid time inside the day: it is deducted once, and only from a stay long enough to
# include it (working assumption, recorded in the phase 2 plan).
BREAK_APPLIES_FROM_MINUTES = 300


def _worked_minutes(effective: list[AttendanceRecord], shift: Shift | None) -> int:
    total = 0.0
    for r in effective:
        if r.check_out_at is not None:
            total += (r.check_out_at - r.check_in_at).total_seconds() / 60
    minutes = int(total)
    if shift is not None and minutes >= BREAK_APPLIES_FROM_MINUTES:
        minutes -= shift.break_minutes
    return minutes


def _classify(
    entry: Day,
    rules: policy.Policy,
    explanations: dict[tuple[uuid.UUID, dt.date, str], AttendanceExplanation],
    today: dt.date,
    zone: Any,
) -> None:
    """Fill the rule fields of a working day on which the person worked."""
    shift = entry.shift
    first = entry.effective[0].check_in_at if entry.effective else None
    if shift is None or first is None:
        entry.classification = ON_TIME
        entry.outcome = NORMAL
        return
    start = dt.datetime.combine(entry.date, shift.start_time, tzinfo=zone)
    end_day = entry.date + dt.timedelta(days=1 if shift.crosses_midnight else 0)
    end = dt.datetime.combine(end_day, shift.end_time, tzinfo=zone)
    minutes_late = max(0, int((first - start).total_seconds() // 60))
    late = first > start + dt.timedelta(minutes=rules.grace_minutes)
    very_late = first > start + dt.timedelta(minutes=rules.very_late_minutes)
    left = entry.check_out_at
    early = (
        left is not None
        and not entry.incomplete
        and left < end - dt.timedelta(minutes=rules.early_leave_minutes)
    )
    entry.late = late
    entry.early_leave = early
    entry.late_minutes = minutes_late
    entry.early_minutes = max(0, int((end - left).total_seconds() // 60)) if early and left else 0
    if very_late and early:
        entry.classification = BOTH
    elif very_late:
        entry.classification = VERY_LATE
    elif early:
        entry.classification = EARLY_LEAVE
    else:
        entry.classification = LATE if late else ON_TIME
    # Kinds whose lack of an explanation costs pay.
    needed: list[str] = []
    if very_late and rules.explain_very_late:
        needed.append(AttendanceExplanation.Kind.VERY_LATE)
    if early and rules.explain_early_leave:
        needed.append(AttendanceExplanation.Kind.EARLY_LEAVE)
    entry.explain_by = rules.deadline(entry.date) if needed else None
    over = entry.explain_by is not None and today > entry.explain_by
    for both in (AttendanceExplanation.Kind.VERY_LATE, AttendanceExplanation.Kind.EARLY_LEAVE):
        sent = explanations.get((entry.employee_id, entry.date, both))
        if sent is not None:
            entry.explanations[both] = sent
    penalties = 0
    waiting = False
    for kind in needed:
        found = entry.explanations.get(kind)
        state = found.status if found is not None else None
        if state == AttendanceExplanation.Status.ACCEPTED:
            continue
        if state in (AttendanceExplanation.Status.REJECTED, AttendanceExplanation.Status.EXPIRED):
            penalties += 1
        elif over:
            penalties += 1
        else:
            waiting = True
            if found is None:
                entry.needs.append(kind)
    if penalties >= 2:
        entry.outcome = OUTCOME_ABSENT
    elif penalties == 1:
        entry.outcome = HALF_DAY
    elif waiting:
        entry.outcome = PENDING
    elif late:
        entry.outcome = OUTCOME_LATE
    else:
        entry.outcome = NORMAL


def compute(
    employees: Sequence[Any],
    start: dt.date,
    end: dt.date,
    *,
    now: dt.datetime | None = None,
) -> dict[tuple[uuid.UUID, dt.date], Day]:
    """The days from ``start`` to ``end`` of every employee, keyed by (employee id, date). The
    number of queries does not depend on the number of employees."""
    moment = now or clock.now()
    zone = timeutil.zone()
    today = moment.astimezone(zone).date()
    ids = [e.pk for e in employees]
    result: dict[tuple[uuid.UUID, dt.date], Day] = {}
    if not ids or end < start:
        return result
    grouped: dict[tuple[uuid.UUID, dt.date], list[AttendanceRecord]] = {}
    for row in AttendanceRecord.objects.filter(
        employee_id__in=ids, work_date__range=(start, end)
    ).order_by("check_in_at", "id"):
        grouped.setdefault((row.employee_id, row.work_date), []).append(row)
    shifts = ShiftIndex.load(ids, start, end)
    holidays = availability.holidays_between(start, end)
    off = timeutil.weekly_off_indexes()
    settings = get_settings()
    explanations = {
        (row.employee_id, row.work_date, row.kind): row
        for row in AttendanceExplanation.objects.filter(
            employee_id__in=ids, work_date__range=(start, end)
        )
    }
    stale_open = dt.timedelta(hours=settings.auto_close_after_hours)
    needs_leave_check: dict[dt.date, list[uuid.UUID]] = {}
    pending: dict[tuple[uuid.UUID, dt.date], Day] = {}
    day = start
    while day <= end:
        for employee in employees:
            if employee.joined_on and day < employee.joined_on:
                continue
            if employee.left_on and day > employee.left_on:
                continue
            shift = shifts.shift(employee.pk, day)
            group = grouped.get((employee.pk, day), [])
            entry = Day(employee.pk, day, "", shift=shift, records=group)
            working = day not in holidays and is_working_weekday(shift, day, off)
            if group:
                effective, adjusted = _effective(group)
                entry.effective, entry.adjusted = effective, adjusted
                entry.open = any(
                    r.check_out_at is None and r.auto_closed_at is None for r in effective
                )
                entry.incomplete = any(
                    r.check_out_at is None
                    and (r.auto_closed_at is not None or moment - r.check_in_at > stale_open)
                    for r in effective
                )
                entry.late = effective[0].late
                closed = [r for r in effective if r.check_out_at is not None]
                entry.early_leave = bool(closed) and closed[-1].early_leave
                entry.check_in_at = effective[0].check_in_at
                entry.check_out_at = (
                    closed[-1].check_out_at
                    if closed and not entry.open and not entry.incomplete
                    else None
                )
                entry.worked_minutes = _worked_minutes(effective, shift)
                entry.flagged = any(
                    r.outside_geofence_in or r.outside_geofence_out or r.offline for r in effective
                )
                entry.off_day_work = not working
                if working:
                    _classify(entry, policy.resolve(shift, settings), explanations, today, zone)
                else:
                    entry.late = entry.early_leave = False
                entry.status = INCOMPLETE if entry.incomplete else LATE if entry.late else PRESENT
            elif day > today:
                continue
            elif day in holidays:
                entry.status = HOLIDAY
                entry.classification = HOLIDAY
            elif not is_working_weekday(shift, day, off):
                entry.status = WEEKLY_OFF
                entry.classification = WEEKLY_OFF
            else:
                needs_leave_check.setdefault(day, []).append(employee.pk)
                entry.status = ABSENT
                pending[(employee.pk, day)] = entry
            result[(employee.pk, day)] = entry
        day += dt.timedelta(days=1)
    for date, candidates in needs_leave_check.items():
        for employee_id in availability.employees_on_leave(candidates, date):
            leave_entry = result[(employee_id, date)]
            leave_entry.status = ON_LEAVE
            leave_entry.classification = ON_LEAVE
    for (_, date), entry in pending.items():
        if entry.status == ABSENT and date == today and entry.shift is not None:
            starts = dt.datetime.combine(date, entry.shift.start_time, tzinfo=zone)
            grace = policy.resolve(entry.shift, settings).grace_minutes
            if moment <= starts + dt.timedelta(minutes=grace):
                entry.status = NOT_YET
        if entry.status == ABSENT:
            entry.classification = ABSENT_UNAPPROVED
            entry.outcome = OUTCOME_ABSENT
    return result
