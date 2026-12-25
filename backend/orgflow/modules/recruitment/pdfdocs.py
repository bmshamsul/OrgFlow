"""The offer letter, drawn through the company print design (the ``printing`` service)."""

from decimal import Decimal

from orgflow.common import pdf
from orgflow.modules.printing import interface as printing
from orgflow.modules.recruitment.config import OFFER_KIND
from orgflow.modules.recruitment.models import Candidate, Offer

blocks = printing.blocks
KIND = OFFER_KIND
SECTIONS = blocks.sheet_sections(
    person="Candidate",
    details="Offer",
    notes=(("notes", "Notes"),),
    table=False,
    totals=False,
    words=True,
    trail=False,
    attachments=False,
)


def sheet_of(candidate: Candidate, offer: Offer) -> blocks.Sheet:
    opening = candidate.opening
    currency = offer.currency or blocks.organization_currency()
    details = [
        ("Position", opening.title),
        ("Department", opening.department.name),
        ("Office", opening.branch.name if opening.branch else "-"),
        ("Employment type", opening.employment_type.replace("_", " ").title()),
        ("Start date", offer.start_date.isoformat() if offer.start_date else "-"),
    ]
    if offer.salary is not None:
        details.append(("Salary", blocks.money(offer.salary, currency)))
    return blocks.Sheet(
        title="OFFER OF EMPLOYMENT",
        number=f"OFR-{str(offer.pk)[-8:].upper()}",
        dates=[("Date", blocks.local(offer.updated_at)[:10])],
        person_heading="Candidate",
        person=[("Name", candidate.name), ("Email", candidate.email)],
        details_heading="Offer",
        details=details,
        words=(
            blocks.amount_in_words(offer.salary, currency)
            if offer.salary is not None and currency
            else ""
        ),
        sections=[("notes", "Notes", offer.notes)],
        prepared_by="Human resources",
    )


def render(candidate: Candidate, offer: Offer) -> bytes:
    sheet = sheet_of(candidate, offer)
    label = {"draft": "DRAFT", "declined": "CANCELLED"}.get(offer.status)
    content, _ = printing.render(
        KIND,
        lambda flow: blocks.draw(flow, sheet),
        branch_id=candidate.opening.branch_id,
        status_label=label,
        title=f"Offer {sheet.number}",
        created=offer.created_at,
    )
    return content


def filename(offer: Offer) -> str:
    return f"offer-{str(offer.pk)[-8:]}.pdf"


def sample(flow: pdf.Flow) -> None:
    blocks.draw(
        flow,
        blocks.Sheet(
            title="OFFER OF EMPLOYMENT",
            number="OFR-0000A1B2",
            dates=[("Date", "2030-01-15")],
            person_heading="Candidate",
            person=[("Name", "Sample Candidate"), ("Email", "candidate@example.invalid")],
            details_heading="Offer",
            details=[
                ("Position", "Service Engineer"),
                ("Department", "Service"),
                ("Office", "Head Office"),
                ("Employment type", "Full Time"),
                ("Start date", "2030-02-01"),
                ("Salary", "BDT 60,000.00"),
            ],
            words=blocks.amount_in_words(Decimal("60000"), "BDT"),
            sections=[("notes", "Notes", "Probation of three months.")],
            prepared_by="Human resources",
        ),
    )
