"""File access for HR files: a file follows the rules of the record it belongs to (BR-91).

* ``hr.document``: the employee reads their own documents (private types included, it is their
  own data); others need ``hr.document.view`` for the employee and, for a private document type,
  ``hr.document_private.view``.
* ``hr.field_file``: the value of a file field; the employee reads their own; others need
  ``hr.profile.view`` (and ``hr.private.view`` when the field is private).
"""

from typing import Any

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.hr import documents, onboarding, profile_requests
from orgflow.modules.hr.models import HrFieldValue, OnboardingTask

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


def can_attach_requested_document(user: Any, owner_type: str, owner_id: str) -> bool:
    """The employee attaching the file of a document HR asked for (their own record only)."""
    document = _document(owner_type, owner_id)
    if document is None or not _own(user, document.employee_id):
        return False
    return document.document_type_id in profile_requests.requested_type_ids(document.employee_id)


def can_upload_requested(user: Any) -> bool:
    return profile_requests.has_open_document_request(user)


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


ONBOARDING_VIEW = "hr.onboarding.view"
ONBOARDING_MANAGE = "hr.onboarding.manage"


def _task(owner_type: str, owner_id: str) -> Any:
    if owner_type != onboarding.EVIDENCE_OWNER:
        return None
    try:
        return (
            OnboardingTask.objects.select_related("checklist__employee").filter(pk=owner_id).first()
        )
    except (ValueError, TypeError):
        return None


def can_read_evidence(user: Any, owner_type: str, owner_id: str) -> bool:
    """The evidence file of a manual onboarding task: the task's assignee and the people whose
    onboarding scope reaches the employee."""
    task = _task(owner_type, owner_id)
    if task is None:
        return False
    if task.assignee_user_id == user.pk:
        return True
    employee = task.checklist.employee
    return resolve(user, ONBOARDING_VIEW).contains_employee(employee) or resolve(
        user, ONBOARDING_MANAGE
    ).contains_employee(employee)


def can_attach_evidence(user: Any, owner_type: str, owner_id: str) -> bool:
    task = _task(owner_type, owner_id)
    if task is None or task.kind != "manual" or task.checklist.status != "in_progress":
        return False
    manages = resolve(user, ONBOARDING_MANAGE).contains_employee(task.checklist.employee)
    return onboarding.may_act_on(task, user, manages=manages)


def can_upload_evidence(user: Any) -> bool:
    """Anyone who has onboarding tasks to do, or manages onboarding for somebody."""
    return not resolve(user, ONBOARDING_MANAGE).empty or bool(onboarding.my_tasks(user))
