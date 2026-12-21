"""Create demo Sales data for ZOJE (development and test databases only): two tax rates, eight
items (industrial sewing machines, a spare parts kit, service and training), six garment-factory
customers (Gazipur, Savar, Narayanganj, Ashulia, Chattogram EPZ) and two vendors, quotations in
every status owned by the sales staff of the Dhaka Office and the Chittagong Sales Office, and
invoices (issued from quotations: one paid, one partly paid, one overdue; plus one issued directly
and one draft).

Rows are written directly (the Sales services need the module enabled), so no audit entries are
created for this synthetic data, and the module stays off until the person testing enables it.
People are found by name; one who does not exist is skipped, so the command also runs on other demo
databases. Runs only when no tax rate exists. Dates are relative to the day it runs.
"""

import datetime as dt
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.accounts.interface import User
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
    PartyContact,
    PartyNote,
    Quotation,
    QuotationLine,
    SalesSettings,
    TaxRate,
)

TAXES = (("VAT 15%", "15"), ("VAT 5%", "5"))
LOCKSTITCH = "Single-needle lockstitch machine (direct drive)"
OVERLOCK = "4-thread overlock machine"
FLATLOCK = "Flatlock / interlock machine"
BARTACK = "Bartack machine"
BUTTONHOLE = "Buttonhole machine"
PARTS_KIT = "Spare parts kit"
SERVICE = "Annual service contract"
TRAINING = "Installation and training (per day)"
# name, kind, unit, price (BDT), tax
ITEMS = (
    (LOCKSTITCH, "product", "pcs", "48500", "VAT 15%"),
    (OVERLOCK, "product", "pcs", "68000", "VAT 15%"),
    (FLATLOCK, "product", "pcs", "92000", "VAT 15%"),
    (BARTACK, "product", "pcs", "265000", "VAT 15%"),
    (BUTTONHOLE, "product", "pcs", "320000", "VAT 15%"),
    (PARTS_KIT, "product", "kit", "12500", "VAT 15%"),
    (SERVICE, "service", "year", "45000", "VAT 15%"),
    (TRAINING, "service", "day", "9000", "VAT 5%"),
)
# name, customer, vendor, city, phone, terms, contacts (name, title, phone)
PARTIES = (
    (
        "Gazipur Apparels Ltd.",
        True,
        False,
        "Gazipur",
        "+8801711000101",
        30,
        (("Rahim Uddin", "Purchase Manager", "+8801711000102"),),
    ),
    (
        "Savar Knitwear Ltd.",
        True,
        False,
        "Savar",
        "+8801711000201",
        30,
        (
            ("Salma Khatun", "Managing Director", "+8801711000202"),
            ("Kamal Hossain", "Accounts", "+8801711000203"),
        ),
    ),
    (
        "Narayanganj Garments Co.",
        True,
        False,
        "Narayanganj",
        "+8801811000301",
        45,
        (("Nurul Alam", "Production Head", "+8801811000302"),),
    ),
    (
        "Ashulia Fashion Wear Ltd.",
        True,
        False,
        "Ashulia",
        "+8801811000401",
        30,
        (("Jasim Chowdhury", "Director", "+8801811000402"),),
    ),
    (
        "Chattogram EPZ Textiles Ltd.",
        True,
        False,
        "Chattogram",
        "+8801911000501",
        30,
        (("Mizanur Rahman", "General Manager", "+8801911000502"),),
    ),
    (
        "Tongi Sweater Factory",
        True,
        False,
        "Gazipur",
        "+8801911000601",
        15,
        (("Farhana Begum", "Owner", "+8801911000602"),),
    ),
    (
        "ZOJE Sewing Machine Co., Ltd. (Head Office)",
        False,
        True,
        "Taizhou",
        "+8657600000701",
        60,
        (("Zhiwei Liu", "Export Sales", "+8657600000702"),),
    ),
    (
        "Eastern Freight Forwarders Ltd.",
        False,
        True,
        "Chattogram",
        "+8801811000801",
        30,
        (("Dilip Das", "Operations", "+8801811000802"),),
    ),
)
# status, owner, customer, valid_until (days from today), lines (item name, quantity),
# discount (type, value), issued (days from today; negative is in the past)
QUOTATIONS: tuple[tuple[Any, ...], ...] = (
    (
        "draft",
        ("Mitu", "Das"),
        0,
        30,
        ((LOCKSTITCH, "20"), (TRAINING, "2")),
        ("percent", "5"),
        -2,
    ),
    ("draft", ("Shirin", "Akter"), 4, 30, ((OVERLOCK, "6"),), ("amount", "0"), -1),
    (
        "sent",
        ("Mitu", "Das"),
        1,
        20,
        ((OVERLOCK, "10"), (SERVICE, "1")),
        ("percent", "10"),
        -9,
    ),
    (
        "sent",
        ("Nusrat", "Jahan"),
        3,
        15,
        ((LOCKSTITCH, "30"), (PARTS_KIT, "3")),
        ("amount", "20000"),
        -12,
    ),
    (
        "sent",
        ("Habib", "Rahman"),
        4,
        5,
        ((BARTACK, "2"), (PARTS_KIT, "2")),
        ("amount", "0"),
        -25,
    ),
    (
        "accepted",
        ("Shakil", "Mahmud"),
        0,
        25,
        ((FLATLOCK, "5"), (SERVICE, "1")),
        ("percent", "3"),
        -14,
    ),
    ("accepted", ("Shirin", "Akter"), 4, 18, ((BUTTONHOLE, "2"),), ("amount", "0"), -11),
    ("declined", ("Arman", "Hossain"), 5, 10, ((BARTACK, "1"),), ("amount", "0"), -30),
    (
        "expired",
        ("Tania", "Sarker"),
        4,
        -10,
        ((TRAINING, "3"), (PARTS_KIT, "4")),
        ("amount", "0"),
        -55,
    ),
    ("cancelled", ("Shakil", "Mahmud"), 1, 12, ((FLATLOCK, "3"),), ("amount", "0"), -20),
    (
        "converted",
        ("Mitu", "Das"),
        0,
        10,
        ((LOCKSTITCH, "40"), (TRAINING, "4")),
        ("amount", "10000"),
        -50,
    ),
    (
        "converted",
        ("Shirin", "Akter"),
        4,
        10,
        ((OVERLOCK, "8"), (PARTS_KIT, "2")),
        ("percent", "2"),
        -35,
    ),
    (
        "converted",
        ("Nusrat", "Jahan"),
        2,
        10,
        ((LOCKSTITCH, "25"), (SERVICE, "1")),
        ("amount", "0"),
        -80,
    ),
)
# index of the quotation (in the order above), days since issue, payment: None | "part" | "full"
INVOICES_FROM_QUOTATIONS = ((10, 40, "full"), (11, 12, "part"), (12, 70, None))


