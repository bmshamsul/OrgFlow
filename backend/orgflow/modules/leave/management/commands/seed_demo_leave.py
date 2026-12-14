"""Create demo leave types and this year's holidays (development and test databases only).

Runs only when the leave tables are empty and never enables the module: enabling Leave is a
choice the person testing makes. The rows are written directly (the leave services need the module
enabled), so no audit entries are created for this synthetic data.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.modules.leave.models import Holiday, LeaveType

TYPES = (
    # name, code, paid, annual days, carry forward, half day, colour
    ("Annual", "AL", True, "18", "5", True, 0),
    ("Sick", "SL", True, "14", "0", False, 1),
    ("Casual", "CL", True, "10", "0", True, 2),
    ("Unpaid", "UL", False, "0", "0", False, 3),
)
HOLIDAYS = (
    (1, 1, "New Year's Day"),
    (5, 1, "Labour Day"),
    (12, 16, "Victory Day"),
    (12, 25, "Christmas Day"),
)


class Command(BaseCommand):
    help = "Create demo leave types and holidays (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_leave runs only when ORGFLOW_ENV is development or test.")
        year = dt.date.today().year
        with transaction.atomic():
            created_types = created_holidays = 0
            if not LeaveType.objects.exists():
                for name, code, paid, days, carry, half, color in TYPES:
                    LeaveType.objects.create(
                        name=name,
                        code=code,
                        paid=paid,
                        annual_days=Decimal(days),
                        carry_forward_max=Decimal(carry),
                        allows_half_day=half,
                        color=color,
                    )
                    created_types += 1
            if not Holiday.objects.exists():
                for month, day, name in HOLIDAYS:
                    Holiday.objects.create(date=dt.date(year, month, day), name=name)
                    created_holidays += 1
        self.stdout.write(
            f"Created {created_types} leave types and {created_holidays} holidays "
            "(the Leave module stays off until you enable it)."
        )
