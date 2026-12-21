"""Quotation and invoice PDFs (SAL-04, SAL-08), made with the in-house writer (``common.pdf``)
and the company print design (the ``printing`` service: letterhead, footer, fonts, watermark).
Characters outside WinAnsi (for example Bengali script) print as ``?`` (DR-17). The text of a
document is only drawn, never interpreted, so a party name cannot break the file; the writer
escapes every string."""

import datetime as dt
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from orgflow.common import pdf
from orgflow.modules.printing import interface as printing
from orgflow.modules.sales import config
from orgflow.modules.sales.models import Invoice, Quotation

DEFS = (
    printing.ColumnDef("number", "#", 22, align="right"),
    printing.ColumnDef("description", "Description", 200, can_hide=False),
    printing.ColumnDef("quantity", "Qty", 42, can_hide=False, align="right"),
    printing.ColumnDef("unit", "Unit", 34),
    printing.ColumnDef("unit_price", "Unit price", 66, can_hide=False, align="right"),
    printing.ColumnDef("discount", "Discount", 58, align="right"),
    printing.ColumnDef("tax", "Tax", 38, align="right"),
    printing.ColumnDef("amount", "Amount", 75, can_hide=False, align="right"),
)
COLUMNS = printing.pdf_columns(DEFS)


def sections(party_label: str) -> tuple[printing.SectionDef, ...]:
    """The schema of a quotation or an invoice. The party sits beside the title, so it keeps its
    place; the totals and the table are what the document is, so they cannot be hidden."""
    return (
        printing.SectionDef("title_block", "", can_hide=False, movable=False, labelled=False),
        printing.SectionDef("party", party_label, movable=False),
        printing.SectionDef("items_table", "", can_hide=False, movable=False, labelled=False),
        printing.SectionDef("totals", "", can_hide=False, movable=False, labelled=False),
        printing.SectionDef("notes", "Notes"),
        printing.SectionDef("terms", "Terms"),
        printing.SectionDef("void_notice", "", can_hide=False, movable=False, labelled=False),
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


@dataclass
class Sheet:
    """What a quotation or an invoice shows, separated from where it comes from, so that the real
    documents and the design preview's sample draw exactly the same layout."""

    title: str
    number: str
    stamp: str
    dates: list[tuple[str, dt.date | None]]
    party_heading: str
    party_name: str
    party_legal_name: str
    party_address: str
    party_tax_id: str
    attention: str
    rows: list[list[str]]
    totals: list[tuple[str, str, bool]]
    notes: str = ""
    terms: str = ""
    void_reason: str = ""


def _party(flow: pdf.Flow, sheet: Sheet, heading: str) -> None:
    flow.paragraph(heading, size=8, bold=True)
    flow.paragraph(sheet.party_name, size=11, bold=True, width=300)
    if sheet.party_legal_name and sheet.party_legal_name != sheet.party_name:
        flow.paragraph(sheet.party_legal_name, size=9, width=300)
    if sheet.party_address:
        flow.paragraph(sheet.party_address, size=9, width=300)
    if sheet.party_tax_id:
        flow.paragraph(f"Tax ID: {sheet.party_tax_id}", size=9, width=300)
    if sheet.attention:
        flow.paragraph(f"Attention: {sheet.attention}", size=9, width=300)


def _header(flow: pdf.Flow, sheet: Sheet) -> None:
    """The party on the left and the document on the right (classic), or the title band with the
    party and the dates under it (modern and compact)."""
    page = flow.page
    doc = flow.doc
    show_party = doc is None or doc.visible("party")
    heading = doc.label("party", sheet.party_heading) if doc is not None else sheet.party_heading
    s = flow.scale
    if flow.layout != "classic":
        printing.blocks.title_band(flow, sheet.title, sheet.number, sheet.stamp)
        top = flow.y
        if show_party:
            _party(flow, sheet, heading)
        left_end = flow.y
        row = top - flow.fs(9)
        for label, value in sheet.dates:
            if value is not None:
                page.text(
                    flow.right,
                    row,
                    f"{label}: {value.isoformat()}",
                    size=flow.fs(9),
                    align="right",
                    color=flow.color,
                )
                row -= flow.fs(9) * 1.35
        flow.y = min(left_end, row) - 10 * flow.spacing
        return
    top = flow.y
    # The party on the left, the document on the right.
    if show_party:
        _party(flow, sheet, heading)
    left_end = flow.y
    page.text(
        flow.right,
        top - 14 * s,
        sheet.title,
        size=18 * s,
        bold=True,
        align="right",
        color=flow.accent,
    )
    page.text(
        flow.right,
        top - 30 * s,
        sheet.number,
        size=11 * s,
        bold=True,
        align="right",
        color=flow.color,
    )
    row = top - 44 * s
    if sheet.stamp:
        page.text(
            flow.right, row, sheet.stamp, size=12 * s, bold=True, align="right", color=flow.color
        )
        row -= 14 * s
    for label, value in sheet.dates:
        if value is not None:
            page.text(
                flow.right,
                row,
                f"{label}: {value.isoformat()}",
                size=9 * s,
                align="right",
                color=flow.color,
            )
            row -= 12 * s
    flow.y = min(left_end, row) - 10


def _items(flow: pdf.Flow, sheet: Sheet) -> None:
    columns, rows = printing.blocks.visible_columns(flow, COLUMNS, sheet.rows)
    flow.table(columns, rows)
    flow.gap(8)


def _void(flow: pdf.Flow, sheet: Sheet) -> None:
    flow.gap(10)
    flow.paragraph(f"Void: {sheet.void_reason}", size=9, bold=True)


def draw(flow: pdf.Flow, sheet: Sheet) -> None:
    """The body of a quotation or an invoice below the letterhead."""
    Part = printing.blocks.Part
    flow.running_title = f"{sheet.title} {sheet.number}"
    parts = [
        Part("title_block", lambda f, _l: _header(f, sheet)),
        Part("items_table", lambda f, _l: _items(f, sheet)),
        Part("totals", lambda f, _l: f.totals(sheet.totals)),
    ]
    if sheet.notes:
        parts.append(Part("notes", lambda f, label: f.notes(label, sheet.notes), "Notes"))
    if sheet.terms:
        parts.append(Part("terms", lambda f, label: f.notes(label, sheet.terms), "Terms"))
    if sheet.void_reason:
        parts.append(Part("void_notice", lambda f, _l: _void(f, sheet)))
    printing.blocks.run(flow, parts)


def _sheet(doc: Quotation | Invoice) -> Sheet:
    invoice = isinstance(doc, Invoice)
    lines = list(doc.lines.all())
    dates: list[tuple[str, dt.date | None]] = (
        [("Issue date", doc.issue_date), ("Due date", doc.due_date)]
        if isinstance(doc, Invoice)
        else [("Date", doc.issue_date), ("Valid until", doc.valid_until)]
    )
    return Sheet(
        title="INVOICE" if invoice else "QUOTATION",
        number=doc.number or "DRAFT",
        stamp="VOID" if doc.status == "void" else ("DRAFT" if doc.status == "draft" else ""),
        dates=dates,
        party_heading="Bill to" if invoice else "Prepared for",
        party_name=doc.party.name,
        party_legal_name=doc.party.legal_name,
        party_address=doc.party.billing_address,
        party_tax_id=doc.party.tax_id,
        attention=doc.contact.name if doc.contact is not None else "",
        rows=[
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
        totals=_totals(doc, lines, invoice=invoice),
        notes=doc.notes,
        terms=doc.terms,
        void_reason=doc.void_reason if isinstance(doc, Invoice) and doc.status == "void" else "",
    )


def status_label(doc: Quotation | Invoice, *, copy: bool = False) -> str | None:
    """Which automatic watermark applies: void and paid invoices say so, a draft says DRAFT, a
    cancelled quotation says CANCELLED, and a reprint of an issued invoice says COPY."""
    if isinstance(doc, Invoice):
        if doc.status == "void":
            return "VOID"
        if doc.status == "paid":
            return "PAID"
        if doc.status == "draft":
            return "DRAFT"
        return "COPY" if copy else None
    if doc.status == "cancelled":
        return "CANCELLED"
    return "DRAFT" if doc.status == "draft" else None


def _company() -> dict[str, str]:
    settings = config.get_settings()
    return {
        "name": settings.company_name,
        "address": settings.company_address,
        "phone": settings.company_phone,
        "email": settings.company_email,
        "tax_id": settings.company_tax_id,
        "footer": settings.footer,
    }


def _branch_of(doc: Quotation | Invoice) -> Any:
    """The branch the document is printed for: its own, else where its salesperson works now; no
    branch at all means the head office (the organization's own address)."""
    return doc.branch_id or doc.owner.branch_id


def render(doc: Quotation | Invoice, *, copy: bool = False) -> bytes:
    """The PDF of a quotation or an invoice, drawn with the company print design. An issued
    invoice always uses the design version it was issued with."""
    invoice = isinstance(doc, Invoice)
    sheet = _sheet(doc)
    version = None
    if isinstance(doc, Invoice) and doc.status != "draft":
        version = doc.print_design_version or printing.first_version()
    content, _ = printing.render(
        "sales.invoice" if invoice else "sales.quotation",
        lambda flow: draw(flow, sheet),
        branch_id=_branch_of(doc),
        status_label=status_label(doc, copy=copy),
        design_version=version,
        company=_company(),
        title=f"{sheet.title.capitalize()} {sheet.number}",
        created=doc.created_at,
        author=config.get_settings().company_name or None,
    )
    return content


def sample(invoice: bool) -> Callable[[pdf.Flow], None]:
    def build(flow: pdf.Flow) -> None:
        rows = [
            ["1", "Industrial sewing machine", "2", "pcs", "1,250.00", "", "15%", "2,500.00"],
            ["2", "Installation and training", "1", "job", "300.00", "30.00 (10%)", "", "270.00"],
            ["3", "Spare needle set", "10", "box", "12.50", "", "15%", "125.00"],
        ]
        today = dt.date(2030, 1, 15)
        draw(
            flow,
            Sheet(
                title="INVOICE" if invoice else "QUOTATION",
                number="INV-2030-00042" if invoice else "QUO-2030-00017",
                stamp="",
                dates=(
                    [("Issue date", today), ("Due date", dt.date(2030, 2, 14))]
                    if invoice
                    else [("Date", today), ("Valid until", dt.date(2030, 2, 14))]
                ),
                party_heading="Bill to" if invoice else "Prepared for",
                party_name="Example Garments Ltd",
                party_legal_name="",
                party_address="12 Sample Road\nSample City",
                party_tax_id="BIN 0000000000",
                attention="A. Customer",
                rows=rows,
                totals=[
                    ("Subtotal (USD)", "2,925.00", False),
                    ("Discount", "-30.00", False),
                    ("VAT (15%)", "393.75", False),
                    ("Total (USD)", "3,288.75", True),
                ],
                notes="Payment by bank transfer. Sample text for the preview.",
                terms="Goods remain the property of the seller until paid in full.",
            ),
        )

    return build


def _totals(doc: Any, lines: list[Any], *, invoice: bool) -> list[tuple[str, str, bool]]:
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
    return rows


def filename(doc: Any, kind: str) -> str:
    number = doc.number or f"draft-{str(doc.pk)[:8]}"
    return f"{kind}-{number}.pdf".replace("/", "-")
