"""Profile values: reading an employee's profile and saving values.

Who may see or change what is decided by the caller (the API passes plain booleans); this module
applies the rules that hold for everyone:

* a value is validated by the type of its field on the server;
* a field marked ``private`` is shown and saved only when the caller may handle private data, and
  its value is audited masked;
* required fields are enforced when the employee is onboarded and when a section is saved, never
  retroactively: a field added later shows as "missing" in the completeness summary instead of
  blocking every save.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from django.db import transaction

from orgflow.common.errors import NotFound, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import is_attachable, links_of_many
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.files.interface import retire as retire_file
from orgflow.modules.hr import completion, fieldtypes, profile_requests
from orgflow.modules.hr.config import MODULE, PROFILES, error
from orgflow.modules.hr.models import HrField, HrFieldSection, HrFieldValue
from orgflow.modules.modules.interface import ensure_enabled, requires_module
from orgflow.modules.people.interface import Employee

FIELD_FILE_PURPOSE = "hr.field_file"
FIELD_VALUE_OWNER = "hr.field_value"


@dataclass(frozen=True)
class Rights:
    """What the caller may do with one employee's profile."""

    see_private: bool = False
    update: bool = False
    update_private: bool = False
    self_service: bool = False  # own profile: only fields marked employee_can_edit
    # Own profile: ids of the fields HR asked for (open request items); the employee may fill
    # these even when they are not marked employee_can_edit.
    requested: frozenset[Any] = frozenset()
    # Whether the caller may see that private document types are missing (hr.document_private.view).
    see_private_documents: bool = False

    def may_see(self, field: HrField) -> bool:
        return self.see_private or not field.private or self.self_service

    def may_edit(self, field: HrField) -> bool:
        if self.self_service:
            return field.employee_can_edit or (
                field.pk in self.requested and field.field_type != "file"
            )
        if not self.update:
            return False
        return self.update_private or not field.private


def _fields(*, active_only: bool = True) -> list[HrField]:
    queryset = HrField.objects.select_related("section").order_by(
        "section__order", "section__name", "order", "label"
    )
    return list(
        queryset.filter(is_active=True, section__is_active=True) if active_only else queryset
    )


