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
from orgflow.modules.attendance import availability, timeutil
from orgflow.modules.attendance.config import ShiftIndex, get_settings, is_working_weekday
from orgflow.modules.attendance.models import AttendanceRecord, Shift

PRESENT, LATE, INCOMPLETE = "present", "late", "incomplete"
ABSENT, ON_LEAVE, HOLIDAY, WEEKLY_OFF, NOT_YET = (
    "absent",
    "on_leave",
    "holiday",
    "weekly_off",
    "not_yet",
)
STATUSES = (PRESENT, LATE, INCOMPLETE, ABSENT, ON_LEAVE, HOLIDAY, WEEKLY_OFF, NOT_YET)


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
    grace = settings.late_after_minutes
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
                entry.status = (
                    INCOMPLETE if entry.incomplete else LATE if entry.late and working else PRESENT
                )
                entry.late = entry.late and working
            elif day > today:
                continue
            elif day in holidays:
                entry.status = HOLIDAY
            elif not is_working_weekday(shift, day, off):
                entry.status = WEEKLY_OFF
            else:
                needs_leave_check.setdefault(day, []).append(employee.pk)
                entry.status = ABSENT
                pending[(employee.pk, day)] = entry
            result[(employee.pk, day)] = entry
        day += dt.timedelta(days=1)
    for date, candidates in needs_leave_check.items():
        for employee_id in availability.employees_on_leave(candidates, date):
            result[(employee_id, date)].status = ON_LEAVE
    for (_, date), entry in pending.items():
        if entry.status == ABSENT and date == today and entry.shift is not None:
            starts = dt.datetime.combine(date, entry.shift.start_time, tzinfo=zone)
            if moment <= starts + dt.timedelta(minutes=grace):
                entry.status = NOT_YET
    return result
