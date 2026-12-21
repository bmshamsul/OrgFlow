"""HR configuration: sections, fields and document types (PO decision 2026-12-14: every HR field is
configurable). The built-in fields (``is_system``) keep their key and type and cannot be deleted;
their label, section, required, onboarding, private and ordering settings are editable.

A field with stored values is never deleted: it is made inactive and its values are kept. A choice
option that is in use is never removed: it is retired, stays readable and can no longer be picked.
"""

import re
import uuid
from collections.abc import Mapping, Sequence
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    PermissionDenied,
    ValidationFailed,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr import fieldtypes
from orgflow.modules.hr.models import (
    EmployeeDocument,
    HrDocumentType,
    HrField,
    HrFieldSection,
    HrFieldValue,
    ProfileRequestItem,
)
from orgflow.modules.modules.interface import requires_module

MODULE = "hr"
PROFILES = "hr.profiles"
DOCUMENTS = "hr.documents"
KEY = re.compile(r"[a-z][a-z0-9_]{1,49}")
ORDER_STEP = 10


def error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:44]
    if not slug or not slug[0].isalpha():
        slug = f"f_{slug}".strip("_")
    return slug or "field"


def _text(
    data: Mapping[str, Any], name: str, limit: int, *, required: bool
) -> dict[str, str] | str | None:
    """The cleaned text, an error dict, or None when the key is absent."""
    if name not in data:
        return error(name, "REQUIRED", "This field is required.") if required else None
    value = data[name]
    if not isinstance(value, str) or (required and not value.strip()):
        return error(name, "REQUIRED" if required else "INVALID", "Enter text.")
    value = value.strip()
    if len(value) > limit:
        return error(name, "TOO_LONG", f"Use at most {limit} characters.")
    return value


def _flags(
    data: Mapping[str, Any], names: Sequence[str], errors: list[dict[str, str]]
) -> dict[str, bool]:
    found: dict[str, bool] = {}
    for name in names:
        if name in data:
            if not isinstance(data[name], bool):
                errors.append(error(name, "INVALID", "Must be true or false."))
            else:
                found[name] = data[name]
    return found


def _uuid_or_none(value: Any) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        return None


def _unknown(data: Mapping[str, Any], allowed: Sequence[str]) -> None:
    unknown = sorted(set(data) - set(allowed))
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )


# --- sections -----------------------------------------------------------------------------------

SECTION_FIELDS = ("name", "is_active")


def _section_body(s: HrFieldSection) -> dict[str, Any]:
    return {"key": s.key, "name": s.name, "is_active": s.is_active, "order": s.order}


