"""Shared building blocks of printed business documents (claims, advances, vouchers,
requisitions, leave applications): the title block, the person, details, a table, totals, the
approval trail, attachment names and the signature block, plus the amount in words.

A consuming module fills a ``Sheet`` with plain text and calls ``draw``; nothing here reads a
module's records, so the preview sample and the real document share one layout."""

import datetime as dt
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.http import HttpResponse

from orgflow.common import pdf
from orgflow.modules.organization import interface as organization

ONES = (
    "Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen "
    "Fifteen Sixteen Seventeen Eighteen Nineteen"
).split()
TENS = "Zero Ten Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety".split()
DECISIONS = {
    "approved": "Approved",
    "rejected": "Declined",
    "skipped": "Skipped",
    "notice": "Notice only",
    "waiting": "Waiting",
    "not_needed": "Not needed",
}


def _below_hundred(n: int) -> str:
    if n < 20:
        return ONES[n]
    tens, ones = divmod(n, 10)
    return TENS[tens] + (f"-{ONES[ones]}" if ones else "")


def _below_thousand(n: int) -> str:
    hundreds, rest = divmod(n, 100)
    parts = []
    if hundreds:
        parts.append(f"{ONES[hundreds]} Hundred")
    if rest:
        parts.append(_below_hundred(rest))
    return " ".join(parts)


def _international(n: int) -> str:
    if n == 0:
        return "Zero"
    parts = []
    for size, name in ((10**9, "Billion"), (10**6, "Million"), (10**3, "Thousand")):
        chunk, n = divmod(n, size)
        if chunk:
            parts.append(f"{_below_thousand(chunk)} {name}")
    if n:
        parts.append(_below_thousand(n))
    return " ".join(parts)


def _south_asian(n: int) -> str:
    """Whole numbers in crore, lakh and thousand (the way Bangladeshi amounts are read)."""
    if n == 0:
        return "Zero"
    parts = []
    for size, name in ((10**7, "Crore"), (10**5, "Lakh"), (10**3, "Thousand")):
        chunk, n = divmod(n, size)
        if chunk:
            parts.append(f"{_south_asian(chunk)} {name}")
    if n:
        parts.append(_below_thousand(n))
    return " ".join(parts)


