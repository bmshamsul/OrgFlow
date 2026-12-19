"""Create a few demo tasks across the ZOJE teams (development and test databases only): every
person with an account gets one task from their manager (or from themself), chosen by the
department they work in (service visits, follow-up quotes, stock counts and so on), and a few
have a second that is overdue or due tomorrow, so the views and reminders have something to show.

Runs only when no task exists and never enables the module. The rows are written directly (the
services need the module enabled), so no audit entries are created for this synthetic data.
"""

import datetime as dt
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.modules.accounts.interface import User
from orgflow.modules.tasks.models import Task

TITLES: dict[str, tuple[str, ...]] = {
    "Sales": (
        "Follow up the quotation sent to Gazipur Apparels",
        "Send the revised quotation to Savar Knitwear",
        "Call Ashulia Fashion Wear about the demo visit",
        "Update the dealer contact list",
    ),
    "Technical Service": (
        "Service visit: Narayanganj Garments, 12 lockstitch machines",
        "Installation check at the Gazipur factory",
        "Write the service visit report",
        "Order belts and needles for the next visits",
    ),
    "Spare Parts & Warehouse": (
        "Count the spare parts kits in stock",
        "Check the incoming shipment from Taizhou",
        "Prepare the parts for the Gazipur installation",
    ),
    "Finance & Accounts": (
        "Chase the overdue invoices",
        "Prepare the monthly expense report",
        "Pay the approved expense claims",
    ),
    "HR & Admin": (
        "Update the attendance sheet for the month",
        "Prepare the Eid holiday notice",
        "Renew the office insurance",
    ),
    "IT": ("Set up the new laptops", "Back up the file server", "Review the VPN accounts"),
    "Management": (
        "Prepare the monthly review with the China head office",
        "Review the branch targets",
        "Approve the showroom budget",
    ),
}
PRIORITIES = ("normal", "high", "low", "urgent")


def _title(employee: Any, number: int) -> str:
    department = employee.department.name if employee.department else "Management"
    titles = TITLES.get(department, TITLES["Management"])
    return titles[number % len(titles)]


class Command(BaseCommand):
    help = "Create demo tasks (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_tasks runs only when ORGFLOW_ENV is development or test.")
        today = dt.date.today()
        users = list(
            User.objects.filter(employee__isnull=False, is_active=True)
            .select_related("employee", "employee__manager", "employee__department")
            .order_by("email")
        )
        made = 0
        with transaction.atomic():
            if Task.objects.exists():
                self.stdout.write("Tasks already exist; nothing created.")
                return
            by_employee = {u.employee_id: u for u in users}
            for index, user in enumerate(users):
                if user.employee is None:
                    continue
                boss = by_employee.get(user.employee.manager_id) or user
                offsets = [3 + index % 6]
                if index % 3 == 0:
                    offsets.append(-2)  # overdue
                if index % 4 == 0:
                    offsets.append(1)  # due tomorrow
                for step, offset in enumerate(offsets):
                    Task.objects.create(
                        title=_title(user.employee, index + step),
                        description="Demo task.",
                        assignee=user.employee,
                        created_by=boss,
                        creator_employee=boss.employee,
                        priority=PRIORITIES[(index + step) % len(PRIORITIES)],
                        due_on=today + dt.timedelta(days=offset),
                    )
                    made += 1
        self.stdout.write(f"Created {made} tasks (the module stays off until you enable it).")
