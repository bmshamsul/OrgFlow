"""The settings of a print design: the defaults, and the validation of a draft.

Everything here is data (no user text is ever interpreted): colours are ``#RRGGBB``, every choice
is one of a fixed list, numbers have ranges, and the footer may use only the placeholders
``{company}``, ``{date}``, ``{page}`` and ``{pages}``.
"""

import re
from collections.abc import Mapping
from typing import Any

from orgflow.common.errors import ValidationFailed
from orgflow.modules.printing import documents

FONTS = ("helvetica", "times", "courier")
PAPERS = ("a4", "letter")
TABLE_STYLES = ("lines", "shaded", "plain")
LOGO_POSITIONS = ("left", "center", "right")
WATERMARK_MODES = ("none", "text", "logo")
PLACEHOLDERS = ("company", "date", "page", "pages")

DEFAULTS: dict[str, Any] = {
    "logo_file_id": None,
    "logo_position": "left",
    "logo_height": 48,
    "company_name": "",
    "tax_id": "",
    "show_address": True,
    "show_phone": True,
    "show_email": True,
    "show_website": False,
    "show_tax_id": True,
    "header_text": "",
    "accent_color": "#1D4ED8",
    "text_color": "#111827",
    "font_family": "helvetica",
    "base_font_size": 10,
    "paper": "a4",
    "margin_mm": 15,
    "table_style": "lines",
    "footer_text": "",
    "show_page_numbers": True,
    "show_printed_date": False,
    "watermark_mode": "none",
    "watermark_text": "",
    "watermark_size": 90,
    "watermark_angle": 30,
    "watermark_opacity": 0.1,
    "status_watermarks": True,
    # Per-document choices (layout style, sections, columns, text blocks), by kind key. Empty:
    # every document prints as it always did. See ``documents``.
    "documents": {},
}

_BOOLS = (
    "show_address",
    "show_phone",
    "show_email",
    "show_website",
    "show_tax_id",
    "show_page_numbers",
    "show_printed_date",
    "status_watermarks",
)
_TEXTS = {  # name -> (limit, multi-line)
    "company_name": (200, False),
    "tax_id": (60, False),
    "header_text": (500, True),
    "footer_text": (500, True),
    "watermark_text": (40, False),
}
_CHOICES = {
    "logo_position": LOGO_POSITIONS,
    "font_family": FONTS,
    "paper": PAPERS,
    "table_style": TABLE_STYLES,
    "watermark_mode": WATERMARK_MODES,
}
_INTS = {  # name -> (low, high)
    "logo_height": (20, 120),
    "base_font_size": (9, 12),
    "margin_mm": (10, 30),
    "watermark_size": (20, 200),
    "watermark_angle": (-90, 90),
}
_COLORS = ("accent_color", "text_color")
_FLOATS = {"watermark_opacity": (0.03, 0.3)}
_HEX = re.compile(r"#[0-9a-fA-F]{6}")
_BRACES = re.compile(r"\{([^{}]*)\}")
# Settings a draft may not carry: the logo is changed only through the logo routes.
_NOT_IN_A_DRAFT = ("logo_file_id",)


def _problem(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def _clean_text(value: Any, limit: int, multiline: bool) -> str | None:
    if not isinstance(value, str):
        return None
    text = value.replace("\r\n", "\n").replace("\r", "\n")
    if not multiline:
        text = text.replace("\n", " ")
    text = "".join(ch for ch in text if ch == "\n" or ch >= " " and ch != "\x7f")
    text = "\n".join(line.rstrip() for line in text.split("\n")).strip()
    return text if len(text) <= limit else None


def validate(data: Mapping[str, Any], *, base: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """The full settings made of ``base`` (the defaults when ``None``) with the fields of ``data``
    changed. Raises ``ValidationFailed`` listing every problem."""
    result: dict[str, Any] = dict(DEFAULTS if base is None else base)
    problems: list[dict[str, str]] = []
    for name, value in data.items():
        if name in _NOT_IN_A_DRAFT:
            continue
        if name not in DEFAULTS:
            problems.append(_problem(name, "UNKNOWN", "This setting does not exist."))
            continue
        if name == "documents":
            try:
                result[name] = documents.validate(value, base=result.get(name))
            except ValidationFailed as failed:
                problems.extend(failed.details)
            continue
        if name in _BOOLS:
            if isinstance(value, bool):
                result[name] = value
            else:
                problems.append(_problem(name, "INVALID", "Choose on or off."))
        elif name in _CHOICES:
            if value in _CHOICES[name]:
                result[name] = value
            else:
                problems.append(
                    _problem(name, "INVALID", "Choose one of: " + ", ".join(_CHOICES[name]) + ".")
                )
        elif name in _INTS:
            low, high = _INTS[name]
            if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high:
                result[name] = value
            else:
                problems.append(
                    _problem(name, "OUT_OF_RANGE", f"Enter a number from {low} to {high}.")
                )
        elif name in _FLOATS:
            low_f, high_f = _FLOATS[name]
            if (
                isinstance(value, int | float)
                and not isinstance(value, bool)
                and low_f <= value <= high_f
            ):
                result[name] = round(float(value), 3)
            else:
                problems.append(
                    _problem(name, "OUT_OF_RANGE", f"Enter a number from {low_f} to {high_f}.")
                )
        elif name in _COLORS:
            if isinstance(value, str) and _HEX.fullmatch(value):
                result[name] = value.upper()
            else:
                problems.append(_problem(name, "INVALID", "Enter a colour such as #1D4ED8."))
        else:
            limit, multiline = _TEXTS[name]
            text = _clean_text(value, limit, multiline)
            if text is None:
                problems.append(
                    _problem(name, "INVALID", f"Enter text of at most {limit} characters.")
                )
            else:
                result[name] = text
    footer = result["footer_text"]
    for token in _BRACES.findall(footer):
        if token not in PLACEHOLDERS:
            problems.append(
                _problem(
                    "footer_text",
                    "INVALID_PLACEHOLDER",
                    "Only {company}, {date}, {page} and {pages} can be used between braces.",
                )
            )
            break
    if "{" in _BRACES.sub("", footer) or "}" in _BRACES.sub("", footer):
        problems.append(_problem("footer_text", "INVALID_PLACEHOLDER", "Close every brace."))
    if problems:
        raise ValidationFailed(details=problems)
    return result
