"""What each day means for pay, kept per person and day.

``daystatus.compute`` is the one place that applies the rules. This module keeps its result for
the days that are over (``AttendanceDayOutcome``) so Payroll and reports read one stable answer,
and recomputes it when something that can change it changes: an explanation is sent or decided
(``explanations``), and every hour for the last weeks (the ``attendance.refresh_outcomes`` job:
records, leave, holidays and deadlines all move without a call into Attendance).
"""

import datetime as dt
import uuid
from collections import Counter
from collections.abc import Collection, Sequence
from typing import Any

from django.db import transaction

from orgflow.common import clock
from orgflow.modules.attendance import daystatus, timeutil
from orgflow.modules.attendance.models import AttendanceDayOutcome

WINDOW_DAYS = 62


def refresh(employees: Sequence[Any], start: dt.date, end: dt.date) -> int:
    """Recompute the outcome of the days from ``start`` to ``end`` (up to today) for these
    people. Returns the number of days kept."""
    through = min(end, timeutil.today())
    if through < start or not employees:
        return 0
    days = daystatus.compute(employees, start, through)
    today = timeutil.today()
    # Today is not over: a person who has not checked in yet is not counted absent.
    kept = {
        key: day
        for key, day in days.items()
        if day.classification
        and day.status != daystatus.NOT_YET
        and not (day.date == today and day.classification == daystatus.ABSENT_UNAPPROVED)
    }
    with transaction.atomic():
        existing = {
            (row.employee_id, row.work_date): row
            for row in AttendanceDayOutcome.objects.filter(
                employee_id__in=[e.pk for e in employees], work_date__range=(start, through)
            )
        }
        create: list[AttendanceDayOutcome] = []
        change: list[AttendanceDayOutcome] = []
        for (employee_id, date), day in kept.items():
            row = existing.get((employee_id, date))
            if row is None:
                create.append(
                    AttendanceDayOutcome(
                        employee_id=employee_id,
                        work_date=date,
                        classification=day.classification,
                        outcome=day.outcome,
                    )
                )
            elif (row.classification, row.outcome) != (day.classification, day.outcome):
                row.classification, row.outcome = day.classification, day.outcome
                row.updated_at = clock.now()
                change.append(row)
        AttendanceDayOutcome.objects.bulk_create(create, ignore_conflicts=True)
        AttendanceDayOutcome.objects.bulk_update(
            change, ["classification", "outcome", "updated_at"]
        )
        stale = [pk for key, row in existing.items() if key not in kept for pk in (row.pk,)]
        if stale:
            AttendanceDayOutcome.objects.filter(pk__in=stale).delete()
    return len(kept)


def counts(
    employee_ids: Collection[uuid.UUID], start: dt.date, end: dt.date
) -> dict[uuid.UUID, dict[str, int]]:
    """Per person, for the days from ``start`` to ``end`` (up to today), after a refresh:

    ``late_count`` days that count as late (late, or very late with an accepted explanation),
    ``half_days``, ``absent_unapproved_days`` (no check-in, no leave, a working day) and
    ``policy_absent_days`` (a day lost to a very late arrival and an early leave together).
    """
    from orgflow.modules.people.interface import employees as people_employees

    ids = list(employee_ids)
    if not ids:
        return {}
    people = list(people_employees(include_inactive=True).filter(pk__in=ids))
    through = min(end, timeutil.today())
    if through < start:
        return {}
    for offset in range(0, len(people), 200):
        refresh(people[offset : offset + 200], start, through)
    result: dict[uuid.UUID, Counter[str]] = {}
    for row in AttendanceDayOutcome.objects.filter(
        employee_id__in=ids, work_date__range=(start, through)
    ):
        bucket = result.setdefault(row.employee_id, Counter())
        if row.outcome == daystatus.OUTCOME_LATE:
            bucket["late_count"] += 1
        elif row.outcome == daystatus.HALF_DAY:
            bucket["half_days"] += 1
        elif row.outcome == daystatus.OUTCOME_ABSENT:
            if row.classification == daystatus.ABSENT_UNAPPROVED:
                bucket["absent_unapproved_days"] += 1
            else:
                bucket["policy_absent_days"] += 1
    fields = ("late_count", "half_days", "absent_unapproved_days", "policy_absent_days")
    return {
        employee_id: {name: bucket[name] for name in fields}
        for employee_id, bucket in result.items()
    }


def refresh_recent() -> int:
    """The hourly job: recompute the last weeks of every active employee."""
    from orgflow.modules.people.interface import employees as people_employees

    today = timeutil.today()
    start = today - dt.timedelta(days=WINDOW_DAYS)
    people = list(people_employees())
    total = 0
    for offset in range(0, len(people), 200):
        total += refresh(people[offset : offset + 200], start, today)
    return total
