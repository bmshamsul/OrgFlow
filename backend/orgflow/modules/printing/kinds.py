"""The printable kinds modules register: a key such as ``sales.invoice``, a label, and a builder
that draws a SAMPLE document (invented data, never a real record) for the design preview."""

import dataclasses
from collections.abc import Callable

from orgflow.common import pdf

Build = Callable[[pdf.Flow], None]


@dataclasses.dataclass(frozen=True)
class Kind:
    key: str
    label: str
    sample: Build
    module: str
    feature: str | None = None


_kinds: dict[str, Kind] = {}


def register(
    key: str, label: str, sample: Build, *, module: str | None = None, feature: str | None = None
) -> None:
    owner = module or key.split(".", 1)[0]
    _kinds[key] = Kind(key, label, sample, owner, feature)


def get(key: str) -> Kind | None:
    return _kinds.get(key)


def all_kinds() -> list[Kind]:
    return sorted(_kinds.values(), key=lambda k: k.key)
