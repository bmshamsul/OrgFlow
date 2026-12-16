"""Create demo payroll data: salary components, one structure and a salary for every employee by
job level (development and test databases only).

Rows are written directly (the payroll services need the module enabled), so no audit entries are
created for this synthetic data. It never enables the Payroll module, never creates a run and
never touches an employee that already has a salary. Run it after the employees exist; it does
nothing when components already exist."""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.modules.payroll.models import (
    EmployeeSalary,
    SalaryComponent,
    SalaryStructure,
    StructureLine,
)
from orgflow.modules.people.interface import employees

# code, name, kind, calculation, default amount, default percent, order
COMPONENTS: tuple[tuple[str, str, str, str, str | None, str | None, int], ...] = (
    ("HRENT", "House rent", "earning", "percent_of_basic", None, "50", 10),
    ("MEDICAL", "Medical allowance", "earning", "fixed", "1500", None, 20),
    ("CONVEY", "Conveyance", "earning", "fixed", "1000", None, 30),
    ("OT", "Overtime", "earning", "per_overtime_hour", "150", None, 40),
    ("PF", "Provident fund", "deduction", "percent_of_basic", None, "10", 100),
    ("UNPAID", "Unpaid leave", "deduction", "per_unpaid_day", None, None, 110),
    ("ABSENT", "Absence", "deduction", "per_absent_day", None, None, 120),
)

# Monthly basic salary (BDT) by job title, from the Chairman down to the assistants.
BASIC_BY_TITLE: dict[str, str] = {
    "Chairman": "500000",
    "Managing Director": "350000",
    "Head of Sales": "180000",
    "Head of Finance": "180000",
    "Head of HR": "180000",
    "Head of Operations": "180000",
    "Head of IT": "180000",
    "Branch Manager": "150000",
    "Branch Sales Manager": "90000",
    "Software Engineer": "75000",
    "Executive Assistant": "60000",
    "Accountant": "55000",
    "Operations Supervisor": "55000",
    "Accounts Officer": "48000",
    "Sales Executive": "45000",
    "HR Officer": "45000",
    "IT Support Officer": "42000",
    "Branch Accounts Officer": "42000",
    "HR Executive": "40000",
    "Admin & HR Officer": "38000",
    "Operations Executive": "38000",
    "Operations Assistant": "28000",
}
DEFAULT_BASIC = "35000"


class Command(BaseCommand):
    help = "Create demo salary components, a structure and salaries (development and test only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_payroll runs only when ORGFLOW_ENV is development or test."
            )
        if SalaryComponent.objects.exists():
            self.stdout.write("Payroll already has components; nothing created.")
            return
        with transaction.atomic():
            made: dict[str, SalaryComponent] = {}
            for code, name, kind, calculation, amount, percent, order in COMPONENTS:
                made[code] = SalaryComponent.objects.create(
                    code=code,
                    name=name,
                    kind=kind,
                    calculation=calculation,
                    default_amount=Decimal(amount) if amount else None,
                    default_percent=Decimal(percent) if percent else None,
                    order=order,
                )
            structure = SalaryStructure.objects.create(
                name="Standard monthly", description="Basic, allowances, provident fund."
            )
            StructureLine.objects.bulk_create(
                [StructureLine(structure=structure, component=c) for c in made.values()]
            )
            count = 0
            for employee in employees():
                if EmployeeSalary.objects.filter(employee=employee).exists():
                    continue
                EmployeeSalary.objects.create(
                    employee=employee,
                    structure=structure,
                    basic=Decimal(BASIC_BY_TITLE.get(employee.job_title, DEFAULT_BASIC)),
                    effective_from=employee.joined_on or dt.date(2020, 1, 1),
                )
                count += 1
        self.stdout.write(
            f"Created {len(COMPONENTS)} payroll components, 1 structure and {count} salaries "
            "(the Payroll module stays off until you enable it)."
        )
