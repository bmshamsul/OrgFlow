"""Employee documents (HR-03). A document is a typed record with one file (files purpose
``hr.document``). Documents of a private type (contracts, ID copies) need
``hr.document_private.view`` and their files follow the same rule (BR-91, policies.py).
"""

import datetime as dt
import uuid
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import QuerySet

from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.hr import profile_requests
from orgflow.modules.hr.config import DOCUMENTS, MODULE, error
from orgflow.modules.hr.models import EmployeeDocument, HrDocumentType
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.people.interface import Employee

PURPOSE = "hr.document"
# Files the employee uploads for a document HR asked for: same record and same read rules, but
# the employee needs no HR permission to upload (policies.can_upload_requested).
REQUEST_PURPOSE = "hr.request_document"
OWNER_TYPE = "hr.document"
WRITE_FIELDS = ("document_type_id", "title", "file_id", "issued_on", "expires_on")
UPDATE_FIELDS = ("title", "issued_on", "expires_on")


def snapshot(d: EmployeeDocument) -> dict[str, Any]:
    return {
        "document_type": d.document_type.name,
        "title": d.title,
        "issued_on": d.issued_on,
        "expires_on": d.expires_on,
        "is_active": d.is_active,
    }


def documents_of(employee_id: Any) -> QuerySet[EmployeeDocument]:
    return EmployeeDocument.objects.filter(employee_id=employee_id, is_active=True).select_related(
        "document_type"
    )


def get_document(document_id: Any, *, lock: bool = False) -> EmployeeDocument | None:
    queryset = EmployeeDocument.objects.select_related("document_type", "employee")
    try:
        found = (queryset.select_for_update(of=("self",)) if lock else queryset).filter(
            pk=document_id
        )
        return found.first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _dates(
    data: Mapping[str, Any], doctype: HrDocumentType, current: EmployeeDocument | None
) -> dict[str, dt.date | None]:
    errors: list[dict[str, str]] = []
    found: dict[str, dt.date | None] = {}
    for name in ("issued_on", "expires_on"):
        if name not in data:
            continue
        raw = data[name]
        if raw in (None, ""):
            found[name] = None
            continue
        try:
            found[name] = dt.date.fromisoformat(str(raw))
        except ValueError:
            errors.append(error(name, "INVALID", "Use YYYY-MM-DD."))
    issued = found.get("issued_on", current.issued_on if current else None)
    expires = found.get("expires_on", current.expires_on if current else None)
    if not errors and issued and expires and expires < issued:
        errors.append(error("expires_on", "INVALID", "The expiry date is before the issue date."))
    if not errors and doctype.requires_expiry and expires is None:
        errors.append(error("expires_on", "REQUIRED", f"{doctype.name} needs an expiry date."))
    if errors:
        raise ValidationFailed(details=errors)
    return found


def _title(data: Mapping[str, Any], *, creating: bool) -> str | None:
    if "title" not in data and not creating:
        return None
    title = data.get("title")
    if not isinstance(title, str) or not title.strip() or len(title.strip()) > 150:
        raise ValidationFailed(
            details=[error("title", "INVALID", "Give the document a title (up to 150 characters).")]
        )
    return title.strip()


@requires_module(MODULE, DOCUMENTS)
@transaction.atomic
def add_document(
    employee_id: Any,
    data: Mapping[str, Any],
    *,
    user: Any,
    may_use_private: bool,
    actor: Actor = SYSTEM_ACTOR,
    purpose: str = PURPOSE,
    requested_only: bool = False,
) -> EmployeeDocument:
    """``requested_only``: the employee adding their own document; the type must be one HR asked
    for (an open request item) and the private type rule does not apply (it is their own data)."""
    unknown = sorted(set(data) - set(WRITE_FIELDS))
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    try:
        employee = Employee.objects.get(pk=employee_id, status=Employee.Status.ACTIVE)
    except (Employee.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Employee not found.") from None
    try:
        doctype = HrDocumentType.objects.get(pk=str(data.get("document_type_id")), is_active=True)
    except (HrDocumentType.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise ValidationFailed(
            details=[error("document_type_id", "INVALID", "Choose a document type.")]
        ) from None
    if requested_only and doctype.pk not in profile_requests.requested_type_ids(employee.pk):
        raise ValidationFailed(
            details=[
                error(
                    "document_type_id", "NOT_REQUESTED", "HR has not asked you for this document."
                )
            ]
        )
    if doctype.private and not may_use_private and not requested_only:
        raise ValidationFailed(
            details=[error("document_type_id", "FORBIDDEN", "You cannot use this document type.")]
        )
    if requested_only and not str(data.get("title") or "").strip():
        data = {**data, "title": doctype.name}
    title = _title(data, creating=True)
    dates = _dates(data, doctype, None)
    try:
        file_id = uuid.UUID(str(data.get("file_id")))
    except ValueError:
        raise ValidationFailed(
            details=[error("file_id", "REQUIRED", "Upload the document's file first.")]
        ) from None
    document = EmployeeDocument.objects.create(
        employee=employee,
        document_type=doctype,
        title=title or "",
        file_id=file_id,
        uploaded_by=user,
        **dates,
    )
    link_file(
        file_id,
        user=user,
        owner_module=MODULE,
        owner_type=OWNER_TYPE,
        owner_id=document.pk,
        purpose=purpose,
    )
    record(
        module=MODULE,
        action="hr_document.create",
        entity_type="hr.document",
        entity_id=document.pk,
        actor=actor,
        after={**snapshot(document), "employee": str(employee.pk)},
        context={"requested": True} if requested_only else None,
        sensitive_fields=("title",) if doctype.private else (),
    )
    profile_requests.after_change(employee.pk, actor=actor)
    return document


@requires_module(MODULE, DOCUMENTS)
@transaction.atomic
def update_document(
    document_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> EmployeeDocument:
    unknown = sorted(set(data) - set(UPDATE_FIELDS))
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    document = get_document(document_id, lock=True)
    if document is None or not document.is_active:
        raise NotFound("Document not found.")
    before = snapshot(document)
    title = _title(data, creating=False)
    dates = _dates(data, document.document_type, document)
    if title is not None:
        document.title = title
    for name, value in dates.items():
        setattr(document, name, value)
    document.save()
    record(
        module=MODULE,
        action="hr_document.update",
        entity_type="hr.document",
        entity_id=document.pk,
        actor=actor,
        before=before,
        after=snapshot(document),
        sensitive_fields=("title",) if document.document_type.private else (),
    )
    return document


@requires_module(MODULE, DOCUMENTS)
@transaction.atomic
def remove_document(document_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> None:
    """Remove a document from the employee's file. The record is kept (inactive) and its file is
    no longer offered for download."""
    document = get_document(document_id, lock=True)
    if document is None or not document.is_active:
        raise NotFound("Document not found.")
    before = snapshot(document)
    document.is_active = False
    document.save(update_fields=["is_active"])
    record(
        module=MODULE,
        action="hr_document.delete",
        entity_type="hr.document",
        entity_id=document.pk,
        actor=actor,
        before=before,
        after=snapshot(document),
        sensitive_fields=("title",) if document.document_type.private else (),
    )
    profile_requests.after_change(document.employee_id, actor=actor)
