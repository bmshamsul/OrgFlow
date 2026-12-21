"""A printable leave application, drawn through the company print design (the ``printing``
service). The balance shown is read from the ledger; nothing is granted or changed."""

from decimal import Decimal
from typing import Any

from orgflow.common import pdf
from orgflow.modules.approvals import interface as approvals
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.leave import services
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.printing import interface as printing

blocks = printing.blocks
KIND = "leave.application_pdf"
SECTIONS = blocks.sheet_sections(
    person="Employee",
    details="Leave",
    notes=(("reason", "Reason"),),
    table=False,
    totals=False,
    words=False,
)


def label_of(a: LeaveApplication) -> str | None:
    return {"rejected": "DECLINED", "cancelled": "CANCELLED"}.get(a.status)


def _days(value: Decimal) -> str:
    return f"{value.normalize():f}"


def _date(value: Any) -> str:
    if value is None:
        return ""
    return blocks.local(value)[:10]


def sheet_of(a: LeaveApplication) -> blocks.Sheet:
    trail = approvals.trail_of(services.SUBJECT, a.pk)
    checked, approved = blocks.signatories(trail)
    files = links_of_many(services.SUBJECT, [a.pk]).get(str(a.pk), [])
    period = (
        a.start_date.isoformat()
        if a.start_date == a.end_date
        else f"{a.start_date.isoformat()} to {a.end_date.isoformat()}"
    )
    details = [
        ("Leave type", a.leave_type.name + ("" if a.leave_type.paid else " (unpaid)")),
        ("Period", period),
        ("Days", _days(a.days) + (" (half day)" if a.half_day else "")),
        ("Status", a.get_status_display()),
    ]
    if a.start_date.year == a.end_date.year:
        after = services.balance(a.employee_id, a.leave_type_id, a.start_date.year)
        if a.status in (LeaveApplication.Status.PENDING, LeaveApplication.Status.APPROVED):
            # Days are taken from the balance when the leave is requested.
            details += [
                (f"Balance before ({a.start_date.year})", _days(after + a.days)),
                (f"Balance after ({a.start_date.year})", _days(after)),
            ]
        else:
            details.append((f"Balance now ({a.start_date.year})", _days(after)))
    return blocks.Sheet(
        title="LEAVE APPLICATION",
        number=f"LV-{str(a.pk)[:8].upper()}",
        dates=[("Applied on", _date(a.created_at)), ("Decided", _date(_decided(a, trail)))],
        person=blocks.person_pairs(a.employee),
        details_heading="Leave",
        details=details,
        sections=[("reason", "Reason", a.reason)],
        trail=blocks.trail_lines(trail),
        attachments=[f.original_name for f in files],
        prepared_by=a.employee.full_name,
        checked_by=checked,
        approved_by=approved,
    )


def _decided(a: LeaveApplication, trail: list[Any]) -> Any:
    times = [r.decided_at for r in trail if r.decided_at is not None]
    return max(times) if times and a.status != LeaveApplication.Status.PENDING else None


def render(a: LeaveApplication) -> bytes:
    sheet = sheet_of(a)
    content, _ = printing.render(
        KIND,
        lambda flow: blocks.draw(flow, sheet),
        branch_id=a.employee.branch_id,
        status_label=label_of(a),
        title=f"Leave application {sheet.number}",
        created=a.created_at,
    )
    return content


def filename(a: LeaveApplication) -> str:
    return f"leave-application-{str(a.pk)[:8]}.pdf"


def sample(flow: pdf.Flow) -> None:
    blocks.draw(
        flow,
        blocks.Sheet(
            title="LEAVE APPLICATION",
            number="LV-0A1B2C3D",
            dates=[("Applied on", "2030-01-15"), ("Decided", "2030-01-16")],
            person=[
                ("Name", "Sample Employee"),
                ("Employee code", "E00001"),
                ("Job title", "Sales Executive"),
                ("Department", "Sales"),
                ("Office", "Head Office"),
            ],
            details_heading="Leave",
            details=[
                ("Leave type", "Annual leave"),
                ("Period", "2030-02-04 to 2030-02-06"),
                ("Days", "3"),
                ("Balance before (2030)", "14"),
                ("Balance after (2030)", "11"),
            ],
            sections=[("reason", "Reason", "Family event.")],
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
            prepared_by="Sample Employee",
            approved_by="A. Manager",
        ),
    )
