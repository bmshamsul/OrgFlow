"""A printable requisition, drawn through the company print design (the ``printing`` service)."""

from decimal import Decimal
from typing import Any

from orgflow.common import pdf
from orgflow.modules.approvals import interface as approvals
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.printing import interface as printing
from orgflow.modules.requisitions import policies, services
from orgflow.modules.requisitions.models import Requisition

blocks = printing.blocks
KIND = "requisitions.requisition_pdf"
SECTIONS = blocks.sheet_sections(
    person="Requested by",
    details="Request",
    notes=(("description", "Description"), ("fulfilled", "Fulfilled")),
    table=False,
    totals=False,
)


def label_of(requisition: Requisition) -> str | None:
    return {"draft": "DRAFT", "rejected": "DECLINED", "cancelled": "CANCELLED"}.get(
        requisition.status
    )


def _date(value: Any) -> str:
    if value is None:
        return ""
    return blocks.local(value)[:10] if hasattr(value, "hour") else value.isoformat()


def sheet_of(r: Requisition) -> blocks.Sheet:
    currency = r.currency or blocks.organization_currency()
    trail = approvals.trail_of(services.SUBJECT, r.pk)
    checked, approved = blocks.signatories(trail)
    files = links_of_many(services.SUBJECT, [r.pk]).get(str(r.pk), [])
    details = [
        ("Type", r.requisition_type.name),
        ("Title", r.title),
        ("Status", r.get_status_display()),
        ("Needed by", r.needed_by.isoformat() if r.needed_by else "-"),
    ]
    if r.amount is not None:
        details.append(("Estimated amount", blocks.money(r.amount, currency)))
    details += [(row["label"], row["value"] or "-") for row in policies.value_rows(r)]
    sections = [("description", "Description", r.description)]
    if r.status == Requisition.Status.FULFILLED:
        sections.append(("fulfilled", "Fulfilled", f"{_date(r.fulfilled_at)}. {r.note}".strip()))
    return blocks.Sheet(
        title="REQUISITION",
        number=r.number or "DRAFT",
        dates=[("Submitted", _date(r.submitted_at)), ("Fulfilled", _date(r.fulfilled_at))],
        person_heading="Requested by",
        person=blocks.person_pairs(r.requester, department=r.department, branch=r.branch),
        details_heading="Request",
        details=details,
        words=blocks.amount_in_words(r.amount, currency) if r.amount else "",
        sections=sections,
        trail=blocks.trail_lines(trail),
        attachments=[f.original_name for f in files],
        prepared_by=r.requester.full_name,
        checked_by=checked,
        approved_by=approved,
    )


def render(r: Requisition) -> bytes:
    sheet = sheet_of(r)
    content, _ = printing.render(
        KIND,
        lambda flow: blocks.draw(flow, sheet),
        branch_id=r.branch_id or r.requester.branch_id,
        status_label=label_of(r),
        title=f"Requisition {sheet.number}",
        created=r.created_at,
    )
    return content


def filename(r: Requisition) -> str:
    return f"requisition-{r.number or 'draft-' + str(r.pk)[:8]}.pdf"


def sample(flow: pdf.Flow) -> None:
    blocks.draw(
        flow,
        blocks.Sheet(
            title="REQUISITION",
            number="REQ-2030-00007",
            dates=[("Submitted", "2030-01-15")],
            person_heading="Requested by",
            person=[
                ("Name", "Sample Employee"),
                ("Employee code", "E00001"),
                ("Job title", "Sales Executive"),
                ("Department", "Sales"),
                ("Office", "Head Office"),
            ],
            details_heading="Request",
            details=[
                ("Type", "Spare parts purchase"),
                ("Title", "Needles and bobbins for the showroom"),
                ("Needed by", "2030-02-01"),
                ("Estimated amount", "BDT 45,000.00"),
                ("Quantity", "200 boxes"),
            ],
            words=blocks.amount_in_words(Decimal("45000"), "BDT"),
            sections=[("description", "Description", "Stock for the demonstration machines.")],
            trail=[
                blocks.TrailLine(
                    "1. Line manager",
                    "A. Manager",
                    "Head of Sales",
                    "Approved",
                    "2030-01-16 10:20",
                    "",
                )
            ],
            attachments=["quotation.pdf"],
            prepared_by="Sample Employee",
            approved_by="A. Manager",
        ),
    )
