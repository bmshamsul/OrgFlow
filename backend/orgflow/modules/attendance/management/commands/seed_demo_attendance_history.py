"""Create about two weeks of synthetic attendance for the demo company (development and test
databases only).

For each active employee and each past working day (organization weekly days off are skipped) it
adds a record, most of them on time, some late, a few missing (absent) and a rare check-in that was
never closed. The numbers come from a hash of the employee code and the date, so the data is the
same on every run. Idempotent: a day that already has a record is left alone, and today is never
touched. Rows are written directly (no audit entries) and the module is not enabled by this command.
"""

import datetime as dt
import hashlib
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.attendance import timeutil
from orgflow.modules.attendance.config import ShiftIndex, get_settings, is_working_weekday
from orgflow.modules.attendance.models import AttendanceRecord
from orgflow.modules.people.interface import employees


def _roll(*parts: Any, modulo: int) -> int:
    digest = hashlib.sha256("|".join(str(p) for p in parts).encode()).digest()
    return int.from_bytes(digest[:4], "big") % modulo


class Command(BaseCommand):
    help = "Create synthetic attendance for the last two weeks (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--days", type=int, default=14, help="How many past days (1 to 60).")

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_attendance_history runs only when ORGFLOW_ENV is development or test."
            )
        days = options["days"]
        if not 1 <= days <= 60:
            raise CommandError("--days must be from 1 to 60.")
        zone = timeutil.zone()
        today = clock.now().astimezone(zone).date()
        start = today - dt.timedelta(days=days)
        people = list(employees())
        shifts = ShiftIndex.load([e.pk for e in people], start, today)
        settings_row = get_settings()
        grace = settings_row.late_after_minutes
        early_minutes = settings_row.early_leave_minutes
        off = timeutil.weekly_off_indexes()
        now = clock.now()
        existing = set(
            AttendanceRecord.objects.filter(work_date__gte=start, work_date__lt=today).values_list(
                "employee_id", "work_date"
            )
        )
        created = 0
        with transaction.atomic():
            for employee in people:
                for offset in range(days):
                    day = start + dt.timedelta(days=offset)
                    shift = shifts.shift(employee.pk, day)
                    if (
                        day >= today
                        or (employee.pk, day) in existing
                        or (employee.joined_on and day < employee.joined_on)
                        or not is_working_weekday(shift, day, off)
                    ):
                        continue
                    code = employee.employee_code
                    kind = _roll(code, day, "kind", modulo=100)
                    if kind < 5:
                        continue  # absent
                    start_time = shift.start_time if shift else dt.time(9, 0)
                    end_time = shift.end_time if shift else dt.time(18, 0)
                    late = kind >= 88
                    if late:
                        minutes = grace + 5 + _roll(code, day, "late", modulo=45)
                    else:
                        minutes = _roll(code, day, "early", modulo=grace + 11) - 10
                    check_in = dt.datetime.combine(day, start_time, tzinfo=zone) + dt.timedelta(
                        minutes=minutes
                    )
                    unclosed = kind == 5
                    left = _roll(code, day, "out", modulo=90) - 30
                    check_out = dt.datetime.combine(day, end_time, tzinfo=zone) + dt.timedelta(
                        minutes=left
                    )
                    AttendanceRecord.objects.create(
                        employee=employee,
                        work_date=day,
                        check_in_at=check_in,
                        check_out_at=None if unclosed else check_out,
                        auto_closed_at=check_in + dt.timedelta(hours=16) if unclosed else None,
                        source="mobile",
                        check_out_source="" if unclosed else "mobile",
                        received_at=check_in,
                        out_received_at=None if unclosed else check_out,
                        late=late,
                        early_leave=not unclosed and left < -early_minutes,
                        note="Synthetic demo record",
                    )
                    created += 1
        self.stdout.write(
            f"Created {created} synthetic attendance records for the last {days} days "
            f"(as of {now:%Y-%m-%d}); existing days were left alone."
        )
