"""Requests for profile fields and documents (PO decision 2026-12-20, item 4).

HR (``hr.profile.update`` for the employee) asks the employee to fill chosen fields and upload
documents of chosen types. While an item is open the employee may fill that field even when it is
not marked ``employee_can_edit``, and may upload a document of that type. A request closes by
itself when every item is satisfied (a value exists, a document of the type exists); there is no
button for that. ``after_change`` is called after every value save and document change, and the
reads call ``sync`` too, so the state is right even when something changed outside HR (for
example a field deactivated).
"""

from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import QuerySet

from orgflow.common import clock
from orgflow.common.errors import (
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.interface import active_user_for_employee, resolve
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr import fieldtypes
from orgflow.modules.hr.config import DOCUMENTS, MODULE, PROFILES, error
from orgflow.modules.hr.models import (
    EmployeeDocument,
    HrDocumentType,
    HrField,
    HrFieldValue,
    ProfileRequest,
    ProfileRequestItem,
)
from orgflow.modules.modules.interface import current, ensure_enabled, requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.people.interface import Employee

MAX_ITEMS = 50
SUBJECT = "hr.profile_request"
PROFILE_VIEW = "hr.profile.view"


def _employee_or_404(employee_id: Any) -> Employee:
    try:
        return Employee.objects.get(pk=employee_id)
    except (Employee.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Employee not found.") from None


def _items(requests: QuerySet[ProfileRequest]) -> QuerySet[ProfileRequest]:
    return requests.select_related("requested_by").prefetch_related(
        "items", "items__field", "items__document_type"
    )


def requests_of(employee_id: Any, *, open_only: bool = False) -> list[ProfileRequest]:
    queryset = ProfileRequest.objects.filter(employee_id=employee_id)
    if open_only:
        queryset = queryset.filter(closed_at__isnull=True)
    return list(_items(queryset)[:50])


def open_item_targets(employee_id: Any) -> tuple[frozenset[Any], frozenset[Any]]:
    """The field ids and document type ids the employee has been asked for (open items)."""
    rows = ProfileRequestItem.objects.filter(
        request__employee_id=employee_id, request__closed_at__isnull=True
    ).values_list("kind", "field_id", "document_type_id")
    return (
        frozenset(f for kind, f, _ in rows if kind == "field"),
        frozenset(t for kind, _, t in rows if kind == "document"),
    )


def requested_field_ids(employee_id: Any) -> frozenset[Any]:
    return open_item_targets(employee_id)[0]


def requested_type_ids(employee_id: Any) -> frozenset[Any]:
    return open_item_targets(employee_id)[1]


def has_open_document_request(user: Any) -> bool:
    employee_id = getattr(user, "employee_id", None)
    return bool(employee_id) and bool(requested_type_ids(employee_id))


# --- creating and cancelling --------------------------------------------------------------------


def _list_of(data: Mapping[str, Any], name: str) -> list[str]:
    raw = data.get(name, [])
    if not isinstance(raw, list) or not all(isinstance(v, str) and v for v in raw):
        raise ValidationFailed(details=[error(name, "INVALID", "Send a list.")])
    return list(dict.fromkeys(raw))


def _notify(
    recipients: list[Any], *, title: str, body: str, link: str, kind: str, subject_id: Any
) -> None:
    """Notifications are a courtesy: when in-app notifications are off nothing is sent."""
    try:
        notify(
            recipients,
            source_module=MODULE,
            kind=kind,
            title=title,
            body=body,
            link=link,
            subject_type=SUBJECT,
            subject_id=subject_id,
        )
    except (FeatureDisabled, ModuleDisabled):
        return


@requires_module(MODULE, PROFILES)
@transaction.atomic
def create_request(
    employee_id: Any,
    data: Mapping[str, Any],
    *,
    user: Any,
    may_edit_field: Any,
    may_use_private_documents: bool,
    actor: Actor = SYSTEM_ACTOR,
) -> ProfileRequest:
    """``may_edit_field(field)``: whether the caller may fill that field for the employee (HR
    cannot ask for what it could not fill itself, so private fields stay out of reach of a caller
    without private rights)."""
    unknown = sorted(set(data) - {"fields", "document_types", "note"})
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    keys = _list_of(data, "fields")
    type_ids = _list_of(data, "document_types")
    note = data.get("note", "")
    if not isinstance(note, str) or len(note.strip()) > 500:
        raise ValidationFailed(details=[error("note", "INVALID", "Use at most 500 characters.")])
    if not keys and not type_ids:
        raise ValidationFailed(
            details=[error("fields", "REQUIRED", "Choose at least one field or document.")]
        )
    if len(keys) + len(type_ids) > MAX_ITEMS:
        raise ValidationFailed(
            details=[error("fields", "INVALID", f"Ask for at most {MAX_ITEMS} items at once.")]
        )
    try:
        employee = Employee.objects.select_for_update().get(pk=employee_id)
    except (Employee.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Employee not found.") from None
    if employee.status != Employee.Status.ACTIVE:
        raise StateInvalid("Inactive employees cannot be asked for anything.")
    if active_user_for_employee(employee.pk) is None:
        raise ValidationFailed(
            details=[
                error(
                    "",
                    "NO_ACCOUNT",
                    "This person cannot sign in. Fill in or upload the items yourself.",
                )
            ]
        )

    errors: list[dict[str, str]] = []
    found_fields = {
        f.key: f
        for f in HrField.objects.filter(key__in=keys, is_active=True, section__is_active=True)
    }
    stored = {
        row.field_id: row.value for row in HrFieldValue.objects.filter(employee_id=employee.pk)
    }
    open_fields, open_types = open_item_targets(employee.pk)
    chosen_fields: list[HrField] = []
    for key in keys:
        field = found_fields.get(key)
        name = "fields"
        if field is None or field.field_type == "file" or not may_edit_field(field):
            errors.append(error(name, "INVALID", f"{key}: this field cannot be requested."))
        elif field.pk in open_fields:
            errors.append(error(name, "ALREADY_REQUESTED", f"{field.label} is already requested."))
        elif not fieldtypes.is_empty(stored.get(field.pk)):
            errors.append(error(name, "ALREADY_DONE", f"{field.label} is already filled in."))
        else:
            chosen_fields.append(field)
    chosen_types: list[HrDocumentType] = []
    if type_ids:
        ensure_enabled(MODULE, DOCUMENTS)
        types = {}
        try:
            types = {
                str(t.pk): t for t in HrDocumentType.objects.filter(pk__in=type_ids, is_active=True)
            }
        except (ValueError, TypeError, DjangoValidationError):
            errors.append(
                error("document_types", "INVALID", "Choose document types from the list.")
            )
        held = set(
            EmployeeDocument.objects.filter(employee_id=employee.pk, is_active=True).values_list(
                "document_type_id", flat=True
            )
        )
        for type_id in type_ids:
            doctype = types.get(type_id.lower())
            if doctype is None or (doctype.private and not may_use_private_documents):
                errors.append(error("document_types", "INVALID", "Choose a document type."))
            elif doctype.pk in open_types:
                errors.append(
                    error(
                        "document_types",
                        "ALREADY_REQUESTED",
                        f"{doctype.name} is already requested.",
                    )
                )
            elif doctype.pk in held:
                errors.append(
                    error("document_types", "ALREADY_DONE", f"{doctype.name} is already on file.")
                )
            else:
                chosen_types.append(doctype)
    if errors:
        raise ValidationFailed(details=errors)

    request = ProfileRequest.objects.create(
        employee=employee,
        requested_by=user if getattr(user, "pk", None) else None,
        note=note.strip(),
    )
    ProfileRequestItem.objects.bulk_create(
        [ProfileRequestItem(request=request, kind="field", field=f) for f in chosen_fields]
        + [
            ProfileRequestItem(request=request, kind="document", document_type=t)
            for t in chosen_types
        ]
    )
    record(
        module=MODULE,
        action="profile_request.create",
        entity_type="hr.profile_request",
        entity_id=request.pk,
        actor=actor,
        after={
            "employee": str(employee.pk),
            "fields": [f.key for f in chosen_fields],
            "document_types": [t.name for t in chosen_types],
            "note": request.note,
        },
        sensitive_fields=("note",),
    )
    recipient = active_user_for_employee(employee.pk)
    if recipient is not None:
        count = len(chosen_fields) + len(chosen_types)
        _notify(
            [recipient],
            title="HR asked you to complete your profile",
            body=f"{count} item{'s' if count != 1 else ''} to fill or upload.",
            link="/my-hr?tab=requests",
            kind="hr.profile_request",
            subject_id=request.pk,
        )
    return request


@requires_module(MODULE, PROFILES)
@transaction.atomic
def cancel_request(
    employee_id: Any, request_id: Any, *, actor: Actor = SYSTEM_ACTOR
) -> ProfileRequest:
    try:
        request = ProfileRequest.objects.select_for_update().get(
            pk=request_id, employee_id=employee_id
        )
    except (ProfileRequest.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Request not found.") from None
    if request.closed_at is not None:
        raise StateInvalid("This request is already closed.")
    request.closed_at = clock.now()
    request.closed_reason = "cancelled"
    request.save(update_fields=["closed_at", "closed_reason", "updated_at"])
    record(
        module=MODULE,
        action="profile_request.cancel",
        entity_type="hr.profile_request",
        entity_id=request.pk,
        actor=actor,
        before={"status": "open"},
        after={"status": "cancelled"},
        context={"employee": str(employee_id)},
    )
    return request


# --- keeping requests in step with the data -----------------------------------------------------


def _requester_can_see(request: ProfileRequest, employee: Employee) -> Any:
    user = request.requested_by
    if user is None or not user.is_active:
        return None
    return user if resolve(user, PROFILE_VIEW).contains_employee(employee) else None


@transaction.atomic
def sync(employee_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> list[ProfileRequest]:
    """Recompute which items of the employee's open requests are satisfied and close the requests
    that are fully satisfied. Returns the requests closed now. Cheap when nothing is open."""
    open_requests = list(
        ProfileRequest.objects.select_for_update(of=("self",))
        .filter(employee_id=employee_id, closed_at__isnull=True)
        .select_related("requested_by")
        .prefetch_related("items", "items__field", "items__document_type")
    )
    if not open_requests:
        return []
    values = {
        row.field_id: row.value for row in HrFieldValue.objects.filter(employee_id=employee_id)
    }
    held = set(
        EmployeeDocument.objects.filter(employee_id=employee_id, is_active=True).values_list(
            "document_type_id", flat=True
        )
    )
    now = clock.now()
    closed: list[ProfileRequest] = []
    for request in open_requests:
        everything = True
        for item in request.items.all():
            if item.kind == "field":
                field = item.field
                satisfied = (
                    field is None
                    or not field.is_active
                    or not fieldtypes.is_empty(values.get(field.pk))
                )
            else:
                doctype = item.document_type
                satisfied = doctype is None or not doctype.is_active or doctype.pk in held
            if satisfied and item.satisfied_at is None:
                item.satisfied_at = now
                item.save(update_fields=["satisfied_at", "updated_at"])
            elif not satisfied and item.satisfied_at is not None:
                item.satisfied_at = None
                item.save(update_fields=["satisfied_at", "updated_at"])
            everything = everything and satisfied
        if not everything:
            continue
        request.closed_at = now
        request.closed_reason = "completed"
        request.save(update_fields=["closed_at", "closed_reason", "updated_at"])
        record(
            module=MODULE,
            action="profile_request.close",
            entity_type="hr.profile_request",
            entity_id=request.pk,
            actor=actor,
            before={"status": "open"},
            after={"status": "completed"},
            context={"employee": str(employee_id)},
        )
        closed.append(request)
    if closed:
        employee = _employee_or_404(employee_id)
        for request in closed:
            recipient = _requester_can_see(request, employee)
            if recipient is not None:
                _notify(
                    [recipient],
                    title="Profile request completed",
                    body=f"{employee.full_name} has provided what you asked for.",
                    link=f"/employees/{employee.pk}",
                    kind="hr.profile_request_done",
                    subject_id=request.pk,
                )
    return closed


def after_change(employee_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    """Called after a value is saved or a document is added or removed: close the requests that
    are now satisfied and update the profile task of onboarding."""
    from orgflow.modules.hr import onboarding

    state = current().state
    if not state.is_feature_enabled(PROFILES):
        return
    sync(employee_id, actor=actor)
    onboarding.sync_automatic_tasks(employee_id, actor=actor)


# --- API shape ----------------------------------------------------------------------------------


def request_body(
    request: ProfileRequest,
    *,
    hide_private_fields: bool = False,
    hide_private_documents: bool = False,
    with_definitions: bool = False,
) -> dict[str, Any]:
    from orgflow.modules.hr.values import field_body

    items = []
    for item in request.items.all():
        if item.kind == "field" and item.field is not None:
            if item.field.private and hide_private_fields:
                continue
            entry: dict[str, Any] = {
                "id": item.pk,
                "kind": "field",
                "key": item.field.key,
                "label": item.field.label,
                "satisfied": item.satisfied_at is not None,
                "satisfied_at": item.satisfied_at,
            }
            if with_definitions:
                entry["field"] = field_body(item.field)
        elif item.document_type is not None:
            if item.document_type.private and hide_private_documents:
                continue
            entry = {
                "id": item.pk,
                "kind": "document",
                "key": str(item.document_type_id),
                "label": item.document_type.name,
                "satisfied": item.satisfied_at is not None,
                "satisfied_at": item.satisfied_at,
            }
            if with_definitions:
                entry["document_type"] = {
                    "id": item.document_type_id,
                    "name": item.document_type.name,
                    "private": item.document_type.private,
                    "requires_expiry": item.document_type.requires_expiry,
                }
        else:
            continue
        items.append(entry)
    requester = request.requested_by
    return {
        "id": request.pk,
        "employee_id": request.employee_id,
        "status": "open" if request.closed_at is None else request.closed_reason,
        "note": request.note,
        "requested_by": (
            {"id": requester.pk, "display_name": requester.display_name} if requester else None
        ),
        "created_at": request.created_at,
        "closed_at": request.closed_at,
        "items": items,
    }
