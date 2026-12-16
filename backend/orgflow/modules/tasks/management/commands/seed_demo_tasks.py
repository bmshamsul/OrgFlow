"""Create a few demo tasks across the hierarchy (development and test databases only): every
person with an account gets one task from their manager (or from themself) and a few have a second
that is overdue or due tomorrow, so the views and reminders have something to show.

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

TITLES = (
    "Send the weekly report",
    "Review the branch targets",
    "Update the contact list",
    "Prepare the monthly meeting",
    "Check supplier invoices",
    "Follow up with customers",
)
PRIORITIES = ("normal", "high", "low", "urgent")


class Command(BaseCommand):
    help = "Create demo tasks (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_tasks runs only when ORGFLOW_ENV is development or test.")
        today = dt.date.today()
        users = list(
            User.objects.filter(employee__isnull=False, is_active=True)
            .select_related("employee", "employee__manager")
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
                        title=TITLES[(index + step) % len(TITLES)],
                        description="Demo task.",
                        assignee=user.employee,
                        created_by=boss,
                        creator_employee=boss.employee,
                        priority=PRIORITIES[(index + step) % len(PRIORITIES)],
                        due_on=today + dt.timedelta(days=offset),
                    )
                    made += 1
        self.stdout.write(f"Created {made} tasks (the module stays off until you enable it).")
