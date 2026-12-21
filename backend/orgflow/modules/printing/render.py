"""Drawing a document with the print design: the letterhead, the body (drawn by the consuming
module through ``build(flow)``), the footer, page numbers and the watermark."""

import dataclasses
import datetime as dt
import uuid
from collections.abc import Callable, Mapping
from typing import Any

from orgflow.common import pdf
from orgflow.modules.modules.interface import Consumer, check_consumer
from orgflow.modules.organization import interface as organization
from orgflow.modules.printing import blocks, documents, kinds, services
from orgflow.modules.printing.models import PrintDesignVersion

Build = Callable[[pdf.Flow], None]

# Automatic status watermarks: the consumer names the label; the colour follows the meaning.
STATUS_LABELS: dict[str, tuple[float, float, float]] = {
    "DRAFT": (0.42, 0.45, 0.5),
    "COPY": (0.42, 0.45, 0.5),
    "PAID": (0.08, 0.5, 0.24),
    "VOID": (0.72, 0.11, 0.11),
    "CANCELLED": (0.72, 0.11, 0.11),
    "DECLINED": (0.72, 0.11, 0.11),
}


def _identity(
    s: Mapping[str, Any], branch_id: Any, company: Mapping[str, str] | None
) -> dict[str, str]:
    """Who the document comes from. The branch of the document wins for address and phone, then
    what the consumer supplies, then the organization profile."""
    org = organization.get_organization()
    given = company or {}
    branch = organization.branch(branch_id, include_inactive=True) if branch_id else None
    return {
        # The full legal name is the one a letterhead carries; the short name is the fallback.
        "name": s["company_name"] or given.get("name") or org.legal_name or org.name,
        "address": (branch.address if branch else "") or given.get("address") or org.address,
        "phone": (branch.phone if branch else "") or given.get("phone") or org.phone,
        "email": given.get("email") or org.email,
        "website": org.website,
        "tax_id": s["tax_id"] or given.get("tax_id", ""),
        "footer": given.get("footer", ""),
    }


def _footer_lines(s: Mapping[str, Any], who: Mapping[str, str]) -> list[str]:
    today = organization.organization_today().isoformat()
    text = (
        (s["footer_text"] or who["footer"])
        .replace("{company}", who["name"])
        .replace("{date}", today)
    )
    lines = [line for line in text.split("\n") if line.strip()] if text else []
    if s["show_printed_date"]:
        lines.append(f"Printed {today}")
    return lines


def _letterhead(flow: pdf.Flow, s: Mapping[str, Any], who: Mapping[str, str], logo: str) -> None:
    top = flow.y
    box_h = float(s["logo_height"])
    logo_w = 0.0
    if logo:
        iw, ih = flow.pdf.image_size(logo)
        logo_w = box_h * iw / ih
        if logo_w > flow.width * 0.4:
            logo_w = flow.width * 0.4
            box_h = logo_w * ih / iw
    position = s["logo_position"]
    gap = 12.0
    x, width, align = flow.margin, flow.width, "left"
    if logo and position == "left":
        flow.page.image(logo, flow.margin, top - box_h, logo_w, box_h)
        x, width = flow.margin + logo_w + gap, flow.width - logo_w - gap
    elif logo and position == "right":
        flow.page.image(logo, flow.right - logo_w, top - box_h, logo_w, box_h)
        width = flow.width - logo_w - gap
    elif logo:
        flow.page.image(logo, flow.margin + (flow.width - logo_w) / 2, top - box_h, logo_w, box_h)
        flow.y = top - box_h - 6
    if position == "center":
        align = "center"
    start = flow.y
    flow.paragraph(
        who["name"], size=15, bold=True, x=x, width=width, align=align, color=flow.accent
    )
    for line in s["header_text"].split("\n") if s["header_text"] else []:
        flow.paragraph(line, size=9, x=x, width=width, align=align)
    for key, flag in (
        ("address", "show_address"),
        ("phone", "show_phone"),
        ("email", "show_email"),
    ):
        if s[flag] and who[key]:
            flow.paragraph(who[key], size=9, x=x, width=width, align=align)
    if s["show_website"] and who["website"]:
        flow.paragraph(who["website"], size=9, x=x, width=width, align=align)
    if s["show_tax_id"] and who["tax_id"]:
        flow.paragraph(f"Tax ID: {who['tax_id']}", size=9, x=x, width=width, align=align)
    if logo and position in ("left", "right"):
        flow.y = min(flow.y, top - box_h)
    elif not logo:
        flow.y = min(flow.y, start)
    flow.y -= 4
    flow.page.line(flow.margin, flow.y, flow.right, flow.y, width=1, color=flow.accent or 0.5)
    flow.y -= 14