def field_body(f: HrField, *, editable: bool | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {
        "id": f.pk,
        "key": f.key,
        "label": f.label,
        "help_text": f.help_text,
        "section_id": f.section_id,
        "field_type": f.field_type,
        "options": f.options,
        "validation": f.validation,
        "required": f.required,
        "on_onboarding": f.on_onboarding,
        "private": f.private,
        "employee_can_edit": f.employee_can_edit,
        "is_active": f.is_active,
        "is_system": f.is_system,
        "order": f.order,
    }
    if editable is not None:
        body["editable"] = editable
    return body


def _stored(employee_ids: list[Any]) -> dict[tuple[Any, Any], HrFieldValue]:
    rows = HrFieldValue.objects.filter(employee_id__in=employee_ids)
    return {(r.employee_id, r.field_id): r for r in rows}


def completeness(fields: list[HrField], values: Mapping[Any, Any]) -> dict[str, Any]:
    """Required fields (that the caller can see) with and without a value."""
    required = [f for f in fields if f.required]
    missing = [f.key for f in required if fieldtypes.is_empty(values.get(f.pk))]
    return {
        "required": len(required),
        "filled": len(required) - len(missing),
        "missing": missing,
        "complete": not missing,
    }


def build_profile(employee: Employee, rights: Rights) -> dict[str, Any]:
    """The employee's profile grouped by section, with a completeness summary. A constant number
    of queries whatever the number of fields."""
    fields = [f for f in _fields() if rights.may_see(f)]
    stored = _stored([employee.pk])
    values = {
        f.pk: stored[(employee.pk, f.pk)].value for f in fields if (employee.pk, f.pk) in stored
    }
    file_rows = {
        str(row.pk): row
        for row in (
            stored[(employee.pk, f.pk)]
            for f in fields
            if f.field_type == "file" and (employee.pk, f.pk) in stored
        )
    }
    files = links_of_many(FIELD_VALUE_OWNER, list(file_rows)) if file_rows else {}
    sections: dict[Any, dict[str, Any]] = {}
    for f in fields:
        sections.setdefault(
            f.section_id,
            {"id": f.section_id, "key": f.section.key, "name": f.section.name, "fields": []},
        )
        item = field_body(f, editable=rights.may_edit(f))
        item["value"] = values.get(f.pk)
        if f.field_type == "file" and (employee.pk, f.pk) in stored:
            current = str(values.get(f.pk) or "")
            linked = [
                found
                for found in files.get(str(stored[(employee.pk, f.pk)].pk), [])
                if str(found.pk) == current
            ]
            item["file"] = (
                {"id": linked[-1].pk, "name": linked[-1].original_name, "size": linked[-1].size}
                if linked
                else None
            )
        sections[f.section_id]["fields"].append(item)
    return {
        "employee": {
            "id": employee.pk,
            "employee_code": employee.employee_code,
            "full_name": employee.full_name,
        },
        "sections": list(sections.values()),
        "completeness": completeness(fields, values),
        "completion": completion.completion_of(
            employee,
            see_private_fields=rights.see_private or rights.self_service,
            see_private_documents=rights.see_private_documents or rights.self_service,
        ),
        "can_edit": any(item["editable"] for s in sections.values() for item in s["fields"]),
    }


def definitions(
    *, rights: Rights, onboarding: bool = False, include_inactive: bool = False
) -> dict[str, Any]:
    """Section and field definitions the caller may see (``onboarding``: the ones to fill when
    adding an employee that the caller may fill)."""
    fields = _fields(active_only=not include_inactive)
    if onboarding:
        fields = [f for f in fields if f.on_onboarding and rights.may_edit(f)]
    else:
        fields = [f for f in fields if rights.may_see(f) or include_inactive]
    sections = {f.section_id: f.section for f in fields}
    if include_inactive:
        sections = {s.pk: s for s in HrFieldSection.objects.all()}
    return {
        "sections": [
            {"id": s.pk, "key": s.key, "name": s.name, "order": s.order, "is_active": s.is_active}
            for s in sorted(sections.values(), key=lambda s: (s.order, s.name))
        ],
        "fields": [field_body(f, editable=rights.may_edit(f)) for f in fields],
    }


# --- saving -------------------------------------------------------------------------------------


def _label(field: HrField) -> str:
    return field.label


def _prepare(
    values: Mapping[str, Any],
    *,
    employee: Employee | None,
    rights: Rights,
    onboarding: bool,
) -> tuple[dict[str, tuple[HrField, Any]], list[dict[str, str]]]:
    """Validate ``values``. Returns the cleaned values by field key and the errors."""
    if not isinstance(values, Mapping):
        raise ValidationFailed(details=[error("values", "INVALID", "Send an object of values.")])
    all_fields = _fields()
    by_key = {f.key: f for f in all_fields}
    existing: dict[Any, Any] = {}
    if employee is not None:
        existing = {
            f_id: row.value
            for (e_id, f_id), row in _stored([employee.pk]).items()
            if e_id == employee.pk
        }
    errors: list[dict[str, str]] = []
    cleaned: dict[str, tuple[HrField, Any]] = {}
    for key, raw in values.items():
        name = f"values.{key}"
        field = by_key.get(key)
        if field is None:
            errors.append(error(name, "UNKNOWN_FIELD", "Unknown field."))
        elif not rights.may_edit(field):
            errors.append(error(name, "FORBIDDEN", "You cannot change this."))
        else:
            try:
                cleaned[key] = (
                    field,
                    fieldtypes.normalize(
                        field.field_type,
                        raw,
                        options=field.options,
                        limits=field.validation,
                        current=existing.get(field.pk),
                    ),
                )
            except fieldtypes.FieldProblem as problem:
                errors.append(error(name, problem.code, problem.message))
    touched_sections = {f.section_id for f, _ in cleaned.values()}
    for field in all_fields:
        if not field.required or not rights.may_edit(field):
            continue
        in_scope = field.on_onboarding if onboarding else field.section_id in touched_sections
        if not in_scope:
            continue
        final = cleaned[field.key][1] if field.key in cleaned else existing.get(field.pk)
        if fieldtypes.is_empty(final) and not any(
            e["field"] == f"values.{field.key}" for e in errors
        ):
            errors.append(error(f"values.{field.key}", "REQUIRED", "This field is required."))
    return cleaned, errors


def validate_values(values: Mapping[str, Any], *, rights: Rights, user: Any = None) -> None:
    """Dry run for the add-employee flow: checks the values an employee would be given at
    onboarding (required onboarding fields included) and saves nothing. A file value must be an
    upload of ``user`` that is not attached yet."""
    ensure_enabled(MODULE, PROFILES)
    cleaned, errors = _prepare(values, employee=None, rights=rights, onboarding=True)
    for key, (field, value) in cleaned.items():
        if (
            field.field_type == "file"
            and value is not None
            and not (
                user is not None and is_attachable(value, user=user, purpose=FIELD_FILE_PURPOSE)
            )
        ):
            errors.append(error(f"values.{key}", "NOT_FOUND", "The file was not found."))
    if errors:
        raise ValidationFailed(details=errors)


@requires_module(MODULE, PROFILES)
@transaction.atomic
def set_values(
    employee_id: Any,
    values: Mapping[str, Any],
    *,
    rights: Rights,
    user: Any = None,
    onboarding: bool = False,
    actor: Actor = SYSTEM_ACTOR,
) -> int:
    """Save a batch of values (``None`` or an empty value clears a field). Returns how many values
    changed. All or nothing: one invalid value rejects the whole batch."""
    try:
        employee = Employee.objects.select_for_update().get(pk=employee_id)
    except (Employee.DoesNotExist, ValueError, TypeError):
        raise NotFound("Employee not found.") from None
    if employee.status != Employee.Status.ACTIVE:
        raise StateInvalid("Inactive employees cannot be changed; reactivate the employee first.")
    cleaned, errors = _prepare(values, employee=employee, rights=rights, onboarding=onboarding)
    if errors:
        raise ValidationFailed(details=errors)
    stored = {
        row.field_id: row
        for row in HrFieldValue.objects.select_for_update().filter(
            employee=employee, field_id__in=[f.pk for f, _ in cleaned.values()]
        )
    }
    before: dict[str, Any] = {}
    after: dict[str, Any] = {}
    for key, (field, value) in cleaned.items():
        row = stored.get(field.pk)
        old = row.value if row else None
        if old == value:
            continue
        if row is None:
            row = HrFieldValue(employee=employee, field=field)
        row.value = value
        row.updated_by = user if getattr(user, "pk", None) else None
        row.save()
        if field.field_type == "file" and value is not None:
            if user is None:
                raise ValidationFailed(
                    details=[error(f"values.{key}", "INVALID", "Files need a signed-in user.")]
                )
            link_file(
                value,
                user=user,
                owner_module=MODULE,
                owner_type=FIELD_VALUE_OWNER,
                owner_id=row.pk,
                purpose=FIELD_FILE_PURPOSE,
            )
        if field.field_type == "file" and old and old != value:
            retire_file(old, owner_type=FIELD_VALUE_OWNER, owner_id=row.pk, actor=actor)
        before[key], after[key] = old, value
    if after:
        record(
            module=MODULE,
            action="hr_profile.update",
            entity_type="hr.employee_profile",
            entity_id=employee.pk,
            actor=actor,
            before=before,
            after=after,
            # Every value is masked, whatever the field: HR values are personal data and the
            # audit log (which the Administrator can read) records which fields changed only.
            sensitive_fields=list(after),
        )
        profile_requests.after_change(employee.pk, actor=actor)
    return len(after)
