"""Create demo Finance data (development and test databases only): six expense categories, the
large-claim amount, an annual budget for every department, a few expense claims in different states
and three advances.

Rows are written directly (the Finance services need the module enabled), so no audit entries
are created for this synthetic data, and the module stays off until the person testing enables
it. Claims and advances are attached to people of the ZOJE demo company by name; a person who
does not exist is skipped, so the command also runs on other demo databases. Seeded claims have no
approval request (they start in their final state). Runs only when no category exists.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.modules.finance.base import currency, today
from orgflow.modules.finance.models import (
    Advance,
    AdvanceRepayment,
    Budget,
    BudgetLine,
    ExpenseCategory,
    ExpenseClaim,
    ExpenseItem,
    FinanceSettings,
    History,
    NumberCounter,
    Reimbursement,
    ReimbursementLine,
)
from orgflow.modules.organization.interface import departments
from orgflow.modules.people.interface import employees

# name, code, receipt needed above, daily limit, monthly limit
CATEGORIES: tuple[tuple[str, str, str | None, str | None, str | None], ...] = (
    ("Travel", "TRAVEL", "1000", None, None),
    ("Customer visits", "VISITS", "1000", None, "40000"),
    ("Fuel", "FUEL", "0", None, "25000"),
    ("Meals", "MEALS", "500", "1500", "20000"),
    ("Courier & freight", "COURIER", "300", None, None),
    ("Office supplies", "OFFICE", "500", None, None),
)
LARGE_CLAIM = "20000"
ANNUAL: dict[str, tuple[tuple[str, str], tuple[str, str]]] = {
    # department name -> two (category code, allocation) lines
    "Sales": (("TRAVEL", "600000"), ("VISITS", "300000")),
    "Technical Service": (("FUEL", "400000"), ("TRAVEL", "250000")),
    "Spare Parts & Warehouse": (("COURIER", "300000"), ("FUEL", "120000")),
    "Finance & Accounts": (("OFFICE", "60000"), ("COURIER", "40000")),
    "HR & Admin": (("OFFICE", "120000"), ("MEALS", "50000")),
    "Management": (("TRAVEL", "500000"), ("OFFICE", "100000")),
}
DEFAULT_LINES = (("OFFICE", "80000"), ("COURIER", "20000"))


def _person(first: str, last: str) -> Any:
    return employees().filter(first_name=first, last_name=last).select_related("department").first()


class Command(BaseCommand):
    help = "Create demo Finance data (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_finance runs only when ORGFLOW_ENV is development or test."
            )
        with transaction.atomic():
            if ExpenseCategory.objects.exists():
                self.stdout.write("Finance data already exists; nothing created.")
                return
            categories = {
                code: ExpenseCategory.objects.create(
                    name=name,
                    code=code,
                    requires_receipt_above=Decimal(receipt) if receipt is not None else None,
                    daily_limit=Decimal(daily) if daily else None,
                    monthly_limit=Decimal(monthly) if monthly else None,
                )
                for name, code, receipt, daily, monthly in CATEGORIES
            }
            FinanceSettings.objects.update_or_create(
                key="default", defaults={"large_claim_threshold": Decimal(LARGE_CLAIM)}
            )
            if self._any_user() is None:
                self.stdout.write(
                    f"Created {len(categories)} expense categories; budgets, claims and advances "
                    "need a user account and were skipped."
                )
                return
            made_budgets = self._budgets(categories)
            claims, advances = self._records(categories)
        self.stdout.write(
            f"Created {len(categories)} expense categories, {made_budgets} budgets, {claims} "
            f"expense claims and {advances} advances (the Finance module stays off until you "
            "enable it)."
        )

    def _budgets(self, categories: dict[str, ExpenseCategory]) -> int:
        year = today().year
        count = 0
        for department in departments():
            lines = ANNUAL.get(department.name, DEFAULT_LINES)
            budget = Budget.objects.create(
                name=f"{department.name} {year}",
                department=department,
                owner_id=department.head_id,
                currency=currency(),
                start_date=dt.date(year, 1, 1),
                end_date=dt.date(year, 12, 31),
                status=Budget.Status.ACTIVE,
                created_by=self._any_user(),
            )
            for code, amount in lines:
                BudgetLine.objects.create(
                    budget=budget, category=categories[code], allocated=Decimal(amount)
                )
            count += 1
        return count

    @staticmethod
    def _any_user() -> Any:
        from orgflow.modules.accounts.interface import User

        return User.objects.order_by("created_at").first()

    def _claim(
        self,
        person: Any,
        title: str,
        status: str,
        items: list[tuple[int, str, str, str]],
        *,
        number: int | None,
        category: dict[str, ExpenseCategory],
    ) -> ExpenseClaim:
        day = today()
        total = sum((Decimal(a) for _, _, _, a in items), Decimal("0.00"))
        stamp = dt.datetime.combine(day - dt.timedelta(days=6), dt.time(9, 0), tzinfo=dt.UTC)
        claim = ExpenseClaim.objects.create(
            number=f"EXP-{day.year}-{number:05d}" if number else "",
            employee=person,
            title=title,
            status=status,
            total=total,
            currency=currency(),
            department_id=person.department_id if status != "draft" else None,
            branch_id=person.branch_id if status != "draft" else None,
            submitted_at=stamp if status != "draft" else None,
            approved_at=stamp if status in ("approved", "reimbursed") else None,
            reimbursed_at=stamp if status == "reimbursed" else None,
            created_by=self._any_user(),
        )
        for position, (days_ago, code, description, amount) in enumerate(items):
            ExpenseItem.objects.create(
                claim=claim,
                position=position,
                date=day - dt.timedelta(days=days_ago),
                category=category[code],
                description=description,
                amount=Decimal(amount),
            )
        History.objects.create(
            subject_type="finance.expense_claim", subject_id=claim.pk, to_status=status
        )
        return claim

    def _records(self, categories: dict[str, ExpenseCategory]) -> tuple[int, int]:
        day = today()
        made = 0
        counter = 0
        wanted: tuple[tuple[str, str, str, str, list[tuple[int, str, str, str]]], ...] = (
            (
                "Mitu",
                "Das",
                "Customer visit to Gazipur Apparels",
                "approved",
                [
                    (9, "VISITS", "Microbus to Gazipur and back", "2500"),
                    (9, "MEALS", "Lunch with the purchase manager", "900"),
                ],
            ),
            (
                "Sohel",
                "Rana",
                "Service visits in Savar",
                "reimbursed",
                [(20, "FUEL", "Motorbike fuel", "2400"), (20, "TRAVEL", "Bus fare", "1100")],
            ),
            (
                "Kamrul",
                "Islam",
                "Courier of spare parts to Chattogram",
                "draft",
                [(2, "COURIER", "Parcel to the Chattogram showroom", "1850")],
            ),
            (
                "Shirin",
                "Akter",
                "Customer dinner, Chattogram EPZ",
                "rejected",
                [(14, "MEALS", "Dinner for four", "4500")],
            ),
            (
                "Rezaul",
                "Karim",
                "Site survey, Gazipur factory",
                "approved",
                [
                    (5, "TRAVEL", "Car hire for the survey", "3600"),
                    (5, "FUEL", "Fuel", "1800"),
                ],
            ),
        )
        for first, last, title, status, items in wanted:
            person = _person(first, last)
            if person is None:
                continue
            counter += 0 if status == "draft" else 1
            claim = self._claim(
                person,
                title,
                status,
                items,
                number=None if status == "draft" else counter,
                category=categories,
            )
            if status == "reimbursed":
                payment = Reimbursement.objects.create(
                    paid_on=day - dt.timedelta(days=4),
                    method="bank",
                    reference="TRX-0001",
                    total=claim.total,
                    currency=claim.currency,
                    paid_by=self._any_user(),
                )
                ReimbursementLine.objects.create(
                    reimbursement=payment, claim=claim, amount=claim.total
                )
            made += 1
        if counter:
            NumberCounter.objects.create(kind="EXP", year=day.year, last=counter)
        return made, self._advances()

    def _advances(self) -> int:
        day = today()
        rows: tuple[tuple[str, str, str, str, str, int, int, str], ...] = (
            # first, last, purpose, amount, status, paid days ago, settle in days, repaid
            (
                "Mitu",
                "Das",
                "Advance for the dealer meeting in Chattogram",
                "20000",
                "partly_repaid",
                20,
                15,
                "8000",
            ),
            (
                "Sohel",
                "Rana",
                "Advance for site supplies at the Gazipur installation",
                "10000",
                "paid",
                40,
                -10,
                "0",
            ),
            (
                "Shirin",
                "Akter",
                "Advance for a customer visit trip",
                "5000",
                "approved",
                0,
                30,
                "0",
            ),
        )
        made = 0
        for first, last, purpose, amount, status, paid_ago, settle_in, repaid in rows:
            person = _person(first, last)
            if person is None:
                continue
            made += 1
            advance = Advance.objects.create(
                number=f"ADV-{day.year}-{made:05d}",
                employee=person,
                purpose=purpose,
                amount=Decimal(amount),
                currency=currency(),
                requested_on=day - dt.timedelta(days=paid_ago + 3),
                expected_settlement_on=day + dt.timedelta(days=settle_in),
                status=status,
                department_id=person.department_id,
                branch_id=person.branch_id,
                approved_at=dt.datetime.combine(
                    day - dt.timedelta(days=paid_ago + 2), dt.time(9, 0), tzinfo=dt.UTC
                ),
                paid_on=None if status == "approved" else day - dt.timedelta(days=paid_ago),
                paid_by=None if status == "approved" else self._any_user(),
                method="" if status == "approved" else "bank",
                reference="" if status == "approved" else f"ADV-TRX-{made}",
                created_by=self._any_user(),
            )
            if Decimal(repaid) > 0:
                AdvanceRepayment.objects.create(
                    advance=advance,
                    date=day - dt.timedelta(days=5),
                    amount=Decimal(repaid),
                    method="cash",
                    note="Returned unspent cash",
                    recorded_by=self._any_user(),
                )
            History.objects.create(
                subject_type="finance.advance", subject_id=advance.pk, to_status=status
            )
        if made:
            NumberCounter.objects.create(kind="ADV", year=day.year, last=made)
        return made