def _section_for_update(section_id: Any) -> HrFieldSection:
    try:
        return HrFieldSection.objects.select_for_update().get(pk=section_id)
    except (HrFieldSection.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Section not found.") from None


def _next_order(model: Any, **where: Any) -> int:
    last = model.objects.filter(**where).order_by("-order").values_list("order", flat=True).first()
    return (last or 0) + ORDER_STEP


@requires_module(MODULE, PROFILES)
@transaction.atomic
def create_section(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> HrFieldSection:
    _unknown(data, SECTION_FIELDS)
    name = _text(data, "name", 100, required=True)
    if not isinstance(name, str):
        raise ValidationFailed(details=[name or error("name", "REQUIRED", "Enter a name.")])
    base = _slug(name)
    key, n = base, 2
    while HrFieldSection.objects.filter(key=key).exists():
        key, n = f"{base[:46]}_{n}", n + 1
    try:
        with transaction.atomic():
            section = HrFieldSection.objects.create(
                key=key, name=name, order=_next_order(HrFieldSection)
            )
    except IntegrityError:
        raise Conflict("A section with this name already exists.") from None
    record(
        module=MODULE,
        action="hr_section.create",
        entity_type="hr.section",
        entity_id=section.pk,
        actor=actor,
        after=_section_body(section),
    )
    return section


@requires_module(MODULE, PROFILES)
@transaction.atomic
def update_section(
    section_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> HrFieldSection:
    _unknown(data, SECTION_FIELDS)
    section = _section_for_update(section_id)
    errors: list[dict[str, str]] = []
    changes: dict[str, Any] = {}
    name = _text(data, "name", 100, required=True) if "name" in data else None
    if isinstance(name, dict):
        errors.append(name)
    elif name is not None:
        changes["name"] = name
    changes.update(_flags(data, ("is_active",), errors))
    if errors:
        raise ValidationFailed(details=errors)
    before = _section_body(section)
    for attr, value in changes.items():
        setattr(section, attr, value)
    try:
        with transaction.atomic():
            section.save()
    except IntegrityError:
        raise Conflict("A section with this name already exists.") from None
    record(
        module=MODULE,
        action="hr_section.update",
        entity_type="hr.section",
        entity_id=section.pk,
        actor=actor,
        before=before,
        after=_section_body(section),
    )
    return section


@requires_module(MODULE, PROFILES)
@transaction.atomic
def delete_section(section_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    section = _section_for_update(section_id)
    if section.is_system:
        raise DependencyViolation("A built-in section cannot be deleted; make it inactive.")
    if section.fields.exists():
        raise DependencyViolation("This section still has fields. Move or delete them first.")
    before = _section_body(section)
    pk = section.pk
    section.delete()
    record(
        module=MODULE,
        action="hr_section.delete",
        entity_type="hr.section",
        entity_id=pk,
        actor=actor,
        before=before,
    )


def _reorder(rows: list[Any], ids: Any, what: str) -> list[Any]:
    wanted = [_uuid_or_none(i) for i in ids] if isinstance(ids, list) else None
    if wanted is None or None in wanted or len(set(wanted)) != len(wanted):
        raise ValidationFailed(details=[error("ids", "INVALID", f"Give the {what} IDs in order.")])
    if set(wanted) != {r.pk for r in rows}:
        raise Conflict(f"The list of {what} changed. Reload and try again.")
    by_id = {r.pk: r for r in rows}
    return [by_id[i] for i in wanted]


@requires_module(MODULE, PROFILES)
@transaction.atomic
def reorder_sections(ids: Any, *, actor: Actor = SYSTEM_ACTOR) -> list[HrFieldSection]:
    rows = list(HrFieldSection.objects.select_for_update().all())
    ordered = _reorder(rows, ids, "section")
    for index, section in enumerate(ordered, start=1):
        if section.order != index * ORDER_STEP:
            section.order = index * ORDER_STEP
            section.save(update_fields=["order"])
    record(
        module=MODULE,
        action="hr_section.reorder",
        entity_type="hr.section",
        entity_id="all",
        actor=actor,
        after={"order": [s.key for s in ordered]},
    )
    return ordered


# --- fields -------------------------------------------------------------------------------------

FIELD_WRITE = (
    "key",
    "label",
    "help_text",
    "section_id",
    "field_type",
    "options",
    "validation",
    "required",
    "on_onboarding",
    "private",
    "employee_can_edit",
    "is_active",
)
FLAGS = ("required", "on_onboarding", "private", "employee_can_edit", "is_active")


def field_snapshot(f: HrField) -> dict[str, Any]:
    return {
        "key": f.key,
        "label": f.label,
        "help_text": f.help_text,
        "section": f.section.key,
        "field_type": f.field_type,
        "options": f.options,
        "validation": f.validation,
        "required": f.required,
        "on_onboarding": f.on_onboarding,
        "private": f.private,
        "employee_can_edit": f.employee_can_edit,
        "is_active": f.is_active,
    }


def _field_for_update(field_id: Any) -> HrField:
    try:
        return HrField.objects.select_for_update().select_related("section").get(pk=field_id)
    except (HrField.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Field not found.") from None


def _check_unprivate(was_private: bool, clean: Mapping[str, Any], may_unprivate: bool) -> None:
    """Making private data ordinary needs the right to see it, organization-wide."""
    if was_private and clean.get("private") is False and not may_unprivate:
        raise PermissionDenied(
            "Only people who may see this data across the whole organization can stop it from "
            "being private."
        )


def _values_use(field: HrField, option_value: str) -> bool:
    for stored in HrFieldValue.objects.filter(field=field).values_list("value", flat=True):
        if stored == option_value or (isinstance(stored, list) and option_value in stored):
            return True
    return False


def _merge_options(field: HrField, submitted: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """An option that is in use stays (retired at most); an unused one may be dropped."""
    kept = {o["value"] for o in submitted}
    for old in field.options:
        if old["value"] not in kept and _values_use(field, old["value"]):
            raise DependencyViolation(
                f"The option {old['label']!r} is in use. Retire it instead of removing it.",
                details=[error("options", "OPTION_IN_USE", "Retire the option instead.")],
            )
    return submitted


def _clean_field(data: Mapping[str, Any], field: HrField | None) -> dict[str, Any]:
    """The changes to apply (model attribute -> value); raises ValidationFailed."""
    creating = field is None
    _unknown(data, FIELD_WRITE)
    errors: list[dict[str, str]] = []
    clean: dict[str, Any] = {}
    label = _text(data, "label", 100, required=True) if "label" in data or creating else None
    if isinstance(label, dict):
        errors.append(label)
    elif label is not None:
        clean["label"] = label
    help_text = _text(data, "help_text", 300, required=False) if "help_text" in data else None
    if isinstance(help_text, dict):
        errors.append(help_text)
    elif help_text is not None:
        clean["help_text"] = help_text
    clean.update(_flags(data, FLAGS, errors))
    if "section_id" in data or creating:
        section_id = _uuid_or_none(data.get("section_id"))
        section = HrFieldSection.objects.filter(pk=section_id).first() if section_id else None
        if section is None:
            errors.append(error("section_id", "INVALID", "Choose a section."))
        else:
            clean["section"] = section
    # key and type
    if "key" in data:
        key = data["key"]
        if field is not None:
            if key != field.key:
                errors.append(error("key", "IMMUTABLE", "A field key cannot change."))
        elif not isinstance(key, str) or not KEY.fullmatch(key):
            errors.append(error("key", "INVALID", "Use lowercase letters, digits and underscores."))
        else:
            clean["key"] = key
    if "field_type" in data or creating:
        chosen = data.get("field_type")
        if chosen not in fieldtypes.TYPES:
            errors.append(error("field_type", "INVALID", "Choose a field type."))
        elif field is not None and chosen != field.field_type:
            if field.is_system:
                errors.append(error("field_type", "IMMUTABLE", "A built-in field keeps its type."))
            elif HrFieldValue.objects.filter(field=field).exists():
                errors.append(
                    error("field_type", "IN_USE", "The type cannot change once values exist.")
                )
            else:
                clean["field_type"] = chosen
        elif field is None:
            clean["field_type"] = chosen
    kind: str = clean.get("field_type") or (field.field_type if field is not None else "")
    if errors:
        raise ValidationFailed(details=errors)
    spec = fieldtypes.TYPES[kind]
    try:
        if spec.get("options"):
            if "options" in data or creating or "field_type" in clean:
                submitted = fieldtypes.clean_option_list(data.get("options"))
                clean["options"] = (
                    _merge_options(field, submitted)
                    if field is not None and field.field_type == kind
                    else submitted
                )
        elif "options" in data and data["options"] not in (None, []):
            raise fieldtypes.FieldProblem("INVALID", "Only choice fields have options.")
        elif field is not None and field.options and "field_type" in clean:
            clean["options"] = []
    except fieldtypes.FieldProblem as problem:
        raise ValidationFailed(details=[error("options", problem.code, problem.message)]) from None
    try:
        if "validation" in data or "field_type" in clean:
            clean["validation"] = fieldtypes.clean_limits(kind, data.get("validation"))
    except fieldtypes.FieldProblem as problem:
        raise ValidationFailed(
            details=[error("validation", problem.code, problem.message)]
        ) from None
    if kind == "file":
        if clean.get("employee_can_edit"):
            raise ValidationFailed(
                details=[
                    error(
                        "employee_can_edit", "INVALID", "Employees cannot upload files themselves."
                    )
                ]
            )
        clean["employee_can_edit"] = False
    return clean


@requires_module(MODULE, PROFILES)
@transaction.atomic
def create_field(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> HrField:
    clean = _clean_field(data, None)
    if "key" not in clean:
        base = _slug(clean["label"])
        key, n = base, 2
        while HrField.objects.filter(key=key).exists():
            key, n = f"{base[:46]}_{n}", n + 1
        clean["key"] = key
    if not KEY.fullmatch(clean["key"]):
        raise ValidationFailed(
            details=[error("key", "INVALID", "Use lowercase letters, digits and underscores.")]
        )
    clean["order"] = _next_order(HrField, section=clean["section"])
    try:
        with transaction.atomic():
            field = HrField.objects.create(**clean)
    except IntegrityError as exc:
        which = "key" if "key" in str(exc) else "label"
        raise Conflict(f"A field with this {which} already exists.") from None
    record(
        module=MODULE,
        action="hr_field.create",
        entity_type="hr.field",
        entity_id=field.pk,
        actor=actor,
        after=field_snapshot(field),
    )
    return field


@requires_module(MODULE, PROFILES)
@transaction.atomic
def update_field(
    field_id: Any,
    data: Mapping[str, Any],
    *,
    actor: Actor = SYSTEM_ACTOR,
    may_unprivate: bool = False,
) -> HrField:
    """``may_unprivate``: the caller holds ``hr.private.view`` for the whole organization. Without
    it a private field cannot be made ordinary, which would show its values to people who may not
    see private data."""
    field = _field_for_update(field_id)
    clean = _clean_field(data, field)
    _check_unprivate(field.private, clean, may_unprivate)
    before = field_snapshot(field)
    moved = "section" in clean and clean["section"].pk != field.section_id
    for attr, value in clean.items():
        setattr(field, attr, value)
    if moved:
        field.order = _next_order(HrField, section=field.section)
    try:
        with transaction.atomic():
            field.save()
    except IntegrityError:
        raise Conflict("A field with this label already exists.") from None
    record(
        module=MODULE,
        action="hr_field.update",
        entity_type="hr.field",
        entity_id=field.pk,
        actor=actor,
        before=before,
        after=field_snapshot(field),
        security=before["private"] != field.private,
    )
    return field


@requires_module(MODULE, PROFILES)
@transaction.atomic
def delete_field(field_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    field = _field_for_update(field_id)
    if field.is_system:
        raise DependencyViolation("A built-in field cannot be deleted; make it inactive.")
    if field.values.exists() or ProfileRequestItem.objects.filter(field=field).exists():
        raise DependencyViolation(
            "This field has values or was requested from employees. Make it inactive instead; "
            "the values are kept."
        )
    before = field_snapshot(field)
    pk = field.pk
    field.delete()
    record(
        module=MODULE,
        action="hr_field.delete",
        entity_type="hr.field",
        entity_id=pk,
        actor=actor,
        before=before,
    )


@requires_module(MODULE, PROFILES)
@transaction.atomic
def reorder_fields(section_id: Any, ids: Any, *, actor: Actor = SYSTEM_ACTOR) -> list[HrField]:
    section = _section_for_update(section_id)
    rows = list(HrField.objects.select_for_update().filter(section=section))
    ordered = _reorder(rows, ids, "field")
    for index, field in enumerate(ordered, start=1):
        if field.order != index * ORDER_STEP:
            field.order = index * ORDER_STEP
            field.save(update_fields=["order"])
    record(
        module=MODULE,
        action="hr_field.reorder",
        entity_type="hr.section",
        entity_id=section.pk,
        actor=actor,
        after={"order": [f.key for f in ordered]},
    )
    return ordered


# --- document types -----------------------------------------------------------------------------

DOCTYPE_FIELDS = ("name", "private", "requires_expiry", "required", "is_active")


def doctype_snapshot(t: HrDocumentType) -> dict[str, Any]:
    return {
        "name": t.name,
        "private": t.private,
        "requires_expiry": t.requires_expiry,
        "required": t.required,
        "is_active": t.is_active,
    }


def _clean_doctype(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    _unknown(data, DOCTYPE_FIELDS)
    errors: list[dict[str, str]] = []
    clean: dict[str, Any] = {}
    if "name" in data or creating:
        name = _text(data, "name", 100, required=True)
        if isinstance(name, dict):
            errors.append(name)
        else:
            clean["name"] = name
    clean.update(_flags(data, DOCTYPE_FIELDS[1:], errors))
    if errors:
        raise ValidationFailed(details=errors)
    return clean


def _doctype_for_update(type_id: Any) -> HrDocumentType:
    try:
        return HrDocumentType.objects.select_for_update().get(pk=type_id)
    except (HrDocumentType.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Document type not found.") from None


@requires_module(MODULE, DOCUMENTS)
@transaction.atomic
def create_document_type(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> HrDocumentType:
    clean = _clean_doctype(data, creating=True)
    try:
        with transaction.atomic():
            doctype = HrDocumentType.objects.create(**clean)
    except IntegrityError:
        raise Conflict("A document type with this name already exists.") from None
    record(
        module=MODULE,
        action="hr_document_type.create",
        entity_type="hr.document_type",
        entity_id=doctype.pk,
        actor=actor,
        after=doctype_snapshot(doctype),
    )
    return doctype


@requires_module(MODULE, DOCUMENTS)
@transaction.atomic
def update_document_type(
    type_id: Any,
    data: Mapping[str, Any],
    *,
    actor: Actor = SYSTEM_ACTOR,
    may_unprivate: bool = False,
) -> HrDocumentType:
    """``may_unprivate``: the caller holds ``hr.document_private.view`` organization-wide."""
    doctype = _doctype_for_update(type_id)
    clean = _clean_doctype(data, creating=False)
    _check_unprivate(doctype.private, clean, may_unprivate)
    before = doctype_snapshot(doctype)
    for attr, value in clean.items():
        setattr(doctype, attr, value)
    try:
        with transaction.atomic():
            doctype.save()
    except IntegrityError:
        raise Conflict("A document type with this name already exists.") from None
    record(
        module=MODULE,
        action="hr_document_type.update",
        entity_type="hr.document_type",
        entity_id=doctype.pk,
        actor=actor,
        before=before,
        after=doctype_snapshot(doctype),
        security=before["private"] != doctype.private,
    )
    return doctype


@requires_module(MODULE, DOCUMENTS)
@transaction.atomic
def delete_document_type(type_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    doctype = _doctype_for_update(type_id)
    if (
        EmployeeDocument.objects.filter(document_type=doctype).exists()
        or ProfileRequestItem.objects.filter(document_type=doctype).exists()
    ):
        raise DependencyViolation("This document type is used. Make it inactive instead.")
    before = doctype_snapshot(doctype)
    pk = doctype.pk
    doctype.delete()
    record(
        module=MODULE,
        action="hr_document_type.delete",
        entity_type="hr.document_type",
        entity_id=pk,
        actor=actor,
        before=before,
    )


SELF_EDIT_DEFAULTS = (
    "emergency_contact_name",
    "emergency_contact_phone",
    "emergency_contact_relation",
    "present_address",
)


def default_self_edit() -> list[str]:
    """Let employees change their emergency contact and address themselves. A data-only step (no
    audit, works while HR is off, as the seeds need): it only turns the flag on, only for fields
    that exist, and returns the keys it changed."""
    keys = list(
        HrField.objects.filter(key__in=SELF_EDIT_DEFAULTS, employee_can_edit=False)
        .exclude(field_type="file")
        .values_list("key", flat=True)
    )
    HrField.objects.filter(key__in=keys).update(employee_can_edit=True)
    return sorted(keys, key=SELF_EDIT_DEFAULTS.index)
