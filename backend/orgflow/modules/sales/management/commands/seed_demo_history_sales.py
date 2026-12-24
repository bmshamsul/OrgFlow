"""Demo history, sales: quotations, invoices and payments for every month since the start date
(development and test databases only).

Each month has a handful of quotations from the sales staff (most end converted into an invoice,
the rest are declined, expired, cancelled, or still waiting when they are recent) and a few
invoices issued without a quotation. Invoices are paid in full or in parts, some are still unpaid
and overdue, a few were voided. Numbers continue each year's series, ordered by date within the
month. Rows are written directly, the way ``seed_demo_sales`` does, because the database freezes an
issued invoice. Idempotent: a month that already has a history document is skipped.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.db import transaction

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
from orgflow.modules.accounts.interface import User, active_user_for_employee
from orgflow.modules.organization.interface import get_organization
from orgflow.modules.people.interface import employees
from orgflow.modules.sales import base, documents
from orgflow.modules.sales.models import (
    History,
    Invoice,
    InvoiceLine,
    InvoicePayment,
    Item,
    Party,
    Quotation,
    QuotationLine,
    SalesSettings,
)

MARK = "Demo history"
PRODUCT_QTY = {"kit": (2, 40), "pcs": (1, 24), "year": (1, 4), "day": (1, 6)}


class Command(BaseCommand):
    help = "Create sales history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_sales")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        items = list(
            Item.objects.filter(is_active=True).select_related("default_tax").order_by("code")
        )
        customers = list(Party.objects.filter(is_customer=True, is_active=True).order_by("code"))
        settings_row = SalesSettings.objects.filter(key="default").first()
        fallback = User.objects.filter(email="sales.head@zoje.test").first()
        if not items or not customers or settings_row is None or fallback is None:
            self.stdout.write("sales: no items, customers or settings; nothing to do")
            return
        stats = {"quotations": 0, "invoices": 0, "payments": 0, "void": 0, "unpaid": 0}
        for first in month_starts(start, today):
            if (
                Quotation.objects.filter(
                    notes=MARK, issue_date__gte=first, issue_date__lte=month_end(first)
                ).exists()
                or Invoice.objects.filter(
                    notes=MARK, issue_date__gte=first, issue_date__lte=month_end(first)
                ).exists()
            ):
                continue
            with transaction.atomic():
                self._month(first, today, items, customers, settings_row, fallback, stats)
        self.stdout.write(
            f"sales: quotations {stats['quotations']}, invoices {stats['invoices']} "
            f"(void {stats['void']}, unpaid {stats['unpaid']}), payments {stats['payments']}"
        )

    # --- one month --------------------------------------------------------------------------

    def _month(
        self,
        first: dt.date,
        today: dt.date,
        items: list[Item],
        customers: list[Party],
        rules: SalesSettings,
        fallback: Any,
        stats: dict[str, int],
    ) -> None:
        last = min(month_end(first), today)
        staff = [
            e
            for e in employees(include_inactive=True)
            if e.department is not None
            and e.department.code == "SAL"
            and e.branch is not None
            and e.branch.code != "CN"
            and e.joined_on
            and e.joined_on <= last
            and (e.left_on is None or e.left_on >= first)
        ]
        if not staff:
            return
        recent = first >= (today.replace(day=1) - dt.timedelta(days=45))
        plans: list[dict[str, Any]] = []
        for n in range(5 + roll(first, "q", modulo=4)):
            owner = pick(staff, first, n, "o")
            day = first + dt.timedelta(
                days=roll(first, n, "qd", modulo=min(16, (last - first).days + 1))
            )
            if owner.left_on and day > owner.left_on:
                day = owner.left_on
            if day < owner.joined_on:
                continue
            r = roll(first, n, "qs", modulo=100)
            fate = (
                "converted"
                if r < 45
                else "declined"
                if r < 58
                else "expired"
                if r < 76
                else "cancelled"
                if r < 82
                else "accepted"
                if r < 90
                else "sent"
            )
            if not recent and fate in ("accepted", "sent"):
                fate = "converted" if fate == "accepted" else "expired"
            if day + dt.timedelta(days=30) < today and fate == "sent":
                fate = "expired"
            plans.append(
                {"kind": "quote", "day": day, "owner": owner, "fate": fate, "n": n, "ordinal": 0}
            )
        quotes: list[Quotation] = []
        for plan in sorted(plans, key=lambda p: p["day"]):
            quotes.append(self._quotation(plan, items, customers, rules, fallback, today))
            stats["quotations"] += 1
        invoice_plans: list[dict[str, Any]] = []
        for quote, plan in zip(quotes, sorted(plans, key=lambda p: p["day"]), strict=True):
            if plan["fate"] == "converted":
                issue = min(
                    plan["day"] + dt.timedelta(days=3 + roll(first, plan["n"], "ii", modulo=9)),
                    last,
                )
                invoice_plans.append(
                    {"issue": issue, "owner": plan["owner"], "quote": quote, "n": plan["n"]}
                )
        for n in range(2 + roll(first, "direct", modulo=3)):
            owner = pick(staff, first, n, "do")
            issue = first + dt.timedelta(days=roll(first, n, "dd", modulo=(last - first).days + 1))
            if issue < owner.joined_on or (owner.left_on and issue > owner.left_on):
                continue
            invoice_plans.append({"issue": issue, "owner": owner, "quote": None, "n": 50 + n})
        for plan in sorted(invoice_plans, key=lambda p: p["issue"]):
            self._invoice(plan, items, customers, rules, fallback, today, stats)

    # --- quotations -------------------------------------------------------------------------

    def _lines(
        self, seed: tuple[Any, ...], items: list[Item], factor: Decimal
    ) -> list[dict[str, Any]]:
        lines = []
        picked: list[Item] = []
        for n in range(1 + roll(*seed, "nl", modulo=3)):
            item = pick(items, *seed, n, "it")
            if item in picked:
                continue
            picked.append(item)
            low, high = PRODUCT_QTY.get(item.unit, (1, 10))
            quantity = Decimal(low + roll(*seed, n, "qty", modulo=high - low + 1))
            tax = item.default_tax
            lines.append(
                {
                    "item_id": item.pk,
                    "description": item.name,
                    "quantity": quantity,
                    "unit": item.unit,
                    "unit_price": (item.unit_price * factor).quantize(Decimal("0.01")),
                    "discount_type": "amount",
                    "discount_value": Decimal("0.00"),
                    "tax_rate_id": tax.pk if tax else None,
                    "tax_name": tax.name if tax else "",
                    "tax_percent": tax.percent if tax else Decimal("0.00"),
                }
            )
        return lines

    def _price(
        self,
        doc: Any,
        line_model: Any,
        field: str,
        lines: list[dict[str, Any]],
        kind: str,
        value: str,
    ) -> None:
        totals = documents.totals_of(lines, kind, Decimal(value))
        documents.apply_totals(doc, totals, kind, Decimal(value))
        doc.save()
        documents.replace_lines(line_model, field, doc, lines, totals)

    def _quotation(
        self,
        plan: dict[str, Any],
        items: list[Item],
        customers: list[Party],
        rules: SalesSettings,
        fallback: Any,
        today: dt.date,
    ) -> Quotation:
        owner, day, fate, n = plan["owner"], plan["day"], plan["fate"], plan["n"]
        party = pick(customers, day, n, "party")
        by = active_user_for_employee(owner.pk) or fallback
        factor = Decimal(100 + 3 * (day.year - 2024)) / 100
        discount = (
            ("percent", str(roll(day, n, "disc", modulo=4)))
            if roll(day, n, "hd", modulo=4) == 0
            else ("amount", "0")
        )
        valid = day + dt.timedelta(days=rules.default_valid_days)
        with clock.frozen(at(day, 10, 20)):
            quote = Quotation(
                number=base.formatted(
                    rules.quotation_prefix,
                    day.year,
                    base.next_sequence("QUO", day.year),
                    rules.number_width,
                ),
                status="draft",
                party=party,
                contact=party.contacts.first(),
                currency=party.default_currency or get_organization().base_currency,
                owner=owner,
                department_id=owner.department_id,
                branch_id=owner.branch_id,
                notes=MARK,
                terms=rules.quotation_terms,
                issue_date=day,
                valid_until=valid,
                created_by=by,
            )
            self._price(
                quote, QuotationLine, "quotation", self._lines((day, n), items, factor), *discount
            )
            steps = {
                "converted": ["draft", "sent", "accepted", "converted"],
                "accepted": ["draft", "sent", "accepted"],
                "declined": ["draft", "sent", "declined"],
                "expired": ["draft", "sent", "expired"],
                "cancelled": ["draft", "sent", "cancelled"],
                "sent": ["draft", "sent"],
            }[fate]
        was = ""
        for k, step in enumerate(steps):
            with clock.frozen(
                at(min(day + dt.timedelta(days=k * 2 + (0 if k < 2 else 1)), today), 10 + k, 15)
            ):
                History.objects.create(
                    subject_type="quotation",
                    subject_id=quote.pk,
                    from_status=was,
                    to_status=step,
                    by=by,
                )
            was = step
        Quotation.objects.filter(pk=quote.pk).update(status=steps[-1], updated_at=clock.now())
        quote.refresh_from_db()
        return quote

    # --- invoices ---------------------------------------------------------------------------

    def _invoice(
        self,
        plan: dict[str, Any],
        items: list[Item],
        customers: list[Party],
        rules: SalesSettings,
        fallback: Any,
        today: dt.date,
        stats: dict[str, int],
    ) -> None:
        owner, issue, source, n = plan["owner"], plan["issue"], plan["quote"], plan["n"]
        by = active_user_for_employee(owner.pk) or fallback
        party = source.party if source else pick(customers, issue, n, "party")
        with clock.frozen(at(issue, 14, 5)):
            invoice = Invoice(
                status="draft",
                party=party,
                contact=party.contacts.first(),
                currency=source.currency
                if source
                else (party.default_currency or get_organization().base_currency),
                owner=owner,
                department_id=owner.department_id,
                branch_id=owner.branch_id,
                payment_terms_days=party.payment_terms_days,
                source_quotation=source,
                notes=MARK,
                terms=rules.invoice_terms,
                created_by=by,
            )
            if source is not None:
                lines = documents.inputs_of(list(source.lines.all()))
                self._price(
                    invoice,
                    InvoiceLine,
                    "invoice",
                    lines,
                    source.discount_type,
                    str(source.discount_value),
                )
            else:
                factor = Decimal(100 + 3 * (issue.year - 2024)) / 100
                self._price(
                    invoice,
                    InvoiceLine,
                    "invoice",
                    self._lines((issue, n, "direct"), items, factor),
                    "amount",
                    "0",
                )
            History.objects.create(
                subject_type="invoice", subject_id=invoice.pk, to_status="draft", by=by
            )
        with clock.frozen(at(issue, 14, 30)):
            Invoice.objects.filter(pk=invoice.pk).update(
                number=base.formatted(
                    rules.invoice_prefix,
                    issue.year,
                    base.next_sequence("INV", issue.year),
                    rules.number_width,
                ),
                status="issued",
                issue_date=issue,
                due_date=issue + dt.timedelta(days=invoice.payment_terms_days),
                issued_at=clock.now(),
                issued_by=by,
            )
            History.objects.create(
                subject_type="invoice",
                subject_id=invoice.pk,
                from_status="draft",
                to_status="issued",
                by=by,
            )
        invoice.refresh_from_db()
        stats["invoices"] += 1
        self._settle(invoice, issue, today, fallback, stats)

    def _settle(
        self, invoice: Invoice, issue: dt.date, today: dt.date, fallback: Any, stats: dict[str, int]
    ) -> None:
        due = invoice.due_date or issue
        r = roll(invoice.number, "pay", modulo=100)
        accounts = User.objects.filter(email="accounts@zoje.test").first() or fallback
        old = (today - due).days > 75
        if r >= 97:
            with clock.frozen(at(issue + dt.timedelta(days=2), 16)):
                Invoice.objects.filter(pk=invoice.pk).update(
                    status="void",
                    voided_at=clock.now(),
                    voided_by=accounts,
                    void_reason="Issued to the wrong customer entity; replaced by a new invoice.",
                )
                History.objects.create(
                    subject_type="invoice",
                    subject_id=invoice.pk,
                    from_status="issued",
                    to_status="void",
                    by=accounts,
                    note="Voided",
                )
            stats["void"] += 1
            return
        if 84 <= r < 97 and not old:
            stats["unpaid"] += 1
            return  # still unpaid: overdue when the due date has passed
        payments: list[tuple[dt.date, Decimal]] = []
        if 70 <= r < 84 and not old:
            half = (invoice.total / 2).quantize(Decimal("0.01"))
            payments.append(
                (due - dt.timedelta(days=3 + roll(invoice.number, "p1", modulo=12)), half)
            )
        else:
            payments.append(
                (
                    due
                    - dt.timedelta(days=12)
                    + dt.timedelta(
                        days=roll(invoice.number, "p", modulo=30) + (35 if old and r >= 84 else 0)
                    ),
                    invoice.total,
                )
            )
        paid = Decimal(0)
        for when, amount in payments:
            when = max(when, issue + dt.timedelta(days=1))
            if when > today:
                continue
            with clock.frozen(at(when, 12)):
                InvoicePayment.objects.create(
                    invoice=invoice,
                    paid_on=when,
                    amount=amount,
                    method=pick(("bank", "bank", "cheque", "cash"), invoice.number, "m"),
                    reference=f"TT-{when:%y%m%d}-{roll(invoice.number, 'ref', modulo=900) + 100}",
                    recorded_by=accounts,
                )
                paid += amount
                done = paid >= invoice.total
                Invoice.objects.filter(pk=invoice.pk).update(
                    paid_total=paid, status="paid" if done else "partly_paid"
                )
                History.objects.create(
                    subject_type="invoice",
                    subject_id=invoice.pk,
                    from_status="issued",
                    to_status="paid" if done else "partly_paid",
                    by=accounts,
                )
            stats["payments"] += 1
