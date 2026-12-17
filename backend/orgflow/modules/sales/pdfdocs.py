"""Quotation and invoice PDFs (SAL-04, SAL-08), made with the in-house writer (``common.pdf``): A4,
Helvetica, WinAnsi text. Characters outside WinAnsi (for example Bengali script) print as ``?``
(DR-17). The text of a document is only drawn, never interpreted, so a party name cannot break the
file; the writer escapes every string."""

import datetime as dt
from collections import defaultdict
from decimal import Decimal
from typing import Any

from orgflow.common import pdf
from orgflow.modules.sales import config
from orgflow.modules.sales.models import Invoice, Quotation

COLUMNS = (
    pdf.Column("#", 22, "right"),
    pdf.Column("Description", 200),
    pdf.Column("Qty", 42, "right"),
    pdf.Column("Unit", 34),
    pdf.Column("Unit price", 66, "right"),
    pdf.Column("Discount", 58, "right"),
    pdf.Column("Tax", 38, "right"),
    pdf.Column("Amount", 75, "right"),
)


def money(value: Decimal) -> str:
    return f"{value:,.2f}"


def percent(value: Decimal) -> str:
    """15.00 as ``15`` and 7.50 as ``7.5``."""
    return format(value.normalize(), "f")


def quantity(value: Decimal) -> str:
    text = f"{value:,.3f}".rstrip("0").rstrip(".")
    return text or "0"


def _discount(line: Any) -> str:
    if line.discount_amount == 0:
        return ""
    suffix = f" ({percent(line.discount_value)}%)" if line.discount_type == "percent" else ""
    return money(line.discount_amount) + suffix


def _tax(line: Any) -> str:
    return f"{percent(line.tax_percent)}%" if line.tax_percent else ""


def render(doc: Quotation | Invoice) -> bytes:
    """The PDF of a quotation or an invoice."""
    settings = config.get_settings()
    invoice = isinstance(doc, Invoice)
    number = doc.number or "DRAFT"
    status = doc.status
    created = doc.created_at
    title = "INVOICE" if invoice else "QUOTATION"
    document = pdf.Pdf(
        f"{title.capitalize()} {number}", author=settings.company_name or "OrgFlow", created=created
    )

    def repeat(flow: pdf.Flow) -> None:
        flow.page.text(flow.margin, flow.y, f"{title} {number}", size=9, bold=True)
        flow.page.text(flow.right, flow.y, settings.company_name, size=9, align="right")
        flow.space(18)

    flow = pdf.Flow(document, on_new_page=repeat)
    page = flow.page
    top = flow.y
    # Company details on the left, the document on the right.
    flow.paragraph(settings.company_name or "OrgFlow", size=16, bold=True, width=300)
    for text in (settings.company_address, settings.company_phone, settings.company_email):
        if text:
            flow.paragraph(text, size=9, width=300)
    if settings.company_tax_id:
        flow.paragraph(f"Tax ID: {settings.company_tax_id}", size=9, width=300)
    left_end = flow.y
    page.text(flow.right, top - 16, title, size=18, bold=True, align="right")
    page.text(flow.right, top - 32, number, size=11, bold=True, align="right")
    row = top - 46
    stamp = "VOID" if status == "void" else ("DRAFT" if status == "draft" else "")
    if stamp:
        page.text(flow.right, row, stamp, size=12, bold=True, align="right")
        row -= 14
    dates: list[tuple[str, dt.date | None]] = (
        [("Issue date", doc.issue_date), ("Due date", doc.due_date)]
        if isinstance(doc, Invoice)
        else [("Date", doc.issue_date), ("Valid until", doc.valid_until)]
    )
    for label, value in dates:
        if value is not None:
            page.text(flow.right, row, f"{label}: {value.isoformat()}", size=9, align="right")
            row -= 12
    flow.y = min(left_end, row) - 12
    flow.paragraph("Bill to" if invoice else "Prepared for", size=8, bold=True)
    flow.paragraph(doc.party.name, size=11, bold=True, width=300)
    if doc.party.legal_name and doc.party.legal_name != doc.party.name:
        flow.paragraph(doc.party.legal_name, size=9, width=300)
    if doc.party.billing_address:
        flow.paragraph(doc.party.billing_address, size=9, width=300)
    if doc.party.tax_id:
        flow.paragraph(f"Tax ID: {doc.party.tax_id}", size=9, width=300)
    if doc.contact is not None:
        flow.paragraph(f"Attention: {doc.contact.name}", size=9, width=300)
    flow.space(10)

    lines = list(doc.lines.all())
    flow.table(
        COLUMNS,
        [
            [
                str(n),
                line.description,
                quantity(line.quantity),
                line.unit,
                money(line.unit_price),
                _discount(line),
                _tax(line),
                money(line.net),
            ]
            for n, line in enumerate(lines, 1)
        ],
    )
    flow.space(8)
    _totals(flow, doc, lines, invoice=invoice)
    for heading, body in (("Notes", doc.notes), ("Terms", doc.terms)):
        if body:
            flow.space(10)
            flow.ensure(40)
            flow.paragraph(heading, size=9, bold=True)
            flow.paragraph(body, size=9)
    if isinstance(doc, Invoice) and status == "void" and doc.void_reason:
        flow.space(10)
        flow.paragraph(f"Void: {doc.void_reason}", size=9, bold=True)
    flow.finish(settings.footer)
    return document.render()


def _totals(flow: pdf.Flow, doc: Any, lines: list[Any], *, invoice: bool) -> None:
    taxes: dict[tuple[str, Decimal], Decimal] = defaultdict(lambda: Decimal("0.00"))
    for line in lines:
        if line.tax_amount or line.tax_percent:
            taxes[(line.tax_name or "Tax", line.tax_percent)] += line.tax_amount
    rows: list[tuple[str, str, bool]] = [(f"Subtotal ({doc.currency})", money(doc.subtotal), False)]
    if doc.discount_total:
        rows.append(("Discount", "-" + money(doc.discount_total), False))
    for (name, rate), amount in sorted(taxes.items()):
        rows.append((f"{name} ({percent(rate)}%)", money(amount), False))
    rows.append((f"Total ({doc.currency})", money(doc.total), True))
    if invoice and doc.status not in ("draft", "void"):
        rows.append(("Paid", money(doc.paid_total), False))
        rows.append(("Balance due", money(doc.total - doc.paid_total), True))
    box = 230.0
    flow.ensure(16 * len(rows) + 6)
    left = flow.right - box
    for label, value, strong in rows:
        flow.space(15)
        flow.page.text(left, flow.y, label, size=10, bold=strong)
        flow.page.text(flow.right, flow.y, value, size=10, bold=strong, align="right")
    flow.space(4)


def filename(doc: Any, kind: str) -> str:
    number = doc.number or f"draft-{str(doc.pk)[:8]}"
    return f"{kind}-{number}.pdf".replace("/", "-")
