"""Shared building blocks of printed business documents (claims, advances, vouchers,
requisitions, leave applications): the title block, the person, details, a table, totals, the
approval trail, attachment names and the signature block, plus the amount in words.

A consuming module fills a ``Sheet`` with plain text and calls ``draw``; nothing here reads a
module's records, so the preview sample and the real document share one layout."""

import dataclasses
import datetime as dt
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.http import HttpResponse

from orgflow.common import pdf
from orgflow.modules.organization import interface as organization
from orgflow.modules.printing.documents import DocSettings
from orgflow.modules.printing.kinds import SectionDef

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
    """What a printed document shows, separated from where it comes from, so that the real
    documents and the design preview's sample draw exactly the same layout. ``sections`` are the
    free-text parts: ``(key, heading, text)``, a part with no text is not drawn."""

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
    sections: list[tuple[str, str, str]] = field(default_factory=list)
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

# --- the schema of a sheet-based document --------------------------------------------------------


def sheet_sections(
    *,
    person: str = "Employee",
    details: str = "Details",
    notes: Sequence[tuple[str, str]] = (),
    table: bool = True,
    table_required: bool = True,
    totals: bool = True,
    words: bool = True,
    trail: bool = True,
    attachments: bool = True,
) -> tuple[SectionDef, ...]:
    """The sections of a document drawn from a ``Sheet``, in the order they are drawn. ``notes``
    are the free-text parts as ``(key, default heading)``."""
    out = [
        SectionDef("title_block", "", can_hide=False, movable=False, labelled=False),
        SectionDef("person", person),
        SectionDef("details", details),
    ]
    if table:
        out.append(
            SectionDef(
                "items_table",
                "",
                can_hide=not table_required,
                movable=False,
                labelled=False,
            )
        )
    if totals:
        out.append(
            SectionDef("totals", "", can_hide=not table_required, movable=False, labelled=False)
        )
    if words:
        out.append(SectionDef("amount_in_words", "In words"))
    out += [SectionDef(key, label) for key, label in notes]
    if trail:
        out.append(SectionDef("approval_trail", "Approval trail"))
    if attachments:
        out.append(SectionDef("attachments", "Attachments"))
    out.append(SectionDef("signatures", "", movable=False, labelled=False))
    return tuple(out)


# --- layout styles -------------------------------------------------------------------------------

_HEADING = {"classic": 11, "modern": 12, "compact": 10}


def apply_style(flow: pdf.Flow, doc: DocSettings) -> None:
    """Set the flow up for a document's layout style. Classic changes nothing."""
    flow.doc = doc
    flow.layout = doc.layout
    if doc.layout == "modern":
        flow.spacing, flow.rule, flow.pad, flow.head_tint = 1.35, 1.6, 4.0, 0.82
    elif doc.layout == "compact":
        flow.spacing, flow.rule, flow.pad, flow.min_size = 0.65, 0.5, 2.0, 8.0
        flow.scale *= 0.92


def on_accent(color: tuple[float, float, float] | None) -> tuple[float, float, float]:
    """White text on a dark accent, near-black on a light one (a title must stay readable)."""
    if color is None:
        return (1.0, 1.0, 1.0)
    luminance = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]
    return (0.07, 0.09, 0.15) if luminance > 0.6 else (1.0, 1.0, 1.0)


def heading(flow: pdf.Flow, text: str) -> None:
    flow.heading(text, size=_HEADING.get(flow.layout, 11))


def kv_columns(flow: pdf.Flow, wanted: int) -> int:
    """Compact documents print label-value blocks in two columns."""
    return 2 if flow.layout == "compact" else wanted


