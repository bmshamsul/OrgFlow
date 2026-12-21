"""Printable expense claims, cash advances and payment vouchers, drawn through the company print
design (the ``printing`` service). The text of a record is only drawn, never interpreted."""

import datetime as dt
from collections.abc import Callable
from decimal import Decimal
from typing import Any

from orgflow.common import pdf
from orgflow.modules.approvals import interface as approvals
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.finance import advances, base, payments
from orgflow.modules.finance.models import Advance, ExpenseClaim, Reimbursement
from orgflow.modules.printing import interface as printing

blocks = printing.blocks

CLAIM_KIND = "finance.expense_claim_pdf"
ADVANCE_KIND = "finance.advance_pdf"
PAYMENT_KIND = "finance.payment_voucher_pdf"

CLAIM_DEFS = (
    printing.ColumnDef("number", "#", 22, align="right"),
    printing.ColumnDef("date", "Date", 62),
    printing.ColumnDef("category", "Category", 90),
    printing.ColumnDef("description", "Description", 200, can_hide=False),
    printing.ColumnDef("receipt", "Receipt", 48),
    printing.ColumnDef("amount", "Amount", 80, can_hide=False, align="right"),
)
REPAYMENT_DEFS = (
    printing.ColumnDef("date", "Date", 70),
    printing.ColumnDef("how", "How", 70),
    printing.ColumnDef("note", "Note", 260),
    printing.ColumnDef("amount", "Amount", 90, can_hide=False, align="right"),
)
VOUCHER_DEFS = (
    printing.ColumnDef("claim", "Claim", 80),
    printing.ColumnDef("employee", "Employee", 130),
    printing.ColumnDef("what", "What it pays", 200),
    printing.ColumnDef("amount", "Amount", 90, can_hide=False, align="right"),
)
CLAIM_COLUMNS = printing.pdf_columns(CLAIM_DEFS)
REPAYMENT_COLUMNS = printing.pdf_columns(REPAYMENT_DEFS)
VOUCHER_COLUMNS = printing.pdf_columns(VOUCHER_DEFS)

# The schema of each document: what the print design may hide, rename and reorder.
CLAIM_SECTIONS = blocks.sheet_sections(
    person="Employee", details="Claim", notes=(("notes", "Notes"),)
)
ADVANCE_SECTIONS = blocks.sheet_sections(
    person="Employee", details="Advance", table_required=False, totals=False
)
VOUCHER_SECTIONS = blocks.sheet_sections(
    person="Payee", details="Payment", notes=(("note", "Note"),), trail=False, attachments=False
)
METHODS = {
    "cash": "Cash",
    "bank": "Bank transfer",
    "mobile": "Mobile money",
    "settlement": "Settled against advance",
}


def filename(kind: str, number: str, pk: Any) -> str:
    stem = number or f"draft-{str(pk)[:8]}"
    return f"{kind}-{stem}.pdf".replace("/", "-")


def _currency(record_currency: str) -> str:
    return record_currency or blocks.organization_currency()


def _date(value: dt.date | dt.datetime | None) -> str:
    if value is None:
        return ""
    return blocks.local(value)[:10] if isinstance(value, dt.datetime) else value.isoformat()


# --- expense claims ---------------------------------------------------------------------------


def claim_label(claim: ExpenseClaim) -> str | None:
    return {
        "draft": "DRAFT",
        "rejected": "DECLINED",
        "cancelled": "CANCELLED",
        "reimbursed": "PAID",
    }.get(claim.status)


def claim_sheet(claim: ExpenseClaim) -> blocks.Sheet:
    currency = _currency(claim.currency)
    items = list(claim.items.all())
    receipts = links_of_many(base.ITEM, [i.pk for i in items])
    trail = approvals.trail_of(base.CLAIM, claim.pk)
    checked, approved = blocks.signatories(trail)
    rows = [
        [
            str(n),
            i.date.isoformat(),
            i.category.name,
            i.description,
            "Yes" if receipts.get(str(i.pk)) else "No",
            f"{i.amount:,.2f}",
        ]
        for n, i in enumerate(items, 1)
    ]
    label = f"Total ({currency})".strip()
    totals = [(label, f"{claim.total:,.2f}", True)]
    if claim.netted_amount:
        totals = [
            (label, f"{claim.total:,.2f}", False),
            ("Settled against an advance", f"-{claim.netted_amount:,.2f}", False),
            ("To be paid", f"{payments.due(claim):,.2f}", True),
        ]
    details = [("Title", claim.title), ("Status", claim.get_status_display())]
    paid = list(claim.reimbursement_lines.select_related("reimbursement"))
    if paid:
        p = paid[0].reimbursement
        details += [
            ("Paid on", p.paid_on.isoformat()),
            (
                "Paid by",
                METHODS.get(p.method, p.method) + (f" ({p.reference})" if p.reference else ""),
            ),
        ]
    return blocks.Sheet(
        title="EXPENSE CLAIM",
        number=claim.number or "DRAFT",
        dates=[
            ("Submitted", _date(claim.submitted_at)),
            ("Approved", _date(claim.approved_at)),
            ("Paid", _date(claim.reimbursed_at)),
        ],
        person=blocks.person_pairs(
            claim.employee, department=claim.department, branch=claim.branch
        ),
        details_heading="Claim",
        details=details,
        columns=CLAIM_COLUMNS,
        rows=rows,
        totals=totals,
        words=blocks.amount_in_words(payments.due(claim) or claim.total, currency),
        sections=[("notes", "Notes", claim.notes)],
        trail=blocks.trail_lines(trail),
        attachments=sorted({f.original_name for fs in receipts.values() for f in fs}),
        prepared_by=claim.employee.full_name,
        checked_by=checked,
        approved_by=approved,
    )


