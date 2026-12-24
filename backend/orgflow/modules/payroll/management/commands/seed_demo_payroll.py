"""Create demo payroll data: salary components, one structure and a salary in BDT for every
employee of the Bangladesh offices by job level (development and test databases only). The
China Head Office staff are not on the Bangladesh payroll and get no salary.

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

from orgflow.modules.payroll.defaults import apply_defaults
from orgflow.modules.payroll.models import (
    EmployeeSalary,
    OvertimePositionRule,
    PayrollSettings,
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

# Monthly basic salary (BDT) by job title for the Bangladesh offices.
BASIC_BY_TITLE: dict[str, str] = {
    "Country Manager Bangladesh": "180000",
    "Head of Sales Bangladesh": "120000",
    "Service Manager": "110000",
    "Finance Manager": "100000",
    "Branch Manager": "100000",
    "HR & Admin Manager": "95000",
    "Warehouse Manager": "85000",
    "Senior Service Engineer": "65000",
    "IT Officer": "60000",
    "Accountant": "55000",
    "Service Engineer": "48000",
    "Sales Executive": "45000",
    "Accounts Officer": "42000",
    "HR Officer": "40000",
    "Service Coordinator": "38000",
    "Sales Coordinator": "35000",
    "Admin Officer": "32000",
    "Storekeeper": "28000",
}
DEFAULT_BASIC = "35000"
PAYROLL_COUNTRY = "BD"


WALLETS = ("bKash", "Nagad", "Rocket", "Upay")
BANKS = (("Demo Bank Ltd", "000000001"), ("Demo Trust Bank", "000000002"))


def seed_payment_data() -> str:
    """Fictional payment methods for the people on the payroll, the banks and wallet providers
    and the example layouts (idempotent; fake numbers only: accounts 0000-DEMO-nnnn and wallets
    in the 0170000nnnn pattern)."""
    from orgflow.modules.payroll.models import EmployeePaymentMethod, PaymentInstitution
    from orgflow.modules.payroll.payment_setup import install_examples

    banks = [
        PaymentInstitution.objects.get_or_create(
            kind="bank", name=name, defaults={"routing_number": routing}
        )[0]
        for name, routing in BANKS
    ]
    wallets = {
        name: PaymentInstitution.objects.get_or_create(kind="wallet", name=name)[0]
        for name in WALLETS
    }
    made = 0
    people = employees().filter(salaries__isnull=False).distinct().order_by("employee_code")
    for index, employee in enumerate(people, start=1):
        if EmployeePaymentMethod.objects.filter(employee=employee).exists():
            continue
        slot = index % 10
        start = employee.joined_on or dt.date(2020, 1, 1)
        common: dict[str, Any] = {"employee": employee, "effective_from": start}
        if slot <= 5:
            bank = banks[index % len(banks)]
            EmployeePaymentMethod.objects.create(
                kind="bank",
                institution=bank,
                branch_name="Demo branch",
                routing_number=bank.routing_number,
                account_name=employee.full_name,
                account_number=f"0000-DEMO-{index:04d}",
                **common,
            )
        elif slot <= 7:
            EmployeePaymentMethod.objects.create(
                kind="mobile_wallet",
                institution=wallets["bKash"],
                wallet_number=f"+880170000{index:04d}",
                account_name=employee.full_name,
                **common,
            )
        elif slot == 8:
            EmployeePaymentMethod.objects.create(
                kind="mobile_wallet",
                institution=wallets["Nagad"],
                wallet_number=f"+880170000{index:04d}",
                account_name=employee.full_name,
                **common,
            )
        elif slot == 9:
            EmployeePaymentMethod.objects.create(kind="cash", **common)
        made += 1
    examples = install_examples()
    return f"Payment: {made} demo payment methods, {examples} example layouts added."


class Command(BaseCommand):
    help = "Create demo salary components, a structure and salaries (development and test only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_payroll runs only when ORGFLOW_ENV is development or test."
            )
        if SalaryComponent.objects.exists():
            self.stdout.write("Payroll already has components; nothing created.")
            self.stdout.write(seed_payment_data())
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
            # Overtime: the company pays a fixed 150.00 an hour; service engineers get 200.00.
            PayrollSettings.objects.update_or_create(
                key="main",
                defaults={"overtime_method": "fixed", "overtime_rate": Decimal("150.00")},
            )
            OvertimePositionRule.objects.get_or_create(
                job_title="Service Engineer", defaults={"rate": Decimal("200.00")}
            )
            structure = SalaryStructure.objects.create(
                name="Standard monthly", description="Basic, allowances, provident fund."
            )
            StructureLine.objects.bulk_create(
                [StructureLine(structure=structure, component=c) for c in made.values()]
            )
            count = 0
            skipped = 0
            for employee in employees().select_related("branch"):
                # A branch of another country is off this payroll; an employee with no branch or a
                # branch with no country recorded (the generic demo data) is on it.
                country = employee.branch.country if employee.branch else ""
                if country and country != PAYROLL_COUNTRY:
                    skipped += 1
                    continue
                if EmployeeSalary.objects.filter(employee=employee).exists():
                    continue
                EmployeeSalary.objects.create(
                    employee=employee,
                    structure=structure,
                    basic=Decimal(BASIC_BY_TITLE.get(employee.job_title, DEFAULT_BASIC)),
                    effective_from=employee.joined_on or dt.date(2020, 1, 1),
                )
                count += 1
        # Income tax, the provident fund and gratuity stay off, the Eid bonus and the tax year
        # stay inactive: the demo payroll is unchanged until HR confirms the statutory values.
        apply_defaults()
        self.stdout.write(seed_payment_data())
        self.stdout.write(
            f"Created {len(COMPONENTS)} payroll components, 1 structure and {count} salaries "
            f"for the Bangladesh offices ({skipped} China Head Office staff are not on the "
            "Bangladesh payroll and have none). The Payroll module stays off until you enable it."
        )
