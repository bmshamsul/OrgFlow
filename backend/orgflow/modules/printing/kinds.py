"""The printable kinds modules register: a key such as ``sales.invoice``, a label, a builder that
draws a SAMPLE document (invented data, never a real record) for the design preview, and the
SCHEMA of the document: its sections and table columns, each with a stable key, a default label
and whether it may be hidden. The company design stores choices per kind against these keys."""

import dataclasses
from collections.abc import Callable, Sequence

from orgflow.common import pdf

Build = Callable[[pdf.Flow], None]


@dataclasses.dataclass(frozen=True)
class SectionDef:
    """One part of a document. ``label`` is the heading as printed by default; ``labelled`` says
    whether the heading may be renamed (a section without a heading, such as the totals, cannot).
    A section that is not ``movable`` keeps its place at the top, in the declared order."""

    key: str
    label: str
    can_hide: bool = True
    movable: bool = True
    labelled: bool = True


@dataclasses.dataclass(frozen=True)
class ColumnDef:
    """One column of a table. ``weight`` is its share of the width; the table fills the page."""

    key: str
    label: str
    weight: float
    can_hide: bool = True
    align: str = "left"  # left | right | center


@dataclasses.dataclass(frozen=True)
class Kind:
    key: str
    label: str
    sample: Build
    module: str
    feature: str | None = None
    sections: tuple[SectionDef, ...] = ()
    columns: tuple[ColumnDef, ...] = ()
    # The section after which a text block placed "after the details" is drawn.
    details_key: str = "details"


_kinds: dict[str, Kind] = {}


def register(
    key: str,
    label: str,
    sample: Build,
    *,
    module: str | None = None,
    feature: str | None = None,
    sections: Sequence[SectionDef] = (),
    columns: Sequence[ColumnDef] = (),
    details_key: str = "details",
) -> None:
    owner = module or key.split(".", 1)[0]
    _kinds[key] = Kind(
        key, label, sample, owner, feature, tuple(sections), tuple(columns), details_key
    )


def get(key: str) -> Kind | None:
    return _kinds.get(key)


def all_kinds() -> list[Kind]:
    return sorted(_kinds.values(), key=lambda k: k.key)


def pdf_columns(columns: Sequence[ColumnDef]) -> list[pdf.Column]:
    return [pdf.Column(c.label, c.weight, c.align, c.key) for c in columns]