def title_band(flow: pdf.Flow, title: str, number: str = "", stamp: str = "") -> None:
    """The title of a document in the modern and compact layouts. Modern: a band in the accent
    colour across the page with the title in it. Compact: a smaller title with a thin rule."""
    s = flow.scale
    top = flow.y
    accent = flow.accent if flow.accent is not None else (0.2, 0.2, 0.2)
    if flow.layout == "modern":
        height = 34 * s
        flow.page.rect(flow.margin, top - height, flow.width, height, fill=accent, stroke=False)
        ink = on_accent(accent)
        flow.page.text(
            flow.margin + 10,
            top - height / 2 - 7 * s,
            title,
            size=flow.fs(20),
            bold=True,
            color=ink,
        )
        if number:
            flow.page.text(
                flow.right - 10,
                top - height / 2 - 5 * s,
                number,
                size=flow.fs(12),
                bold=True,
                align="right",
                color=ink,
            )
        flow.y = top - height - 8
        if stamp:
            flow.page.text(
                flow.right,
                flow.y - 10 * s,
                stamp,
                size=flow.fs(10),
                bold=True,
                align="right",
                color=flow.color,
            )
            flow.y -= 14 * s
        return
    flow.page.text(flow.margin, top - 12 * s, title, size=flow.fs(14), bold=True, color=flow.accent)
    if number:
        flow.page.text(
            flow.right,
            top - 11 * s,
            number,
            size=flow.fs(10),
            bold=True,
            align="right",
            color=flow.color,
        )
    low = top - 18 * s
    if stamp:
        flow.page.text(
            flow.right,
            low - 6 * s,
            stamp,
            size=flow.fs(9),
            bold=True,
            align="right",
            color=flow.color,
        )
        low -= 11 * s
    flow.page.line(flow.margin, low, flow.right, low, width=flow.rule, color=accent)
    flow.y = low - 6


# --- parts: the unit the design hides, renames and reorders --------------------------------------


@dataclass
class Part:
    """One section of a document: ``draw(flow, label)`` draws it with its (possibly renamed)
    heading. ``label`` is the default heading."""

    key: str
    draw: Callable[[pdf.Flow, str], None]
    label: str = ""


def visible_columns(
    flow: pdf.Flow, columns: Sequence[pdf.Column], rows: Sequence[Sequence[str]]
) -> tuple[list[pdf.Column], list[list[str]]]:
    """The columns and rows of a table after the design's choices: hidden columns are removed
    (with their cells) and renamed ones carry their new heading."""
    doc = flow.doc
    keep = [
        n
        for n, col in enumerate(columns)
        if not col.key or doc is None or doc.column_visible(col.key)
    ]
    cols = [
        dataclasses.replace(columns[n], title=doc.column_label(columns[n].key, columns[n].title))
        if doc is not None and columns[n].key
        else columns[n]
        for n in keep
    ]
    return cols, [[row[n] for n in keep] for row in rows]


def _text_block(flow: pdf.Flow, block: Any) -> None:
    flow.gap(6)
    flow.ensure(40)
    if block.title:
        heading(flow, block.title)
    flow.paragraph(block.body, size=9)
    flow.gap(6)


def run(flow: pdf.Flow, parts: Sequence[Part]) -> None:
    """Draw ``parts`` the way the design says: hidden ones left out, the others in the chosen
    order with their chosen headings, and the company's own text blocks at their positions."""
    doc = flow.doc if flow.doc is not None else DocSettings()
    ordered = sorted(
        enumerate(parts),
        key=lambda item: (
            doc.position(
                item[1].key,
                doc.declared.index(item[1].key) if item[1].key in doc.declared else item[0],
            ),
            item[0],
        ),
    )
    shown = [p for _, p in ordered if doc.visible(p.key)]
    after = [t for t in doc.texts if t.position == "after_details"]
    before_sign = [t for t in doc.texts if t.position == "before_signatures"]
    at_end = [t for t in doc.texts if t.position == "end"]
    anchor = doc.details_key if any(p.key == doc.details_key for p in shown) else None
    for n, part in enumerate(shown):
        if part.key == "signatures":
            for block in before_sign:
                _text_block(flow, block)
            before_sign = []
        part.draw(flow, doc.label(part.key, part.label))
        flow.drawn.append(part.key)
        if after and (part.key == anchor or (anchor is None and n == 0)):
            for block in after:
                _text_block(flow, block)
            after = []
    for block in before_sign + at_end:
        _text_block(flow, block)


# --- the sheet --------------------------------------------------------------------------------


def _signature(flow: pdf.Flow, sheet: Sheet) -> None:
    flow.ensure(90)
    flow.gap(26)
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
            flow.page.text(x, base + 4 * s, name, size=flow.fs(9), bold=True, color=flow.color)
        flow.page.text(x, base - 11 * s, label, size=flow.fs(8.5), color=(0.35, 0.35, 0.4))
    flow.y = base - 18 * s


def _title(flow: pdf.Flow, sheet: Sheet) -> None:
    if flow.layout != "classic":
        title_band(flow, sheet.title, sheet.number, sheet.stamp)
    else:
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
                flow.right,
                row,
                sheet.stamp,
                size=10 * s,
                bold=True,
                align="right",
                color=flow.color,
            )
            row -= 13 * s
        flow.y = min(top - 22 * s, row) - 6
    if sheet.dates:
        flow.key_values(sheet.dates, columns=2, label_width=95)
        flow.gap(6)


