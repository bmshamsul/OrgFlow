"""Per-document print choices (print designs D3), stored inside the company design.

A printable kind declares its sections and table columns (``kinds``). The design keeps, per kind,
a layout style and what the company chose for each section (shown or hidden, a different heading,
a position) and each column (shown or hidden, a different heading), plus up to five text blocks.
Everything is data: nothing a person types is ever interpreted except the two placeholders
``{company}`` and ``{date}`` in a text block.

The stored form of one kind is always complete and normalised (every section and column listed,
positions 0..n-1), or absent when it equals the defaults, so a design that never touched a kind
prints it exactly as before.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from orgflow.common.errors import ValidationFailed
from orgflow.modules.printing import kinds

LAYOUTS = ("classic", "modern", "compact")
POSITIONS = ("after_details", "before_signatures", "end")
MAX_TEXT_BLOCKS = 5
TITLE_LIMIT = 60
BODY_LIMIT = 1000
LABEL_LIMIT = 60
PLACEHOLDERS = ("company", "date")
_BRACES = re.compile(r"\{([^{}]*)\}")


@dataclass(frozen=True)
class TextBlock:
    title: str
    body: str
    position: str


@dataclass(frozen=True)
class Choice:
    visible: bool = True
    label: str = ""
    order: int | None = None


@dataclass(frozen=True)
class DocSettings:
    """What the company chose for one kind, ready for drawing. The empty value is the default."""

    layout: str = "classic"
    sections: Mapping[str, Choice] = field(default_factory=dict)
    columns: Mapping[str, Choice] = field(default_factory=dict)
    texts: tuple[TextBlock, ...] = ()
    details_key: str = "details"
    declared: tuple[str, ...] = ()  # the section keys of the kind, in declared order

    def visible(self, key: str) -> bool:
        return self.sections.get(key, Choice()).visible

    def label(self, key: str, default: str) -> str:
        return self.sections.get(key, Choice()).label or default

    def column_visible(self, key: str) -> bool:
        return self.columns.get(key, Choice()).visible

    def column_label(self, key: str, default: str) -> str:
        return self.columns.get(key, Choice()).label or default

    def position(self, key: str, declared: int) -> int:
        order = self.sections.get(key, Choice()).order
        return declared if order is None else order


def _problem(field_name: str, code: str, message: str) -> dict[str, str]:
    return {"field": field_name, "code": code, "message": message}


def _text(value: Any, limit: int, multiline: bool) -> str | None:
    """Plain text: control characters are dropped, lines trimmed; ``None`` when too long."""
    if not isinstance(value, str):
        return None
    text = value.replace("\r\n", "\n").replace("\r", "\n")
    if not multiline:
        text = text.replace("\n", " ")
    text = "".join(ch for ch in text if ch == "\n" or ch >= " " and ch != "\x7f")
    text = "\n".join(line.rstrip() for line in text.split("\n")).strip()
    return text if len(text) <= limit else None


def default_config(kind: kinds.Kind) -> dict[str, Any]:
    """The complete default choices of a kind (what the editor shows before anything is changed)."""
    return {
        "layout": "classic",
        "sections": {
            s.key: {"visible": True, "label": "", "order": n} for n, s in enumerate(kind.sections)
        },
        "columns": {c.key: {"visible": True, "label": ""} for c in kind.columns},
        "texts": [],
    }


def _fill_placeholders_ok(text: str) -> bool:
    if any(token not in PLACEHOLDERS for token in _BRACES.findall(text)):
        return False
    rest = _BRACES.sub("", text)
    return "{" not in rest and "}" not in rest


def _only_known(
    data: Mapping[str, Any], allowed: tuple[str, ...], path: str, problems: list[dict[str, str]]
) -> bool:
    ok = True
    for name in data:
        if name not in allowed:
            problems.append(_problem(f"{path}.{name}", "UNKNOWN", "This setting does not exist."))
            ok = False
    return ok


def _validate_kind(
    kind: kinds.Kind, data: Mapping[str, Any], path: str, problems: list[dict[str, str]]
) -> dict[str, Any] | None:
    """One kind's choices, complete and normalised; ``None`` when they equal the defaults."""
    result = default_config(kind)
    start = len(problems)
    if not _only_known(data, ("layout", "sections", "columns", "texts"), path, problems):
        return None
    if "layout" in data:
        if data["layout"] in LAYOUTS:
            result["layout"] = data["layout"]
        else:
            problems.append(
                _problem(f"{path}.layout", "INVALID", "Choose one of: " + ", ".join(LAYOUTS) + ".")
            )
    declared = {s.key: s for s in kind.sections}
    given_order: dict[str, int] = {}
    sections = data.get("sections", {})
    if not isinstance(sections, Mapping):
        problems.append(_problem(f"{path}.sections", "INVALID", "Send the sections as an object."))
        sections = {}
    for key, raw in sections.items():
        where = f"{path}.sections.{key}"
        definition = declared.get(key)
        if definition is None:
            problems.append(_problem(where, "UNKNOWN", "This section does not exist."))
            continue
        if not isinstance(raw, Mapping) or not _only_known(
            raw, ("visible", "label", "order"), where, problems
        ):
            if not isinstance(raw, Mapping):
                problems.append(_problem(where, "INVALID", "Send the section as an object."))
            continue
        entry = result["sections"][key]
        if "visible" in raw:
            if not isinstance(raw["visible"], bool):
                problems.append(_problem(f"{where}.visible", "INVALID", "Choose on or off."))
            elif not raw["visible"] and not definition.can_hide:
                problems.append(
                    _problem(f"{where}.visible", "REQUIRED_SECTION", "This part cannot be hidden.")
                )
            else:
                entry["visible"] = raw["visible"]
        if "label" in raw:
            label = _text(raw["label"], LABEL_LIMIT, False)
            if label is None:
                problems.append(
                    _problem(
                        f"{where}.label",
                        "INVALID",
                        f"Enter a heading of at most {LABEL_LIMIT} characters.",
                    )
                )
            elif label and not definition.labelled:
                problems.append(
                    _problem(f"{where}.label", "INVALID", "This part has no heading to rename.")
                )
            else:
                entry["label"] = label
        if "order" in raw:
            order = raw["order"]
            if isinstance(order, int) and not isinstance(order, bool) and 0 <= order <= 999:
                given_order[key] = order
            else:
                problems.append(
                    _problem(f"{where}.order", "OUT_OF_RANGE", "Enter a position from 0 to 999.")
                )
    # Positions: a part that cannot move keeps its place; the others fill the remaining places in
    # the order asked for (ties keep the declared order), so positions are always 0..n-1.
    slots = [n for n, s in enumerate(kind.sections) if not s.movable]
    movable = [
        (given_order.get(s.key, n), n, s.key) for n, s in enumerate(kind.sections) if s.movable
    ]
    movable.sort()
    free = [n for n in range(len(kind.sections)) if n not in slots]
    for slot, (_, _, key) in zip(free, movable, strict=True):
        result["sections"][key]["order"] = slot
    columns = data.get("columns", {})
    if not isinstance(columns, Mapping):
        problems.append(_problem(f"{path}.columns", "INVALID", "Send the columns as an object."))
        columns = {}
    declared_columns = {c.key: c for c in kind.columns}
    for key, raw in columns.items():
        where = f"{path}.columns.{key}"
        definition_c = declared_columns.get(key)
        if definition_c is None:
            problems.append(_problem(where, "UNKNOWN", "This column does not exist."))
            continue
        if not isinstance(raw, Mapping):
            problems.append(_problem(where, "INVALID", "Send the column as an object."))
            continue
        if not _only_known(raw, ("visible", "label"), where, problems):
            continue
        column_entry = result["columns"][key]
        if "visible" in raw:
            if not isinstance(raw["visible"], bool):
                problems.append(_problem(f"{where}.visible", "INVALID", "Choose on or off."))
            elif not raw["visible"] and not definition_c.can_hide:
                problems.append(
                    _problem(
                        f"{where}.visible",
                        "REQUIRED_COLUMN",
                        "This column cannot be hidden: the document would be wrong without it.",
                    )
                )
            else:
                column_entry["visible"] = raw["visible"]
        if "label" in raw:
            label = _text(raw["label"], LABEL_LIMIT, False)
            if label is None:
                problems.append(
                    _problem(
                        f"{where}.label",
                        "INVALID",
                        f"Enter a heading of at most {LABEL_LIMIT} characters.",
                    )
                )
            else:
                column_entry["label"] = label
    texts = data.get("texts", [])
    if not isinstance(texts, list):
        problems.append(_problem(f"{path}.texts", "INVALID", "Send the text blocks as a list."))
        texts = []
    if len(texts) > MAX_TEXT_BLOCKS:
        problems.append(
            _problem(
                f"{path}.texts",
                "TOO_MANY",
                f"A document can have at most {MAX_TEXT_BLOCKS} text blocks.",
            )
        )
        texts = []
    for n, raw in enumerate(texts):
        where = f"{path}.texts.{n}"
        if not isinstance(raw, Mapping) or not _only_known(
            raw, ("title", "body", "position"), where, problems
        ):
            if not isinstance(raw, Mapping):
                problems.append(_problem(where, "INVALID", "Send the text block as an object."))
            continue
        title = _text(raw.get("title", ""), TITLE_LIMIT, False)
        body = _text(raw.get("body", ""), BODY_LIMIT, True)
        position = raw.get("position", "end")
        if title is None:
            problems.append(
                _problem(
                    f"{where}.title",
                    "INVALID",
                    f"Enter a title of at most {TITLE_LIMIT} characters.",
                )
            )
        if body is None:
            problems.append(
                _problem(
                    f"{where}.body", "INVALID", f"Enter text of at most {BODY_LIMIT} characters."
                )
            )
        elif not body:
            problems.append(_problem(f"{where}.body", "REQUIRED", "Enter the text."))
        elif not _fill_placeholders_ok(body):
            problems.append(
                _problem(
                    f"{where}.body",
                    "INVALID_PLACEHOLDER",
                    "Only {company} and {date} can be used between braces.",
                )
            )
        if position not in POSITIONS:
            problems.append(
                _problem(
                    f"{where}.position", "INVALID", "Choose one of: " + ", ".join(POSITIONS) + "."
                )
            )
        if title is not None and body and position in POSITIONS:
            result["texts"].append({"title": title, "body": body, "position": position})
    if len(problems) > start:
        return None
    return None if result == default_config(kind) else result


