"""The printable final settlement statement, drawn through the company print design (the
``printing`` service). Lines are only drawn, never interpreted. The signature lines are the
design's: prepared by, checked by (who submitted it) and approved by."""

from decimal import Decimal
from typing import Any

from orgflow.common import pdf
from orgflow.modules.payroll import settlements
from orgflow.modules.payroll.models import FinalSettlement
from orgflow.modules.printing import interface as printing

blocks = printing.blocks

KIND = "payroll.settlement_pdf"
DEFS = (
    printing.ColumnDef("item", "Item", 150, can_hide=False),
    printing.ColumnDef("basis", "How it was found", 250),
    printing.ColumnDef("amount", "Amount", 90, can_hide=False, align="right"),
)
COLUMNS = printing.pdf_columns(DEFS)
SECTIONS = blocks.sheet_sections(
    person="Employee",
    details="Final settlement",
    notes=(("notes", "Notes"),),
    trail=False,
    attachments=False,
)
LABEL = {
    "draft": "DRAFT",
    "submitted": "DRAFT",
    "approved": None,
    "paid": "PAID",
    "cancelled": "CANCELLED",
}


def _rows(lines: list[dict[str, Any]]) -> list[list[str]]:
    rows: list[list[str]] = []
    for line in lines:
        if line["kind"] == "info":
            continue
        sign = "-" if line["kind"] == "deduction" else ""
        rows.append([line["name"], line["basis"], f"{sign}{Decimal(line['amount']):,.2f}"])
    info = [x for x in lines if x["kind"] == "info"]
    if info:
        rows.append(["Not part of the payment", "", ""])
        rows += [[f"  {x['name']}", x["basis"], f"{Decimal(x['amount']):,.2f}"] for x in info]
    return rows


def sheet(found: FinalSettlement) -> blocks.Sheet:
    currency = found.currency or blocks.organization_currency()
    result = (found.calculated or {}).get("result") or {}
    names = settlements.party_names(found)
    employee = found.employee
    return blocks.Sheet(
        title="FINAL SETTLEMENT",
        number=f"FS-{found.last_working_day:%Y%m%d}-{str(found.pk)[:8].upper()}",
        dates=[
            ("Last working day", found.last_working_day.isoformat()),
            ("Approved", found.decided_at.date().isoformat() if found.decided_at else ""),
            ("Paid", found.paid_on.isoformat() if found.paid_on else ""),
        ],
        person=blocks.person_pairs(employee),
        details_heading="Final settlement",
        details=[
            ("Exit", found.exit_type_name),
            (
                "Notice given on",
                found.notice_given_on.isoformat() if found.notice_given_on else "-",
            ),
            ("Last working day", found.last_working_day.isoformat()),
            ("Status", found.get_status_display()),
        ],
        columns=COLUMNS,
        rows=_rows(result.get("lines", [])),
        totals=[
            (f"Payments ({currency})".strip(), f"{found.gross:,.2f}", False),
            ("Deductions", f"-{found.deductions:,.2f}", False),
            (f"Net payable ({currency})".strip(), f"{found.net:,.2f}", True),
        ],
        words=blocks.amount_in_words(found.net, currency),
        sections=[
            (
                "notes",
                "Notes",
                (
                    f"Paid by {found.paid_method}"
                    + (f", reference {found.paid_reference}" if found.paid_reference else "")
                    if found.paid_on
                    else ""
                ),
            )
        ],
        prepared_by=names["prepared_by"],
        checked_by=names["submitted_by"],
        approved_by=names["approved_by"],
    )


def render(found: FinalSettlement) -> bytes:
    document = sheet(found)
    content, _ = printing.render(
        KIND,
        lambda flow: blocks.draw(flow, document),
        branch_id=found.employee.branch_id,
        status_label=LABEL.get(found.status),
        title=f"Final settlement {document.number}",
        created=found.created_at,
    )
    return content


def filename(found: FinalSettlement) -> str:
    return f"final-settlement-{found.employee.employee_code}-{found.last_working_day:%Y%m%d}.pdf"


def sample(flow: pdf.Flow) -> None:
    blocks.draw(
        flow,
        blocks.Sheet(
            title="FINAL SETTLEMENT",
            number="FS-20300131-0A1B2C3D",
            dates=[("Last working day", "2030-01-31"), ("Approved", "2030-02-03")],
            person=[
                ("Name", "Sample Employee"),
                ("Employee code", "E00001"),
                ("Job title", "Sales Executive"),
                ("Department", "Sales"),
                ("Office", "Head Office"),
            ],
            details_heading="Final settlement",
            details=[
                ("Exit", "Resignation"),
                ("Notice given on", "2030-01-01"),
                ("Last working day", "2030-01-31"),
            ],
            columns=COLUMNS,
            rows=[
                ["Basic salary", "Basic 30,000.00 x 31/31 days", "30,000.00"],
                ["Leave encashment: Annual leave", "8 days x 1,000.00", "8,000.00"],
                ["Advance ADV-2029-00004", "Still owed: Travel", "-2,500.00"],
            ],
            totals=[
                ("Payments (BDT)", "38,000.00", False),
                ("Deductions", "-2,500.00", False),
                ("Net payable (BDT)", "35,500.00", True),
            ],
            words=blocks.amount_in_words(Decimal("35500"), "BDT"),
            prepared_by="A. Officer",
            checked_by="A. Officer",
            approved_by="B. Owner",
        ),
    )