def _person(flow: pdf.Flow, sheet: Sheet, label: str) -> None:
    if label:
        heading(flow, label)
    flow.key_values(sheet.person, columns=2, label_width=80)
    flow.gap(8)


def _details(flow: pdf.Flow, sheet: Sheet, label: str) -> None:
    if label:
        heading(flow, label)
    flow.key_values(sheet.details, columns=kv_columns(flow, 1), label_width=120)
    flow.gap(8)


def _table(flow: pdf.Flow, sheet: Sheet, _label: str) -> None:
    columns, rows = visible_columns(flow, sheet.columns, sheet.rows)
    flow.table(columns, rows)
    flow.gap(8)


def _words(flow: pdf.Flow, sheet: Sheet, label: str) -> None:
    flow.gap(2)
    flow.paragraph(f"{label}: {sheet.words}" if label else sheet.words, size=9, bold=True)


def _trail(flow: pdf.Flow, sheet: Sheet, label: str) -> None:
    flow.gap(10)
    flow.ensure(60)
    if label:
        heading(flow, label)
    flow.table(
        TRAIL_COLUMNS,
        [[t.level, _who(t), t.decision, t.when, t.comment] for t in sheet.trail],
        size=8.5,
    )


def _attachments(flow: pdf.Flow, sheet: Sheet, label: str) -> None:
    flow.gap(10)
    flow.ensure(50)
    if label:
        heading(flow, label)
    for name in sheet.attachments:
        flow.paragraph(f"- {name}", size=9)


def _notes(body: str) -> Callable[[pdf.Flow, str], None]:
    def draw_notes(flow: pdf.Flow, label: str) -> None:
        flow.notes(label, body)

    return draw_notes


def sheet_parts(sheet: Sheet) -> list[Part]:
    """The parts of a document drawn from a ``Sheet``, in the order they are declared."""
    parts = [Part("title_block", lambda f, _l: _title(f, sheet))]
    if sheet.person:
        parts.append(
            Part("person", lambda f, label: _person(f, sheet, label), sheet.person_heading)
        )
    if sheet.details:
        parts.append(
            Part("details", lambda f, label: _details(f, sheet, label), sheet.details_heading)
        )
    if sheet.columns:
        parts.append(Part("items_table", lambda f, label: _table(f, sheet, label)))
    if sheet.totals:
        parts.append(Part("totals", lambda f, _l: f.totals(sheet.totals)))
    if sheet.words:
        parts.append(Part("amount_in_words", lambda f, label: _words(f, sheet, label), "In words"))
    for key, title, body in sheet.sections:
        if body:
            parts.append(Part(key, _notes(body), title))
    if sheet.trail:
        parts.append(
            Part("approval_trail", lambda f, label: _trail(f, sheet, label), "Approval trail")
        )
    if sheet.attachments:
        parts.append(
            Part("attachments", lambda f, label: _attachments(f, sheet, label), "Attachments")
        )
    parts.append(Part("signatures", lambda f, _l: _signature(f, sheet)))
    return parts


def draw(flow: pdf.Flow, sheet: Sheet) -> None:
    """The body of a printed business document below the letterhead."""
    flow.running_title = f"{sheet.title} {sheet.number}".strip()
    run(flow, sheet_parts(sheet))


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


# A PDF the application shows in a frame of its own page. The browsers' built-in viewers are
# plug-ins (Chrome's runs as an embedded object, Safari's as a plug-in document): ``default-src
# 'none'`` also forbids objects, which makes Chrome show "This content is blocked" instead of the
# document, so ``object-src`` allows the same origin. No script, no sandbox (a sandbox disables the
# viewer), and nobody else may frame it.
PDF_FRAME_POLICY = (
    "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; "
    "frame-ancestors 'self'"
)


def pdf_response(content: bytes, name: str) -> HttpResponse:
    """A PDF as an HTTP response for the in-app viewer (shown inline, never cached)."""
    response = HttpResponse(content, content_type="application/pdf")
    response["Content-Disposition"] = f'inline; filename="{name}"'
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "private, no-store"
    # The application shows it in its own viewer frame and nobody else may.
    response["Content-Security-Policy"] = PDF_FRAME_POLICY
    response["X-Frame-Options"] = "SAMEORIGIN"
    return response
