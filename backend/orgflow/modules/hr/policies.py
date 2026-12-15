"""File access for HR files: a file follows the rules of the record it belongs to (BR-91).

* ``hr.document``: the employee reads their own documents (private types included, it is their
  own data); others need ``hr.document.view`` for the employee and, for a private document type,
  ``hr.document_private.view``.
* ``hr.field_file``: the value of a file field; the employee reads their own; others need
  ``hr.profile.view`` (and ``hr.private.view`` when the field is private).
"""

from typing import Any

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.hr import documents
from orgflow.modules.hr.models import HrFieldValue

DOCUMENT_VIEW = "hr.document.view"
DOCUMENT_MANAGE = "hr.document.manage"
DOCUMENT_PRIVATE = "hr.document_private.view"
PROFILE_VIEW = "hr.profile.view"
PROFILE_UPDATE = "hr.profile.update"
PRIVATE_VIEW = "hr.private.view"
PRIVATE_UPDATE = "hr.private.update"


def _own(user: Any, employee_id: Any) -> bool:
    return bool(getattr(user, "employee_id", None) == employee_id)


def _document(owner_type: str, owner_id: str) -> Any:
    if owner_type != documents.OWNER_TYPE:
        return None
    document = documents.get_document(owner_id)
    return document if document is not None and document.is_active else None


def can_read_document(user: Any, owner_type: str, owner_id: str) -> bool:
    document = _document(owner_type, owner_id)
    if document is None:
        return False
    employee = document.employee
    if _own(user, employee.pk):
        return True
    if not resolve(user, DOCUMENT_VIEW).contains_employee(employee):
        return False
    return not document.document_type.private or resolve(user, DOCUMENT_PRIVATE).contains_employee(
        employee
    )


def can_attach_document(user: Any, owner_type: str, owner_id: str) -> bool:
    document = _document(owner_type, owner_id)
    if document is None:
        return False
    employee = document.employee
    if not resolve(user, DOCUMENT_MANAGE).contains_employee(employee):
        return False
    return not document.document_type.private or resolve(user, DOCUMENT_PRIVATE).contains_employee(
        employee
    )


def _value(owner_type: str, owner_id: str) -> HrFieldValue | None:
    if owner_type != "hr.field_value":
        return None
    try:
        return HrFieldValue.objects.select_related("employee", "field").filter(pk=owner_id).first()
    except (ValueError, TypeError):
        return None


def can_read_field_file(user: Any, owner_type: str, owner_id: str) -> bool:
    value = _value(owner_type, owner_id)
    if value is None:
        return False
    if _own(user, value.employee_id):
        return True
    if not resolve(user, PROFILE_VIEW).contains_employee(value.employee):
        return False
    return not value.field.private or resolve(user, PRIVATE_VIEW).contains_employee(value.employee)


def can_attach_field_file(user: Any, owner_type: str, owner_id: str) -> bool:
    value = _value(owner_type, owner_id)
    if value is None or not value.field.is_active:
        return False
    employee = value.employee
    if not resolve(user, PROFILE_UPDATE).contains_employee(employee):
        return False
    return not value.field.private or (
        resolve(user, PRIVATE_UPDATE).contains_employee(employee)
        and resolve(user, PRIVATE_VIEW).contains_employee(employee)
    )
