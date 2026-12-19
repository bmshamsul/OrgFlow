"""Create demo leave types and the Bangladesh public holidays of this and next year
(development and test databases only).

With ``--notice-role-id`` it also creates the leave approval workflow listing those access levels
as notice-only (top management gives notice, PO decision 2026-12-14).
Runs only when the leave tables are empty and never enables the module: enabling Leave is a
choice the person testing makes. The rows are written directly (the leave services need the module
enabled), so no audit entries are created for this synthetic data.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.modules.approvals.interface import seed_notice_only_roles
from orgflow.modules.leave.models import Holiday, LeaveType

TYPES = (
    # name, code, paid, annual days, carry forward, half day, colour
    ("Annual", "AL", True, "18", "5", True, 0),
    ("Sick", "SL", True, "14", "0", False, 1),
    ("Casual", "CL", True, "10", "0", True, 2),
    ("Unpaid", "UL", False, "0", "0", False, 3),
)
# Fixed-date Bangladesh public holidays (month, day, name).
HOLIDAYS = (
    (2, 21, "International Mother Language Day"),
    (3, 26, "Independence Day"),
    (4, 14, "Pohela Boishakh (Bengali New Year)"),
    (5, 1, "May Day"),
    (12, 16, "Victory Day"),
    (12, 25, "Christmas Day"),
)
# The Eid days follow the moon and are announced shortly before; these dates are the expected
# first day of each holiday and only stand in for demonstration (year -> month, day, name).
MOVABLE_HOLIDAYS: dict[int, tuple[tuple[int, int, str], ...]] = {
    2026: ((3, 21, "Eid-ul-Fitr"), (5, 27, "Eid-ul-Adha")),
    2027: ((3, 10, "Eid-ul-Fitr"), (5, 17, "Eid-ul-Adha")),
    2028: ((2, 27, "Eid-ul-Fitr"), (5, 5, "Eid-ul-Adha")),
}


class Command(BaseCommand):
    help = "Create demo leave types and holidays (development and test databases only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--notice-role-id",
            action="append",
            default=[],
            help="An access level whose holders give leave notice instead of asking (repeatable).",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_leave runs only when ORGFLOW_ENV is development or test.")
        if options["notice_role_id"]:
            seed_notice_only_roles("leave.application", options["notice_role_id"])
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
                for holiday_year in (year, year + 1):
                    for month, day, name in (*HOLIDAYS, *MOVABLE_HOLIDAYS.get(holiday_year, ())):
                        Holiday.objects.create(date=dt.date(holiday_year, month, day), name=name)
                        created_holidays += 1
        self.stdout.write(
            f"Created {created_types} leave types and {created_holidays} holidays "
            "(the Leave module stays off until you enable it)."
        )
