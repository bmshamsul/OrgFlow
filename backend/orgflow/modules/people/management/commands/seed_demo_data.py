"""Create synthetic organization data for development and tests (P1-D).

Refuses to run unless ``ORGFLOW_ENV`` is ``development`` or ``test`` and refuses to touch a database
that already has employees. All data is synthetic; every record is created through the services, so
every write is audited.
"""

import datetime as dt
import random
from typing import Any

from django.conf import settings
from django.core.management import call_command, get_commands
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.modules.organization.interface import (
    create_branch,
    create_department,
    create_organization,
    organization,
    update_branch,
    update_department,
)
from orgflow.modules.people.interface import create_employee, employees

FIRST = (
    "Alex",
    "Sam",
    "Rafi",
    "Nadia",
    "Tanvir",
    "Mina",
    "Omar",
    "Lea",
    "Arif",
    "Sara",
    "Jon",
    "Priya",
)
LAST = ("Rahman", "Khan", "Chowdhury", "Ahmed", "Islam", "Hossain", "Das", "Roy", "Smith", "Lee")
TREE = {
    "Operations": ("Logistics", "Facilities"),
    "Finance": ("Accounting", "Payroll Office"),
    "Sales": ("Retail Sales", "Corporate Sales"),
    "Technology": ("Engineering", "IT Support"),
    "People": ("Recruitment",),
}
BRANCHES = (
    ("Head Office", "HQ"),
    ("North Office", "NO"),
    ("South Office", "SO"),
    ("Warehouse", "WH"),
)


class Command(BaseCommand):
    help = "Create a synthetic organization (development and test databases only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--employees", type=int, default=500)
        parser.add_argument("--seed", type=int, default=20261212)

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_data runs only when ORGFLOW_ENV is development or test.")
        count = int(options["employees"])
        if not 1 <= count <= 5000:
            raise CommandError("--employees must be between 1 and 5000.")
        if employees(include_inactive=True).exists():
            raise CommandError("The database already has employees; seed only an empty database.")
        # Synthetic data only; not used for anything security-related.
        rng = random.Random(options["seed"])  # noqa: S311  # nosec B311
        with transaction.atomic():
            if organization() is None:
                create_organization(
                    {
                        "name": "Example Organization",
                        "timezone": "UTC",
                        "language": "en",
                        "weekly_off_days": ["saturday", "sunday"],
                    }
                )
            departments = []
            for parent_name, children in TREE.items():
                parent = create_department({"name": parent_name})
                departments.append(parent)
                departments.extend(
                    create_department({"name": c, "parent_id": parent.pk}) for c in children
                )
            branches = [create_branch({"name": name, "code": code}) for name, code in BRANCHES]
            created: list[Any] = []
            today = dt.date.today()
            for index in range(count):
                # Earlier employees joined earlier (managers before their reports); the newest
                # few joined within the last months, so dashboards have recent hires to show.
                days_ago = int((1 - index / max(count, 1)) ** 1.6 * 6 * 365) + rng.randint(0, 20)
                # A balanced reporting tree: each employee reports to one of the earlier ones.
                manager = created[(index - 1) // 6] if index else None
                created.append(
                    create_employee(
                        {
                            "employee_code": f"E{index + 1:05d}",
                            "first_name": rng.choice(FIRST),
                            "last_name": rng.choice(LAST),
                            "job_title": "Director"
                            if index == 0
                            else rng.choice(("Officer", "Analyst", "Lead")),
                            "work_email": f"employee{index + 1:05d}@example.invalid",
                            "department_id": rng.choice(departments).pk,
                            "branch_id": rng.choice(branches).pk,
                            "manager_id": manager.pk if manager else None,
                            "joined_on": (today - dt.timedelta(days=days_ago)).isoformat(),
                        }
                    )
                )
            # The earliest employee of each department and branch heads it, so manager suggestions
            # (which follow department and branch heads) have something to offer.
            for department in departments:
                first = next((e for e in created if e.department_id == department.pk), None)
                if first is not None:
                    update_department(department.pk, {"head_id": first.pk})
            for branch in branches:
                first = next((e for e in created if e.branch_id == branch.pk), None)
                if first is not None:
                    update_branch(branch.pk, {"head_id": first.pk})
        self.stdout.write(
            f"Created {len(departments)} departments, {len(branches)} branches, {count} employees."
        )
        # Optional modules seed their own demo data through their own command (no import of the
        # module here); nothing is enabled.
        if "seed_demo_leave" in get_commands():
            call_command("seed_demo_leave", stdout=self.stdout)