def validate(data: Any, base: Mapping[str, Any] | None = None) -> dict[str, dict[str, Any]]:
    """The ``documents`` setting: ``base`` (what is stored) with the kinds in ``data`` replaced. A
    kind sent as ``null`` (or equal to its defaults) goes back to the defaults. Raises
    ``ValidationFailed`` listing every problem."""
    result: dict[str, dict[str, Any]] = {k: dict(v) for k, v in (base or {}).items()}
    problems: list[dict[str, str]] = []
    if not isinstance(data, Mapping):
        raise ValidationFailed(
            details=[_problem("documents", "INVALID", "Send the documents as an object.")]
        )
    for key, value in data.items():
        kind = kinds.get(key)
        path = f"documents.{key}"
        if kind is None:
            problems.append(_problem(path, "UNKNOWN", "This kind of document does not exist."))
            continue
        if value is None:
            result.pop(key, None)
            continue
        if not isinstance(value, Mapping):
            problems.append(_problem(path, "INVALID", "Send the choices as an object."))
            continue
        cleaned = _validate_kind(kind, value, path, problems)
        if cleaned is None:
            if not any(p["field"].startswith(path) for p in problems):
                result.pop(key, None)
        else:
            result[key] = cleaned
    if problems:
        raise ValidationFailed(details=problems)
    return result


