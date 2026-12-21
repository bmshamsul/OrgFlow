"""Public interface of the ``printing`` platform service. Consumers register their printable kinds
(with a sample body for the design preview and the schema of the document: its sections and
table columns) and draw their documents through ``render``."""

import uuid

from orgflow.modules.printing import blocks, services
from orgflow.modules.printing.kinds import ColumnDef, SectionDef, pdf_columns
from orgflow.modules.printing.kinds import register as register_kind
from orgflow.modules.printing.render import STATUS_LABELS, preview, render


def current_version() -> uuid.UUID:
    """The id of the design a document printed now would use (stored on an issued invoice)."""
    return services.current().pk


def first_version() -> uuid.UUID:
    """The id of the first (default) design: what a document issued before designs existed uses."""
    return services.first().pk


__all__ = [
    "ColumnDef",
    "SectionDef",
    "blocks",
    "pdf_columns",
    "STATUS_LABELS",
    "current_version",
    "first_version",
    "preview",
    "register_kind",
    "render",
]