def _person(first: str, last: str) -> Any:
    return employees().filter(first_name=first, last_name=last).select_related("department").first()


def _today() -> dt.date:
    return base.today()


def _lines(
    names: tuple[tuple[str, str], ...], items: dict[str, Item], taxes: dict[str, TaxRate]
) -> list[dict[str, Any]]:
    out = []
    for name, quantity in names:
        item = items[name]
        tax = item.default_tax
        out.append(
            {
                "item_id": item.pk,
                "description": item.name,
                "quantity": Decimal(quantity),
                "unit": item.unit,
                "unit_price": item.unit_price,
                "discount_type": "amount",
                "discount_value": Decimal("0.00"),
                "tax_rate_id": tax.pk if tax else None,
                "tax_name": tax.name if tax else "",
                "tax_percent": tax.percent if tax else Decimal("0.00"),
            }
        )
    return out


def _price(
    doc: Any, line_model: Any, owner_field: str, inputs: list[dict[str, Any]], kind: str, value: str
) -> None:
    totals = documents.totals_of(inputs, kind, Decimal(value))
    documents.apply_totals(doc, totals, kind, Decimal(value))
    doc.save()
    documents.replace_lines(line_model, owner_field, doc, inputs, totals)


class Command(BaseCommand):
    help = "Create demo Sales data (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_sales runs only when ORGFLOW_ENV is development or test.")
        if TaxRate.objects.exists():
            self.stdout.write("Sales demo data already exists; nothing changed.")
            return
        with transaction.atomic():
            counts = self._seed()
        self.stdout.write(
            "Created {tax_rates} tax rates, {items} items, {parties} customers and vendors, "
            "{quotations} quotations and {invoices} invoices "
            "(Sales stays off until enabled).".format(**counts)
        )

    def _seed(self) -> dict[str, int]:
        today = _today()
        organization = get_organization()
        currency = base.base_currency() or "BDT"
        fallback = User.objects.order_by("created_at").first()
        if fallback is None:
            raise CommandError("There is no user yet: run seed_demo_company first.")
        SalesSettings.objects.update_or_create(
            key="default",
            defaults={
                "company_name": (organization.legal_name or organization.name)
                if organization
                else "",
                "company_address": "Plot 14, Tejgaon Industrial Area, Dhaka 1208",
                "company_tax_id": "BIN 000987654-0101",
                "company_email": "accounts@zoje.test",
                "company_phone": "+8801700000000",
                "footer": "Thank you for your business.",
                "quotation_terms": "Prices are valid until the date shown. "
                "Delivery within 14 days of the order.",
                "invoice_terms": "Payment by bank transfer or cheque to the account named on the "
                "invoice.",
            },
        )
        taxes = {name: TaxRate.objects.create(name=name, percent=Decimal(p)) for name, p in TAXES}
        items: dict[str, Item] = {}
        for name, kind, unit, price, tax in ITEMS:
            items[name] = Item.objects.create(
                code=f"ITM-{base.next_sequence('ITM', 0):04d}",
                name=name,
                kind=kind,
                unit=unit,
                unit_price=Decimal(price),
                default_tax=taxes[tax],
            )
        made_parties: list[Party] = []
        for number, (name, customer, vendor, city, phone, terms, contacts) in enumerate(PARTIES, 1):
            party = Party.objects.create(
                code=f"PTY-{base.next_sequence('PTY', 0):05d}",
                name=name,
                legal_name=name,
                is_customer=customer,
                is_vendor=vendor,
                tax_id=f"BIN 00{number}4567-0101",
                email=f"info@{name.split()[0].lower()}.example",
                phone=phone,
                billing_address=f"{city} - business address on file",
                shipping_address=f"{city} - warehouse",
                country="CN" if city == "Taizhou" else "BD",
                default_currency=currency,
                payment_terms_days=terms,
                created_by=fallback,
            )
            for n, (contact, title, contact_phone) in enumerate(contacts):
                PartyContact.objects.create(
                    party=party, name=contact, title=title, phone=contact_phone, is_primary=n == 0
                )
            made_parties.append(party)
        customers = [p for p in made_parties if p.is_customer]
        PartyNote.objects.create(
            party=customers[0],
            body="Prefers quotations by email. Pays on the last working day.",
            author=fallback,
        )
        made_quotations: list[Quotation] = []
        year = today.year
        settings_row = SalesSettings.objects.get(key="default")
        for status, (
            first,
            last,
        ), customer_index, valid_days, names, discount, issued_offset in QUOTATIONS:
            owner = _person(first, last)
            if owner is None:
                made_quotations.append(None)  # type: ignore[arg-type]
                continue
            party = customers[customer_index]
            issue = today + dt.timedelta(days=issued_offset)
            quotation = Quotation(
                number=base.formatted(
                    settings_row.quotation_prefix,
                    year,
                    base.next_sequence("QUO", year),
                    settings_row.number_width,
                ),
                status=status,
                party=party,
                contact=party.contacts.first(),
                currency=currency,
                owner=owner,
                department_id=owner.department_id,
                branch_id=owner.branch_id,
                notes="",
                terms=settings_row.quotation_terms,
                issue_date=issue,
                valid_until=today + dt.timedelta(days=valid_days),
                created_by=User.objects.filter(employee=owner).first() or fallback,
            )
            if quotation.valid_until < quotation.issue_date:
                quotation.valid_until = quotation.issue_date + dt.timedelta(days=7)
            quotation.created_at = clock.now() + dt.timedelta(days=issued_offset)
            _price(
                quotation,
                QuotationLine,
                "quotation",
                _lines(names, items, taxes),
                discount[0],
                discount[1],
            )
            self._history(
                "quotation",
                quotation.pk,
                {
                    "draft": ["draft"],
                    "sent": ["draft", "sent"],
                    "accepted": ["draft", "sent", "accepted"],
                    "declined": ["draft", "sent", "declined"],
                    "expired": ["draft", "sent", "expired"],
                    "cancelled": ["draft", "sent", "cancelled"],
                    "converted": ["draft", "sent", "accepted", "converted"],
                }[status],
                quotation.created_by,
            )
            made_quotations.append(quotation)
        invoices_made = 0
        for index, age, payment in INVOICES_FROM_QUOTATIONS:
            quotation = made_quotations[index]
            if quotation is None:
                continue
            invoice = self._invoice_from(quotation, age, items, fallback)
            invoices_made += 1
            if payment:
                self._pay(invoice, payment, fallback)
        # One invoice issued without a quotation, and one draft.
        owner = _person("Arman", "Hossain")
        if owner is not None:
            invoices_made += self._direct(owner, customers[1], items, fallback, today)
        return {
            "tax_rates": len(taxes),
            "items": len(items),
            "parties": len(made_parties),
            "quotations": sum(1 for q in made_quotations if q is not None),
            "invoices": invoices_made,
        }

    def _history(self, subject: str, pk: Any, steps: list[str], by: Any) -> None:
        was = ""
        for step in steps:
            History.objects.create(
                subject_type=subject, subject_id=pk, from_status=was, to_status=step, by=by
            )
            was = step

    def _issue(
        self, invoice: Invoice, number_year: int, issued_on: dt.date, by: Any, age: int
    ) -> None:
        """Issue a draft the way the service does: one UPDATE (the database freezes an issued
        invoice, so its lines are written while it is still a draft)."""
        settings_row = SalesSettings.objects.get(key="default")
        Invoice.objects.filter(pk=invoice.pk).update(
            number=base.formatted(
                settings_row.invoice_prefix,
                number_year,
                base.next_sequence("INV", number_year),
                settings_row.number_width,
            ),
            status="issued",
            issue_date=issued_on,
            due_date=issued_on + dt.timedelta(days=invoice.payment_terms_days),
            issued_at=clock.now() - dt.timedelta(days=age),
            issued_by=by,
        )
        invoice.refresh_from_db()

    def _invoice_from(
        self, q: Quotation, age: int, items: dict[str, Item], fallback: Any
    ) -> Invoice:
        settings_row = SalesSettings.objects.get(key="default")
        issued_on = _today() - dt.timedelta(days=age)
        invoice = Invoice(
            status="draft",
            party=q.party,
            contact=q.contact,
            currency=q.currency,
            owner=q.owner,
            department_id=q.department_id,
            branch_id=q.branch_id,
            payment_terms_days=q.party.payment_terms_days,
            source_quotation=q,
            terms=settings_row.invoice_terms,
            created_by=q.created_by,
        )
        inputs = documents.inputs_of(list(q.lines.all()))
        _price(invoice, InvoiceLine, "invoice", inputs, q.discount_type, str(q.discount_value))
        self._issue(invoice, issued_on.year, issued_on, q.created_by, age)
        self._history("invoice", invoice.pk, ["draft", "issued"], q.created_by)
        return invoice

    def _pay(self, invoice: Invoice, how: str, by: Any) -> None:
        amount = invoice.total if how == "full" else (invoice.total / 2).quantize(Decimal("0.01"))
        issued_on = invoice.issue_date or _today()
        paid_on = min(_today(), issued_on + dt.timedelta(days=9))
        InvoicePayment.objects.create(
            invoice=invoice,
            paid_on=paid_on,
            amount=amount,
            method="bank" if how == "full" else "cheque",
            reference="TT-20260001" if how == "full" else "CHQ-004512",
            recorded_by=by,
        )
        Invoice.objects.filter(pk=invoice.pk).update(
            paid_total=amount, status="paid" if how == "full" else "partly_paid"
        )
        self._history(
            "invoice", invoice.pk, ["issued", "paid" if how == "full" else "partly_paid"], by
        )

    def _direct(
        self, owner: Any, party: Party, items: dict[str, Item], fallback: Any, today: dt.date
    ) -> int:
        settings_row = SalesSettings.objects.get(key="default")
        inputs = _lines(((SERVICE, "2"), (PARTS_KIT, "6")), items, {})
        made = 0
        for status in ("issued", "draft"):
            by = User.objects.filter(employee=owner).first() or fallback
            invoice = Invoice(
                status="draft",
                party=party,
                contact=party.contacts.first(),
                currency=party.default_currency or "BDT",
                owner=owner,
                department_id=owner.department_id,
                branch_id=owner.branch_id,
                payment_terms_days=party.payment_terms_days,
                terms=settings_row.invoice_terms,
                created_by=by,
            )
            _price(invoice, InvoiceLine, "invoice", [dict(i) for i in inputs], "amount", "0")
            steps = ["draft"]
            if status == "issued":
                issued_on = today - dt.timedelta(days=3)
                self._issue(invoice, issued_on.year, issued_on, by, 3)
                steps = ["draft", "issued"]
            self._history("invoice", invoice.pk, steps, by)
            made += 1
        return made