def resolve(kind_key: str, stored: Mapping[str, Any] | None) -> DocSettings:
    """What to draw ``kind_key`` with. Anything unknown or malformed in the stored form is
    ignored, so a design saved before a section was added or renamed still prints."""
    kind = kinds.get(kind_key)
    if kind is None or not isinstance(stored, Mapping):
        return DocSettings(
            details_key=kind.details_key if kind else "details",
            declared=tuple(s.key for s in kind.sections) if kind else (),
        )
    known_sections = {s.key for s in kind.sections}
    known_columns = {c.key for c in kind.columns}
    sections = {
        key: Choice(
            visible=bool(raw.get("visible", True)),
            label=str(raw.get("label", "")),
            order=raw["order"] if isinstance(raw.get("order"), int) else None,
        )
        for key, raw in (stored.get("sections") or {}).items()
        if key in known_sections and isinstance(raw, Mapping)
    }
    columns = {
        key: Choice(visible=bool(raw.get("visible", True)), label=str(raw.get("label", "")))
        for key, raw in (stored.get("columns") or {}).items()
        if key in known_columns and isinstance(raw, Mapping)
    }
    texts = tuple(
        TextBlock(str(t.get("title", "")), str(t.get("body", "")), str(t.get("position", "end")))
        for t in (stored.get("texts") or [])
        if isinstance(t, Mapping) and t.get("position") in POSITIONS
    )
    layout = stored.get("layout")
    return DocSettings(
        layout=layout if layout in LAYOUTS else "classic",
        sections=sections,
        columns=columns,
        texts=texts,
        details_key=kind.details_key,
        declared=tuple(s.key for s in kind.sections),
    )


def schema(kind: kinds.Kind) -> dict[str, Any]:
    """A kind's schema for the editor: its sections and columns with their defaults."""
    return {
        "key": kind.key,
        "label": kind.label,
        "sections": [
            {
                "key": s.key,
                "label": s.label,
                "can_hide": s.can_hide,
                "movable": s.movable,
                "labelled": s.labelled,
            }
            for s in kind.sections
        ],
        "columns": [
            {"key": c.key, "label": c.label, "weight": c.weight, "can_hide": c.can_hide}
            for c in kind.columns
        ],
        "defaults": default_config(kind),
        "layouts": list(LAYOUTS),
        "positions": list(POSITIONS),
        "limits": {
            "text_blocks": MAX_TEXT_BLOCKS,
            "title": TITLE_LIMIT,
            "body": BODY_LIMIT,
            "label": LABEL_LIMIT,
        },
    }