def amount_in_words(amount: Decimal | int | str, currency: str = "BDT") -> str:
    """An amount in English words. BDT reads in lakh and crore with Taka and Paisa
    ("Taka One Hundred Five Only"); another currency reads in millions with its code."""
    value = Decimal(str(amount)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    negative = value < 0
    value = abs(value)
    whole, cents = int(value), int((value * 100) % 100)
    bdt = (currency or "BDT").upper() == "BDT"
    words = _south_asian(whole) if bdt else _international(whole)
    unit, subunit = ("Taka", "Paisa") if bdt else ((currency or "").upper(), "Cents")
    text = f"{unit} {words}".strip()
    if cents:
        text += f" and {_below_hundred(cents)} {subunit}"
    return ("Minus " if negative else "") + text + " Only"


def local(value: dt.datetime | None) -> str:
    """A moment in the organization's time zone as ``2030-01-15 14:30`` (empty when none)."""
    if value is None:
        return ""
    try:
        zone = ZoneInfo(organization.get_organization().timezone)
    except Exception:
        zone = ZoneInfo("UTC")
    return value.astimezone(zone).strftime("%Y-%m-%d %H:%M")


def money(value: Decimal, currency: str = "") -> str:
    return f"{currency} {value:,.2f}".strip()


@dataclass(frozen=True)
class TrailLine:
    level: str
    approver: str
    title: str
    decision: str
    when: str
    comment: str


def trail_lines(rows: Iterable[Any]) -> list[TrailLine]:
    """Approval trail rows (``approvals.interface.TrailRow``) as printable lines."""
    lines = []
    for r in rows:
        who = r.approver_name or ("Line manager" if r.decision == "notice" else "")
        lines.append(
            TrailLine(
                level=f"{r.level}. {r.level_name}".strip(". ") if r.level_name else str(r.level),
                approver=who,
                title=r.approver_title,
                decision=DECISIONS.get(r.decision, r.decision.capitalize()),
                when=local(r.decided_at),
                comment=r.comment,
            )
        )
    return lines


def signatories(rows: Iterable[Any]) -> tuple[str, str]:
    """``(checked, approved)`` names from an approval trail: the last approver approved, earlier
    approvers checked. Empty while nobody has approved."""
    names: list[str] = []
    for r in rows:
        if r.decision == "approved" and r.approver_name and r.approver_name not in names:
            names.append(r.approver_name)
    if not names:
        return "", ""
    return ", ".join(names[:-1]), names[-1]


@dataclass
class Sheet:
    title: str
    number: str
    stamp: str = ""
    dates: list[tuple[str, str]] = field(default_factory=list)
    person_heading: str = "Employee"
    person: list[tuple[str, str]] = field(default_factory=list)
    details_heading: str = ""
    details: list[tuple[str, str]] = field(default_factory=list)
    columns: Sequence[pdf.Column] = ()
    rows: list[list[str]] = field(default_factory=list)
    totals: list[tuple[str, str, bool]] = field(default_factory=list)
    words: str = ""
    sections: list[tuple[str, str]] = field(default_factory=list)
    trail: list[TrailLine] = field(default_factory=list)
    attachments: list[str] = field(default_factory=list)
    prepared_by: str = ""
    checked_by: str = ""
    approved_by: str = ""


TRAIL_COLUMNS = (
    pdf.Column("Step", 90),
    pdf.Column("Approver", 125),
    pdf.Column("Decision", 62),
    pdf.Column("Date and time", 80),
    pdf.Column("Comment", 140),
)


def _signature(flow: pdf.Flow, sheet: Sheet) -> None:
    flow.ensure(90)
    flow.space(26)
    s = flow.scale
    gap = 24.0
    width = (flow.width - 2 * gap) / 3
    base = flow.y - 30 * s
    for n, (label, name) in enumerate(
        (
            ("Prepared by", sheet.prepared_by),
            ("Checked by", sheet.checked_by),
            ("Approved by", sheet.approved_by),
        )
    ):
        x = flow.margin + n * (width + gap)
        flow.page.line(x, base, x + width, base, width=0.6, gray=0.4)
        if name:
            flow.page.text(x, base + 4 * s, name, size=9 * s, bold=True, color=flow.color)
        flow.page.text(x, base - 11 * s, label, size=8.5 * s, color=(0.35, 0.35, 0.4))
    flow.y = base - 18 * s


def draw(flow: pdf.Flow, sheet: Sheet) -> None:
    """The body of a printed business document below the letterhead."""
    flow.running_title = f"{sheet.title} {sheet.number}".strip()
    s = flow.scale
    top = flow.y
    flow.page.text(
        flow.margin, top - 16 * s, sheet.title, size=18 * s, bold=True, color=flow.accent
    )
    flow.page.text(
        flow.right,
        top - 14 * s,
        sheet.number,
        size=12 * s,
        bold=True,
        align="right",
        color=flow.color,
    )
    row = top - 30 * s
    if sheet.stamp:
        flow.page.text(
            flow.right, row, sheet.stamp, size=10 * s, bold=True, align="right", color=flow.color
        )
        row -= 13 * s
    flow.y = min(top - 22 * s, row) - 6
    if sheet.dates:
        flow.key_values(sheet.dates, columns=2, label_width=95)
        flow.space(6)
    if sheet.person:
        flow.heading(sheet.person_heading, size=11)
        flow.key_values(sheet.person, columns=2, label_width=80)
        flow.space(8)
    if sheet.details:
        if sheet.details_heading:
            flow.heading(sheet.details_heading, size=11)
        flow.key_values(sheet.details, columns=1, label_width=120)
        flow.space(8)
    if sheet.columns:
        flow.table(sheet.columns, sheet.rows)
        flow.space(8)
    if sheet.totals:
        flow.totals(sheet.totals)
    if sheet.words:
        flow.space(2)
        flow.paragraph(f"In words: {sheet.words}", size=9, bold=True)
    for title, body in sheet.sections:
        flow.notes(title, body)
    if sheet.trail:
        flow.space(10)
        flow.ensure(60)
        flow.heading("Approval trail", size=11)
        flow.table(
            TRAIL_COLUMNS,
            [[t.level, _who(t), t.decision, t.when, t.comment] for t in sheet.trail],
            size=8.5,
        )
    if sheet.attachments:
        flow.space(10)
        flow.ensure(50)
        flow.heading("Attachments", size=11)
        for name in sheet.attachments:
            flow.paragraph(f"- {name}", size=9)
    _signature(flow, sheet)


def _who(line: TrailLine) -> str:
    return f"{line.approver}\n{line.title}".strip() if line.title else line.approver


def person_pairs(
    employee: Any, *, department: Any = None, branch: Any = None
) -> list[tuple[str, str]]:
    """Name, code, job title, department and office of an employee for the person block. The
    department and branch recorded on the document win over where the person works now."""
    dep = department if department is not None else employee.department
    off = branch if branch is not None else employee.branch
    return [
        ("Name", employee.full_name),
        ("Employee code", employee.employee_code),
        ("Job title", employee.job_title or "-"),
        ("Department", dep.name if dep else "-"),
        ("Office", off.name if off else "-"),
    ]


def organization_currency() -> str:
    return organization.get_organization().base_currency or ""


def pdf_response(content: bytes, name: str) -> HttpResponse:
    """A PDF as an HTTP response for the in-app viewer (shown inline, never cached)."""
    response = HttpResponse(content, content_type="application/pdf")
    response["Content-Disposition"] = f'inline; filename="{name}"'
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "private, no-store"
    # The application shows it in its own viewer frame and nobody else may.
    response["Content-Security-Policy"] = (
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'"
    )
    response["X-Frame-Options"] = "SAMEORIGIN"
    return response