def _watermark(
    doc: pdf.Pdf, s: Mapping[str, Any], status_label: str | None, logo_bytes: bytes | None
) -> pdf.Watermark | None:
    if status_label and s["status_watermarks"] and status_label in STATUS_LABELS:
        return pdf.Watermark(
            text=status_label,
            size=130,
            angle=30,
            opacity=0.16,
            color=STATUS_LABELS[status_label],
        )
    mode = s["watermark_mode"]
    if mode == "text" and s["watermark_text"]:
        return pdf.Watermark(
            text=s["watermark_text"],
            size=float(s["watermark_size"]),
            angle=float(s["watermark_angle"]),
            opacity=float(s["watermark_opacity"]),
            color=pdf.hex_to_rgb(s["accent_color"]),
        )
    if mode == "logo" and logo_bytes:
        return pdf.Watermark(
            image=doc.add_image(logo_bytes),
            image_width=min(doc.size) * 0.55,
            angle=float(s["watermark_angle"]),
            opacity=float(s["watermark_opacity"]),
        )
    return None


def compose(
    s: Mapping[str, Any],
    build: Build,
    *,
    title: str,
    branch_id: Any = None,
    status_label: str | None = None,
    company: Mapping[str, str] | None = None,
    created: dt.datetime | None = None,
    author: str | None = None,
    kind: str | None = None,
) -> bytes:
    who = _identity(s, branch_id, company)
    doc = pdf.Pdf(
        title,
        author=author or who["name"] or "OrgFlow",
        created=created,
        size=pdf.A4 if s["paper"] == "a4" else pdf.LETTER,
        family=s["font_family"],
    )
    margin = float(s["margin_mm"]) * pdf.MM
    footer = _footer_lines(s, who)
    footer_y = max(16.0, margin * 0.6)
    bottom = footer_y + 10 * max(1, len(footer)) + 14
    color = pdf.hex_to_rgb(s["text_color"])
    accent = pdf.hex_to_rgb(s["accent_color"])

    def repeat(flow: pdf.Flow) -> None:
        if flow.running_title:
            flow.page.text(
                flow.margin, flow.y, flow.running_title, size=9, bold=True, color=flow.color
            )
        flow.page.text(flow.right, flow.y, who["name"], size=9, align="right", color=flow.color)
        flow.space(18)

    flow = pdf.Flow(
        doc,
        margin=margin,
        top=margin,
        bottom=bottom,
        on_new_page=repeat,
        color=color,
        accent=accent,
        table_style=s["table_style"],
        scale=float(s["base_font_size"]) / 10,
        footer_y=footer_y,
    )
    doc_settings = documents.resolve(kind or "", (s.get("documents") or {}).get(kind or ""))
    today = organization.organization_today().isoformat()
    doc_settings = dataclasses.replace(
        doc_settings,
        texts=tuple(
            documents.TextBlock(
                t.title,
                t.body.replace("{company}", who["name"]).replace("{date}", today),
                t.position,
            )
            for t in doc_settings.texts
        ),
    )
    blocks.apply_style(flow, doc_settings)
    logo_bytes = services.logo_bytes(s)
    logo_name = ""
    if logo_bytes:
        try:
            logo_name = doc.add_image(logo_bytes)
        except pdf.ImageError:
            logo_bytes = None
    _letterhead(flow, s, who, logo_name)
    build(flow)
    flow.finish(
        "\n".join(footer),
        page_numbers=bool(s["show_page_numbers"]),
        watermark=_watermark(doc, s, status_label, logo_bytes),
    )
    return doc.render()


def render(
    kind: str,
    build: Build,
    *,
    branch_id: Any = None,
    status_label: str | None = None,
    design_version: uuid.UUID | str | None = None,
    company: Mapping[str, str] | None = None,
    title: str | None = None,
    created: dt.datetime | None = None,
    author: str | None = None,
) -> tuple[bytes, uuid.UUID]:
    """The PDF of one real document and the id of the design version it was drawn with. A document
    already issued passes the version it was issued with (``design_version``); others use the
    current design. Consumer-gated: the owning module and its feature must be enabled."""
    registered = kinds.get(kind)
    module = registered.module if registered else kind.split(".", 1)[0]
    check_consumer("printing", Consumer(module, registered.feature if registered else None, kind))
    version: PrintDesignVersion = services.version_by_id(design_version) or services.current()
    pdf_bytes = compose(
        services.settings_of(version),
        build,
        title=title or (registered.label if registered else kind),
        branch_id=branch_id,
        status_label=status_label,
        company=company,
        created=created,
        author=author,
        kind=kind,
    )
    return pdf_bytes, version.pk


def preview(
    kind: str, draft: Mapping[str, Any] | None, *, status_label: str | None = None
) -> bytes:
    """A sample of ``kind`` drawn with the current design changed by ``draft`` (not saved). The
    body is the kind's registered sample (invented data); no real record is read."""
    registered = kinds.get(kind)
    if registered is None:
        from orgflow.common.errors import NotFound

        raise NotFound("That kind of document is not available.")
    check_consumer("printing", Consumer(registered.module, registered.feature, kind))
    from orgflow.modules.printing import design

    base = services.settings_of(services.current())
    settings_ = design.validate(draft or {}, base=base)
    return compose(
        settings_,
        registered.sample,
        title=f"{registered.label} (sample)",
        status_label=status_label if status_label in STATUS_LABELS else None,
        created=dt.datetime(2030, 1, 1, tzinfo=dt.UTC),
        kind=kind,
    )
