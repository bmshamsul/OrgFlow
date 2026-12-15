"""Create the demo attendance setup: a General shift (09:00 to 18:00, 60 minute break) as the
default shift, and a check-in area around the Head Office branch (development and test databases
only).

Runs only when no shift exists and never enables the module: enabling Attendance is a choice the
person testing makes. The rows are written directly (the services need the module enabled), so no
audit entries are created for this synthetic data. The position is a made-up point in Dhaka.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.modules.attendance.config import get_settings
from orgflow.modules.attendance.models import BranchGeofence, Shift
from orgflow.modules.organization.interface import branches


class Command(BaseCommand):
    help = "Create the demo shift and Head Office check-in area (development and test only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_attendance runs only when ORGFLOW_ENV is development or test."
            )
        with transaction.atomic():
            if Shift.objects.exists():
                self.stdout.write("Shifts already exist; nothing created.")
                return
            general = Shift.objects.create(
                name="General",
                start_time=dt.time(9, 0),
                end_time=dt.time(18, 0),
                break_minutes=60,
            )
            current = get_settings()
            current.default_shift = general
            current.save()
            fence = 0
            head_office = (
                branches().filter(code="HO").first() or branches().order_by("name").first()
            )
            if (
                head_office is not None
                and not BranchGeofence.objects.filter(branch=head_office).exists()
            ):
                BranchGeofence.objects.create(
                    branch=head_office,
                    latitude=Decimal("23.780800"),
                    longitude=Decimal("90.416100"),
                    radius_m=200,
                )
                fence = 1
        self.stdout.write(
            f"Created the General shift (default) and {fence} check-in area "
            "(the Attendance module stays off until you enable it)."
        )