def render_claim(claim: ExpenseClaim) -> bytes:
    sheet = claim_sheet(claim)
    content, _ = printing.render(
        CLAIM_KIND,
        lambda flow: blocks.draw(flow, sheet),
        branch_id=claim.branch_id or claim.employee.branch_id,
        status_label=claim_label(claim),
        title=f"Expense claim {sheet.number}",
        created=claim.created_at,
    )
    return content


# --- advances ---------------------------------------------------------------------------------


def advance_label(advance: Advance) -> str | None:
    return {
        "rejected": "DECLINED",
        "cancelled": "CANCELLED",
        "paid": "PAID",
        "partly_repaid": "PAID",
        "settled": "PAID",
    }.get(advance.status)


def advance_sheet(advance: Advance) -> blocks.Sheet:
    currency = _currency(advance.currency)
    trail = approvals.trail_of(base.ADVANCE, advance.pk)
    checked, approved = blocks.signatories(trail)
    repaid = advances.repaid_of(advance)
    granted = advance.approved_at is not None
    repayments = list(advance.repayments.select_related("claim"))
    how = {
        "cash": "Cash",
        "bank": "Bank transfer",
        "mobile": "Mobile money",
        "claim": "Expense claim",
    }
    return blocks.Sheet(
        title="CASH ADVANCE",
        number=advance.number or "DRAFT",
        dates=[
            ("Requested on", advance.requested_on.isoformat()),
            ("Approved", _date(advance.approved_at)),
            ("Paid on", _date(advance.paid_on)),
            ("Settle by", advance.expected_settlement_on.isoformat()),
            ("Settled", _date(advance.settled_at)),
        ],
        person=blocks.person_pairs(
            advance.employee, department=advance.department, branch=advance.branch
        ),
        details_heading="Advance",
        details=[
            ("Purpose", advance.purpose),
            ("Status", advance.get_status_display()),
            ("Amount requested", blocks.money(advance.amount, currency)),
            ("Amount approved", blocks.money(advance.amount, currency) if granted else "-"),
            ("Amount paid out", blocks.money(advance.amount, currency) if advance.paid_on else "-"),
            ("Amount settled", blocks.money(repaid, currency) if advance.paid_on else "-"),
            ("Still outstanding", blocks.money(advances.outstanding_of(advance), currency)),
        ],
        columns=REPAYMENT_COLUMNS if repayments else (),
        rows=[
            [
                r.date.isoformat(),
                how.get(r.method, r.method),
                (f"Claim {r.claim.number}. " if r.claim is not None else "") + r.note,
                f"{r.amount:,.2f}",
            ]
            for r in repayments
        ],
        words=blocks.amount_in_words(advance.amount, currency),
        trail=blocks.trail_lines(trail),
        prepared_by=advance.employee.full_name,
        checked_by=checked,
        approved_by=approved,
    )


def render_advance(advance: Advance) -> bytes:
    sheet = advance_sheet(advance)
    content, _ = printing.render(
        ADVANCE_KIND,
        lambda flow: blocks.draw(flow, sheet),
        branch_id=advance.branch_id or advance.employee.branch_id,
        status_label=advance_label(advance),
        title=f"Cash advance {sheet.number}",
        created=advance.created_at,
    )
    return content


# --- payment vouchers -------------------------------------------------------------------------


def voucher_number(payment: Reimbursement) -> str:
    """Payments carry no number of their own: PV, the day paid and the start of the record id."""
    return f"PV-{payment.paid_on:%Y%m%d}-{str(payment.pk)[:8].upper()}"


def voucher_sheet(payment: Reimbursement, lines: list[Any], paid_by: str) -> blocks.Sheet:
    currency = _currency(payment.currency)
    total = sum((ln.amount for ln in lines), Decimal("0.00"))
    employees = {ln.claim.employee_id: ln.claim.employee for ln in lines}
    single = next(iter(employees.values())) if len(employees) == 1 else None
    return blocks.Sheet(
        title="PAYMENT VOUCHER",
        number=voucher_number(payment),
        stamp="PAID",
        dates=[("Paid on", payment.paid_on.isoformat())],
        person_heading="Payee",
        person=(
            blocks.person_pairs(single)
            if single is not None
            else [("Name", f"{len(employees)} employees (see the lines below)")]
        ),
        details_heading="Payment",
        details=[
            ("Method", METHODS.get(payment.method, payment.method)),
            ("Reference", payment.reference or "-"),
            ("Paid by", paid_by),
        ],
        columns=VOUCHER_COLUMNS,
        rows=[
            [ln.claim.number, ln.claim.employee.full_name, ln.claim.title, f"{ln.amount:,.2f}"]
            for ln in lines
        ],
        totals=[(f"Total paid ({currency})".strip(), f"{total:,.2f}", True)],
        words=blocks.amount_in_words(total, currency),
        sections=[("note", "Note", payment.note)],
        prepared_by=paid_by,
    )


