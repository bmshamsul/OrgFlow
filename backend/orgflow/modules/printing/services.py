"""Reading and saving the print design. Every save makes a new immutable version."""

import uuid
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Max

from orgflow.common import pdf
from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.audit.interface import Actor, record
from orgflow.modules.files import interface as files
from orgflow.modules.printing import design, policies
from orgflow.modules.printing.models import PrintDesign, PrintDesignVersion

MODULE = "printing"
ENTITY = "print_design"


def _row() -> PrintDesign:
    found = PrintDesign.objects.select_related("version").first()
    if found is None:
        # The migration creates the design. A database emptied afterwards (a test that truncates
        # every table) gets the defaults again as version 1.
        first_version = PrintDesignVersion.objects.order_by("number").first()
        if first_version is None:
            first_version = PrintDesignVersion.objects.create(
                number=1, settings=dict(design.DEFAULTS), note="Default"
            )
        PrintDesign.objects.get_or_create(defaults={"version": first_version})
        found = PrintDesign.objects.select_related("version").get()
    return found


def settings_of(version: PrintDesignVersion) -> dict[str, Any]:
    """The settings of a version over the defaults (a setting added later has its default)."""
    return {**design.DEFAULTS, **version.settings}


def current() -> PrintDesignVersion:
    return _row().version


def first() -> PrintDesignVersion:
    _row()
    found = PrintDesignVersion.objects.order_by("number").first()
    if found is None:
        raise NotFound("The print design has not been set up.")
    return found


def version_by_id(version_id: uuid.UUID | str | None) -> PrintDesignVersion | None:
    if version_id is None:
        return None
    try:
        return PrintDesignVersion.objects.filter(pk=version_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def body(version: PrintDesignVersion) -> dict[str, Any]:
    return {
        "version": version.pk,
        "number": version.number,
        "settings": settings_of(version),
        "created_at": version.created_at,
        "note": version.note,
    }


def _audit_documents(documents: Any) -> dict[str, Any]:
    """Per kind: layout, hidden parts and the shape of the text blocks (never their text)."""
    out: dict[str, Any] = {}
    for key, cfg in (documents or {}).items():
        out[key] = {
            "layout": cfg.get("layout"),
            "hidden_sections": sorted(
                k for k, v in cfg.get("sections", {}).items() if not v["visible"]
            ),
            "renamed_sections": sorted(k for k, v in cfg.get("sections", {}).items() if v["label"]),
            "hidden_columns": sorted(
                k for k, v in cfg.get("columns", {}).items() if not v["visible"]
            ),
            "renamed_columns": sorted(k for k, v in cfg.get("columns", {}).items() if v["label"]),
            "text_blocks": [
                {"title": t["title"], "position": t["position"], "length": len(t["body"])}
                for t in cfg.get("texts", [])
            ],
        }
    return out


def _save(
    settings_new: Mapping[str, Any], *, user: Any, note: str, action: str
) -> PrintDesignVersion:
    _row()
    with transaction.atomic():
        row = PrintDesign.objects.select_for_update(of=("self",)).select_related("version").get()
        before = settings_of(row.version)
        if dict(settings_new) == before:
            return row.version
        number = (PrintDesignVersion.objects.aggregate(top=Max("number"))["top"] or 0) + 1
        made = PrintDesignVersion.objects.create(
            number=number, settings=dict(settings_new), note=note, created_by=user
        )
        row.version = made
        row.save(update_fields=["version"])
        changed = sorted(k for k in settings_new if settings_new[k] != before.get(k))
        shown_before = {k: before.get(k) for k in changed}
        shown_after = {k: settings_new[k] for k in changed}
        if "documents" in changed:
            # The wording of a text block (terms, bank details) is company text that can hold
            # account numbers: the audit log keeps the kinds and what was chosen, not the words.
            shown_before["documents"] = _audit_documents(before.get("documents"))
            shown_after["documents"] = _audit_documents(settings_new["documents"])
        record(
            module=MODULE,
            action=action,
            entity_type=ENTITY,
            entity_id=row.pk,
            actor=Actor(user.pk),
            before=shown_before,
            after=shown_after,
            context={"version": number},
        )
        return made


def update(data: Mapping[str, Any], *, user: Any) -> PrintDesignVersion:
    """Save ``data`` (any of the settings, the rest kept) as a new version."""
    base = settings_of(current())
    return _save(design.validate(data, base=base), user=user, note="", action="print_design.update")


def reset(*, user: Any) -> PrintDesignVersion:
    """The default settings as a new version (the logo is kept out: a reset removes it too)."""
    return _save(
        dict(design.DEFAULTS), user=user, note="Reset to default", action="print_design.reset"
    )


def versions() -> list[PrintDesignVersion]:
    return list(PrintDesignVersion.objects.select_related("created_by").order_by("-number")[:100])


def set_logo(*, user: Any, filename: str, content: bytes) -> PrintDesignVersion:
    """Store ``content`` as the logo (PNG or JPEG, at most 2 MB) and save a version that uses it."""
    if not content:
        raise ValidationFailed(
            details=[{"field": "file", "code": "EMPTY", "message": "The file is empty."}]
        )
    if len(content) > policies.MAX_LOGO_BYTES:
        raise ValidationFailed(
            details=[
                {
                    "field": "file",
                    "code": "FILE_TOO_LARGE",
                    "message": "The logo must be 2 MB or smaller.",
                }
            ]
        )
    try:
        pdf.parse_image(content)
    except pdf.ImageError as error:
        raise ValidationFailed(
            details=[{"field": "file", "code": "TYPE_NOT_ALLOWED", "message": str(error)}]
        ) from None
    with transaction.atomic():
        stored = files.upload(
            user=user, purpose=policies.LOGO_PURPOSE, filename=filename, content=content
        )
        row = _row()
        files.link(
            stored.pk,
            user=user,
            owner_module=MODULE,
            owner_type=policies.OWNER_TYPE,
            owner_id=row.pk,
            purpose=policies.LOGO_PURPOSE,
        )
        base = settings_of(current())
        base["logo_file_id"] = str(stored.pk)
        return _save(base, user=user, note="Logo changed", action="print_design.update")


def remove_logo(*, user: Any) -> PrintDesignVersion:
    base = settings_of(current())
    base["logo_file_id"] = None
    return _save(base, user=user, note="Logo removed", action="print_design.update")


def logo_bytes(settings_: Mapping[str, Any]) -> bytes | None:
    file_id = settings_.get("logo_file_id")
    if not file_id:
        return None
    return files.read_trusted(file_id, purpose=policies.LOGO_PURPOSE)
