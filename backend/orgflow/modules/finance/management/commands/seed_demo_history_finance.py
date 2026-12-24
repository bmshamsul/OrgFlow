"""Demo history, finance: yearly budgets, monthly expense claims and cash advances (development and
test databases only).

* Budgets for 2024 and 2025 (closed), one per department, with two lines each, next to the 2026
  budgets that already exist.
* Every month: expense claims for a share of the people (most approved and paid by the Finance
  Manager in a batch, some rejected or cancelled) and a few cash advances (approved, paid, repaid;
  some rejected). Approval requests are decided by the line manager in the past. The last weeks
  have a handful of claims waiting for approval or payment and an advance still being repaid.
* Numbers continue the series of each year (EXP-yyyy-nnnnn, ADV-yyyy-nnnnn).
Idempotent: a month that already has a history claim is skipped.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import (
    ZONE,
    at,
    month_end,
    month_starts,
    parse_day,
    pick,
    require_dev,
    roll,
)
from orgflow.modules.accounts.interface import User, active_user_for_employee, an_owner
from orgflow.modules.approvals.interface import line_approver_for, write_history_request
from orgflow.modules.finance.base import currency
from orgflow.modules.finance.models import (
    Advance,
    AdvanceRepayment,
    Budget,
    BudgetLine,
    ExpenseCategory,
    ExpenseClaim,
    ExpenseItem,
    History,
    NumberCounter,
    Reimbursement,
    ReimbursementLine,
)
from orgflow.modules.organization.interface import departments
from orgflow.modules.people.interface import employees

MARK = "Demo history"
ANNUAL = {
    "Sales": (("TRAVEL", 520000), ("VISITS", 260000)),
    "Technical Service": (("FUEL", 340000), ("TRAVEL", 210000)),
    "Spare Parts & Warehouse": (("COURIER", 260000), ("FUEL", 100000)),
    "Finance & Accounts": (("OFFICE", 50000), ("COURIER", 34000)),
    "HR & Admin": (("OFFICE", 100000), ("MEALS", 42000)),
    "Management": (("TRAVEL", 420000), ("OFFICE", 85000)),
}
DEFAULT_LINES = (("OFFICE", 70000), ("COURIER", 18000))
BY_DEPARTMENT = {
    "Sales": ("VISITS", "TRAVEL", "MEALS"),
    "Technical Service": ("FUEL", "TRAVEL", "COURIER"),
    "Spare Parts & Warehouse": ("COURIER", "FUEL", "OFFICE"),
    "Management": ("TRAVEL", "MEALS", "OFFICE"),
}
DESCRIPTIONS = {
    "VISITS": (
        "Visit to a garment factory in Gazipur",
        "Dealer meeting in Narayanganj",
        "Customer demo at an EPZ unit",
    ),
    "TRAVEL": ("Bus and CNG fare", "Train fare to Chattogram", "Microbus hire for a site visit"),
    "MEALS": (
        "Lunch with the buyer's team",
        "Working dinner during the audit",
        "Tea and snacks for a training day",
    ),
    "FUEL": (
        "Motorbike fuel for service calls",
        "Pickup fuel for installation trip",
        "Fuel for spare parts delivery",
    ),
    "COURIER": (
        "Courier of spare parts",
        "Parcel to the Chattogram showroom",
        "Documents to the bank",
    ),
    "OFFICE": (
        "Printer toner and paper",
        "Stationery for the quarter",
        "Pantry and cleaning supplies",
    ),
}
PURPOSES = (
    "Advance for site supplies at an installation",
    "Advance for a dealer meeting trip",
    "Advance for customer visit expenses",
    "Advance for the exhibition stall",
)


class Command(BaseCommand):
    help = "Create finance history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_finance")
        start = parse_day(options["from_date"], "--from")
        now = clock.now()
        today = now.astimezone(ZONE).date()
        categories = {c.code: c for c in ExpenseCategory.objects.all()}
        if not categories:
            self.stdout.write("finance: no expense categories; nothing to do")
            return
        owner = an_owner()
        payer = User.objects.get(email="finance@zoje.test")
        hr_user = User.objects.get(email="hr.officer@zoje.test")
        budgets = self._budgets(start, today, categories, owner)
        stats = {"claims": 0, "payments": 0, "advances": 0, "waiting": 0}
        for first in month_starts(start, today):
            if ExpenseClaim.objects.filter(
                notes=MARK, submitted_at__date__gte=first, submitted_at__date__lte=month_end(first)
            ).exists():
                continue
            self._month(first, today, categories, payer, hr_user, stats)
        self.stdout.write(
            f"finance: budgets {budgets}, claims {stats['claims']} (waiting {stats['waiting']}), "
            f"payments {stats['payments']}, advances {stats['advances']}"
        )

    # --- budgets ----------------------------------------------------------------------------

    @staticmethod
    def _budgets(
        start: dt.date, today: dt.date, categories: dict[str, ExpenseCategory], owner: Any
    ) -> int:
        made = 0
        for year in range(start.year, today.year):
            for department in departments():
                if Budget.objects.filter(department=department, start_date__year=year).exists():
                    continue
                lines = ANNUAL.get(department.name, DEFAULT_LINES)
                with clock.frozen(at(dt.date(year, 1, 2), 10)):
                    budget = Budget.objects.create(
                        name=f"{department.name} {year}",
                        department=department,
                        owner_id=department.head_id,
                        currency=currency(),
                        start_date=dt.date(year, 1, 1),
                        end_date=dt.date(year, 12, 31),
                        status="closed",
                        created_by=owner,
                    )
                    for code, amount in lines:
                        if code in categories:
                            BudgetLine.objects.create(
                                budget=budget, category=categories[code], allocated=Decimal(amount)
                            )
                made += 1
        return made

    # --- one month --------------------------------------------------------------------------

    def _month(
        self,
        first: dt.date,
        today: dt.date,
        categories: dict[str, ExpenseCategory],
        payer: Any,
        hr_user: Any,
        stats: dict[str, int],
    ) -> None:
        last = min(month_end(first), today)
        people = [
            e
            for e in employees(include_inactive=True)
            if e.joined_on
            and e.job_title
            and e.branch is not None
            and e.branch.code != "CN"
            and e.joined_on <= last
            and (e.left_on is None or e.left_on >= first)
        ]
        approved_unpaid: list[ExpenseClaim] = []
        waiting = stats["waiting"]
        for employee in people:
            code = employee.employee_code
            if roll(code, first, "claim", modulo=100) >= 38:
                continue
            claim = self._claim(employee, first, last, today, categories, hr_user, waiting)
            if claim is None:
                continue
            stats["claims"] += 1
            if claim.status == "submitted":
                waiting += 1
            if claim.status == "approved":
                approved_unpaid.append(claim)
        stats["waiting"] = waiting
        stats["payments"] += self._pay(approved_unpaid, first, today, payer)
        for employee in people:
            if roll(employee.employee_code, first, "adv", modulo=100) < 9:
                stats["advances"] += self._advance(employee, first, last, today, payer, hr_user)

    def _number(self, kind: str, year: int) -> str:
        counter, _ = NumberCounter.objects.get_or_create(kind=kind, year=year)
        counter.last += 1
        counter.save(update_fields=["last"])
        return f"{kind}-{year}-{counter.last:05d}"

    def _claim(
        self,
        employee: Any,
        first: dt.date,
        last: dt.date,
        today: dt.date,
        categories: dict[str, ExpenseCategory],
        hr_user: Any,
        waiting: int,
    ) -> ExpenseClaim | None:
        approver, escalated = line_approver_for(employee.pk)
        if approver is None:
            return None
        code = employee.employee_code
        own = active_user_for_employee(employee.pk) or hr_user
        span = max((last - first).days - 3, 1)
        day = first + dt.timedelta(days=roll(code, first, "d", modulo=span))
        department = employee.department.name
        choices = [
            c
            for c in BY_DEPARTMENT.get(department, ("OFFICE", "MEALS", "COURIER"))
            if c in categories
        ]
        if not choices:
            return None
        items = []
        for n in range(1 + roll(code, first, "n", modulo=3)):
            cat = pick(choices, code, first, n, "c")
            amount = Decimal(300 + 100 * roll(code, first, n, "a", modulo=60))
            if roll(code, first, "big", modulo=25) == 0 and n == 0:
                amount = Decimal(22000 + 500 * roll(code, first, "bg", modulo=20))
            items.append(
                (day + dt.timedelta(days=n), cat, pick(DESCRIPTIONS[cat], code, first, n), amount)
            )
        submitted = at(
            min(items[-1][0] + dt.timedelta(days=1 + roll(code, first, "s", modulo=3)), today),
            11,
            40,
        )
        total = sum((i[3] for i in items), Decimal(0))
        decided = submitted + dt.timedelta(hours=5 + roll(code, first, "h", modulo=48))
        r = roll(code, first, "state", modulo=100)
        status = "approved"
        outcome = "approved"
        recent = submitted.astimezone(ZONE).date() >= today - dt.timedelta(days=6)
        if decided > clock.now() or (recent and r % 2 == 0 and waiting < 5):
            status, outcome = "submitted", "pending"
            if waiting >= 5:
                return None
        elif r < 8:
            status, outcome = "rejected", "rejected"
        elif r < 10:
            status, outcome = "cancelled", "cancelled"
        with clock.frozen(submitted):
            claim = ExpenseClaim.objects.create(
                number=self._number("EXP", submitted.year),
                employee=employee,
                title=self._title(items[0][1], items[0][0]),
                notes=MARK,
                status=status,
                total=total,
                currency=currency(),
                department_id=employee.department_id,
                branch_id=employee.branch_id,
                submitted_at=submitted,
                approved_at=decided if status == "approved" else None,
                created_by=own,
            )
            for position, (when, cat, description, amount) in enumerate(items):
                ExpenseItem.objects.create(
                    claim=claim,
                    position=position,
                    date=when,
                    category=categories[cat],
                    description=description,
                    amount=amount,
                )
            History.objects.create(
                subject_type="finance.expense_claim",
                subject_id=claim.pk,
                to_status="submitted",
                by=own,
            )
        request = write_history_request(
            "finance.expense_claim",
            claim.pk,
            requested_by=own,
            requester_employee_id=employee.pk,
            outcome=outcome,
            approver=approver,
            submitted_at=submitted,
            decided_at=decided,
            comment="Please attach the receipts next time." if status == "rejected" else "",
            escalated_from=escalated,
        )
        claim.approval_request_id = request.pk
        with clock.frozen(decided if status != "submitted" else submitted):
            claim.save()
            if status in ("approved", "rejected", "cancelled"):
                History.objects.create(
                    subject_type="finance.expense_claim",
                    subject_id=claim.pk,
                    from_status="submitted",
                    to_status=status,
                    by=approver if status != "cancelled" else own,
                )
        return claim

    @staticmethod
    def _title(category: str, day: dt.date) -> str:
        names = {
            "VISITS": "Customer visits",
            "TRAVEL": "Travel",
            "MEALS": "Meals",
            "FUEL": "Fuel for service calls",
            "COURIER": "Courier and freight",
            "OFFICE": "Office supplies",
        }
        return f"{names[category]}, {day:%B %Y}"

    @staticmethod
    def _pay(claims: list[ExpenseClaim], first: dt.date, today: dt.date, payer: Any) -> int:
        """Pay the approved claims of the month in two batches, a week or two after approval."""
        paid = 0
        batches: dict[int, list[ExpenseClaim]] = {}
        for claim in claims:
            batches.setdefault(roll(claim.number, "batch", modulo=2), []).append(claim)
        for batch in batches.values():
            latest = max(c.approved_at or clock.now() for c in batch)
            when = (latest + dt.timedelta(days=6)).astimezone(ZONE).date()
            while when.weekday() in (4, 5):
                when += dt.timedelta(days=1)
            if when > today:
                continue
            with clock.frozen(at(when, 15)):
                payment = Reimbursement.objects.create(
                    paid_on=when,
                    method="bank" if roll(batch[0].number, "m", modulo=3) else "mobile",
                    reference=f"TRX-{when:%Y%m%d}-{roll(batch[0].number, 'ref', modulo=900) + 100}",
                    note=MARK,
                    total=sum((c.total for c in batch), Decimal(0)),
                    currency=currency(),
                    paid_by=payer,
                )
                for claim in batch:
                    ReimbursementLine.objects.create(
                        reimbursement=payment, claim=claim, amount=claim.total
                    )
                    claim.status = "reimbursed"
                    claim.reimbursed_at = clock.now()
                    claim.save()
                    History.objects.create(
                        subject_type="finance.expense_claim",
                        subject_id=claim.pk,
                        from_status="approved",
                        to_status="reimbursed",
                        by=payer,
                    )
            paid += 1
        return paid

    def _advance(
        self, employee: Any, first: dt.date, last: dt.date, today: dt.date, payer: Any, hr_user: Any
    ) -> int:
        approver, escalated = line_approver_for(employee.pk)
        if approver is None:
            return 0
        code = employee.employee_code
        own = active_user_for_employee(employee.pk) or hr_user
        requested = first + dt.timedelta(
            days=roll(code, first, "ad", modulo=max((last - first).days, 1))
        )
        amount = Decimal(5000 + 2500 * roll(code, first, "aa", modulo=10))
        asked = at(requested, 10, 10)
        decided = asked + dt.timedelta(hours=4 + roll(code, first, "ah", modulo=30))
        r = roll(code, first, "as", modulo=100)
        status, outcome = "settled", "approved"
        if decided > clock.now() or (requested >= today - dt.timedelta(days=5) and r % 3 == 0):
            status, outcome = "requested", "pending"
        elif r < 8:
            status, outcome = "rejected", "rejected"
        paid_on = (decided + dt.timedelta(days=1)).astimezone(ZONE).date()
        while paid_on.weekday() in (4, 5):
            paid_on += dt.timedelta(days=1)
        settle_by = paid_on + dt.timedelta(days=30)
        repaid_on = paid_on + dt.timedelta(days=10 + roll(code, first, "rp", modulo=18))
        if status == "settled":
            if paid_on > today:
                status = "approved"
            elif repaid_on > today:
                status = "paid"
            elif r > 80 and today - repaid_on < dt.timedelta(days=45):
                status = "partly_repaid"
        with clock.frozen(asked):
            advance = Advance.objects.create(
                number=self._number("ADV", asked.year),
                employee=employee,
                purpose=pick(PURPOSES, code, first, "p"),
                amount=amount,
                currency=currency(),
                requested_on=requested,
                expected_settlement_on=settle_by,
                status="requested",
                department_id=employee.department_id,
                branch_id=employee.branch_id,
                created_by=own,
            )
        request = write_history_request(
            "finance.advance",
            advance.pk,
            requested_by=own,
            requester_employee_id=employee.pk,
            outcome=outcome,
            approver=approver,
            submitted_at=asked,
            decided_at=decided,
            comment="Settle the previous advance first." if status == "rejected" else "",
            escalated_from=escalated,
        )
        advance.approval_request_id = request.pk
        advance.status = status if status in ("requested", "rejected") else "approved"
        if outcome == "approved":
            advance.approved_at = decided
        with clock.frozen(decided if outcome != "pending" else asked):
            advance.save()
        if status in ("paid", "partly_repaid", "settled"):
            with clock.frozen(at(paid_on, 14)):
                advance.status = "paid"
                advance.paid_on = paid_on
                advance.paid_by = payer
                advance.method = "bank"
                advance.reference = f"ADV-TRX-{roll(code, first, 'tr', modulo=9000) + 1000}"
                advance.save()
            if status in ("partly_repaid", "settled"):
                part = (
                    amount
                    if status == "settled"
                    else (amount * Decimal("0.6")).quantize(Decimal("0.01"))
                )
                with clock.frozen(at(repaid_on, 12)):
                    AdvanceRepayment.objects.create(
                        advance=advance,
                        date=repaid_on,
                        amount=part,
                        method="cash",
                        note="Unspent cash returned" if status == "settled" else "First instalment",
                        recorded_by=payer,
                    )
                    advance.status = status
                    if status == "settled":
                        advance.settled_at = clock.now()
                    advance.save()
        return 1