def render_voucher(payment: Reimbursement, lines: list[Any], paid_by: str) -> bytes:
    sheet = voucher_sheet(payment, lines, paid_by)
    first = lines[0].claim.employee if lines else None
    content, _ = printing.render(
        PAYMENT_KIND,
        lambda flow: blocks.draw(flow, sheet),
        branch_id=first.branch_id if first is not None else None,
        status_label="PAID",
        title=f"Payment voucher {sheet.number}",
        created=payment.created_at,
    )
    return content


# --- samples for the design preview -----------------------------------------------------------

_PERSON = [
    ("Name", "Sample Employee"),
    ("Employee code", "E00001"),
    ("Job title", "Sales Executive"),
    ("Department", "Sales"),
    ("Office", "Head Office"),
]
_TRAIL = [
    blocks.TrailLine(
        "1. Line manager",
        "A. Manager",
        "Head of Sales",
        "Approved",
        "2030-01-16 10:20",
        "Go ahead.",
    ),
    blocks.TrailLine(
        "2. Finance", "B. Accountant", "Finance Officer", "Approved", "2030-01-17 09:05", ""
    ),
]


def sample_claim(flow: pdf.Flow) -> None:
    blocks.draw(
        flow,
        blocks.Sheet(
            title="EXPENSE CLAIM",
            number="EXP-2030-00012",
            dates=[("Submitted", "2030-01-15"), ("Approved", "2030-01-17")],
            person=_PERSON,
            details_heading="Claim",
            details=[("Title", "Client visit, Chattogram"), ("Status", "Approved")],
            columns=CLAIM_COLUMNS,
            rows=[
                ["1", "2030-01-12", "Travel", "Bus fare, Dhaka to Chattogram", "Yes", "1,200.00"],
                ["2", "2030-01-12", "Meals", "Lunch with the client", "No", "850.00"],
            ],
            totals=[("Total (BDT)", "2,050.00", True)],
            words=blocks.amount_in_words(Decimal("2050"), "BDT"),
            trail=_TRAIL,
            attachments=["bus-ticket.jpg"],
            prepared_by="Sample Employee",
            checked_by="A. Manager",
            approved_by="B. Accountant",
        ),
    )


def sample_advance(flow: pdf.Flow) -> None:
    blocks.draw(
        flow,
        blocks.Sheet(
            title="CASH ADVANCE",
            number="ADV-2030-00004",
            dates=[("Requested on", "2030-01-15"), ("Settle by", "2030-02-15")],
            person=_PERSON,
            details_heading="Advance",
            details=[
                ("Purpose", "Travel to the Chattogram trade fair"),
                ("Amount requested", "BDT 20,000.00"),
                ("Amount approved", "BDT 20,000.00"),
                ("Amount settled", "BDT 5,000.00"),
                ("Still outstanding", "BDT 15,000.00"),
            ],
            columns=REPAYMENT_COLUMNS,
            rows=[["2030-02-01", "Cash", "Part repayment", "5,000.00"]],
            words=blocks.amount_in_words(Decimal("20000"), "BDT"),
            trail=_TRAIL,
            prepared_by="Sample Employee",
            checked_by="A. Manager",
            approved_by="B. Accountant",
        ),
    )


def sample_voucher(flow: pdf.Flow) -> None:
    blocks.draw(
        flow,
        blocks.Sheet(
            title="PAYMENT VOUCHER",
            number="PV-20300118-0A1B2C3D",
            stamp="PAID",
            dates=[("Paid on", "2030-01-18")],
            person_heading="Payee",
            person=_PERSON,
            details_heading="Payment",
            details=[
                ("Method", "Bank transfer"),
                ("Reference", "TRX-0001"),
                ("Paid by", "B. Accountant"),
            ],
            columns=VOUCHER_COLUMNS,
            rows=[["EXP-2030-00012", "Sample Employee", "Client visit, Chattogram", "2,050.00"]],
            totals=[("Total paid (BDT)", "2,050.00", True)],
            words=blocks.amount_in_words(Decimal("2050"), "BDT"),
            prepared_by="B. Accountant",
        ),
    )


SAMPLES: dict[str, Callable[[pdf.Flow], None]] = {
    CLAIM_KIND: sample_claim,
    ADVANCE_KIND: sample_advance,
    PAYMENT_KIND: sample_voucher,
}
