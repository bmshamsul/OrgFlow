"""Create the demo attendance setup: a General shift (09:00 to 18:00, 60 minute break) as the
default shift, and check-in areas around the Dhaka Office (Tejgaon) and the Chittagong Sales Office
(Agrabad) (development and test databases only). The China Head Office has no check-in area.

Runs only when no shift exists and never enables the module: enabling Attendance is a choice the
person testing makes. The rows are written directly (the services need the module enabled), so no
audit entries are created for this synthetic data. The positions are made-up points near
those districts.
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

# branch code, latitude, longitude, radius in metres
AREAS = (
    ("DHK", "23.763900", "90.392600", 200),  # Tejgaon Industrial Area, Dhaka
    ("CTG", "22.325400", "91.811600", 150),  # Agrabad Commercial Area, Chattogram
)


class Command(BaseCommand):
    help = "Create the demo shift and the Dhaka and Chittagong check-in areas (dev and test)."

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
            for code, latitude, longitude, radius in AREAS:
                branch = branches().filter(code=code).first()
                if branch is None or BranchGeofence.objects.filter(branch=branch).exists():
                    continue
                BranchGeofence.objects.create(
                    branch=branch,
                    latitude=Decimal(latitude),
                    longitude=Decimal(longitude),
                    radius_m=radius,
                )
                fence += 1
        self.stdout.write(
            f"Created the General shift (default) and {fence} check-in areas "
            "(the Attendance module stays off until you enable it)."
        )
