"""Employee notes (PO decision 2026-12-21 08:52, item 3).

Who may read and add: people whose ``hr.note.manage`` scope reaches the employee (HR; the Owner
holds every permission) and anyone above the employee in the reporting line. The employee never
sees notes about themselves, and nobody reads or writes notes about their own record. A note is
shared (default) or private (only its author reads it). A note is never edited or deleted. The
table is append-only for the runtime role, so it is never locked with ``select_for_update``.
"""

from collections.abc import Mapping
from typing import Any

from django.db import transaction
from django.db.models import Q

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr.config import MODULE, error
from orgflow.modules.hr.models import EmployeeNote
from orgflow.modules.people.interface import Employee, manager_chain

NOTE_MANAGE = "hr.note.manage"
MAX_NOTE = 2000


def is_above(user: Any, employee_id: Any) -> bool:
    """Whether ``user`` is an active person above the employee in the reporting line."""
    mine = getattr(user, "employee", None)
    if mine is None or mine.status != Employee.Status.ACTIVE or mine.pk == employee_id:
        return False
    return mine.pk in manager_chain(employee_id)


def may_use(user: Any, employee: Employee, *, hr_reaches: bool) -> bool:
    """Read and add are one right. Never for your own record."""
    if getattr(user, "employee_id", None) == employee.pk:
        return False
    return hr_reaches or is_above(user, employee.pk)


def visible_notes(employee_id: Any, user: Any) -> Any:
    """Shared notes, plus the caller's own private ones. A private note is never returned to
    anyone else (HR, superiors and the Owner included)."""
    return EmployeeNote.objects.filter(employee_id=employee_id).filter(
        Q(visibility=EmployeeNote.Visibility.SHARED) | Q(author_id=user.pk)
    )


@transaction.atomic
def add_note(
    employee: Employee, data: Mapping[str, Any], *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> EmployeeNote:
    unknown = sorted(set(data) - {"body", "visibility"})
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    text = data.get("body")
    if not isinstance(text, str) or not text.strip() or len(text.strip()) > MAX_NOTE:
        raise ValidationFailed(
            details=[error("body", "INVALID", f"Write a note of 1 to {MAX_NOTE} characters.")]
        )
    visibility = data.get("visibility", EmployeeNote.Visibility.SHARED)
    if visibility not in EmployeeNote.Visibility.values:
        raise ValidationFailed(
            details=[error("visibility", "INVALID", "Choose shared or only me.")]
        )
    mine = getattr(user, "employee", None)
    name = (
        (mine.full_name if mine is not None else "")
        or getattr(user, "display_name", "")
        or (getattr(user, "email", ""))
    )
    note = EmployeeNote.objects.create(
        employee=employee,
        author=user,
        author_name=name[:200],
        author_job_title=(mine.job_title if mine is not None else "")[:200],
        body=text.strip(),
        visibility=visibility,
    )
    record(
        module=MODULE,
        action="employee_note.create",
        entity_type="hr.employee_note",
        entity_id=note.pk,
        actor=actor,
        after={"employee": str(employee.pk), "visibility": visibility},
        context={"body_length": len(note.body)},
    )
    return note
