"""Employment history (HR-04): a timeline built from what happened to the employee.

Events are written by a subscriber of ``people.employee_changed`` (published after the change
commits) and by HR notes. The timeline is separate from the audit log: it records effective dates
that HR can read, while audit records who changed which data. A failed handler loses a history
entry, never the change itself (the event runs after commit and its failure is logged).
"""

import datetime as dt
import uuid
from collections.abc import Mapping
from typing import Any
from zoneinfo import ZoneInfo

from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr.config import MODULE, error
from orgflow.modules.hr.models import EmploymentEvent
from orgflow.modules.modules.interface import current, requires_module
from orgflow.modules.organization.interface import Branch, Department, get_organization
from orgflow.modules.people.interface import Employee

HISTORY = "hr.history"
MANUAL_KINDS = (EmploymentEvent.Kind.NOTE, EmploymentEvent.Kind.CONFIRMATION)
MAX_NOTE = 1000


def today() -> dt.date:
    try:
        tz = ZoneInfo(get_organization().timezone)
    except Exception:  # unknown zone or no organization yet
        tz = ZoneInfo("UTC")
    return clock.now().astimezone(tz).date()


def _date(value: Any, default: dt.date) -> dt.date:
    if not value:
        return default
    try:
        return dt.date.fromisoformat(str(value))
    except ValueError:
        return default


def _names(model: Any, ids: set[str | None]) -> dict[str, str]:
    wanted = [i for i in ids if i]
    if not wanted:
        return {}
    if model is Employee:
        rows = Employee.objects.filter(pk__in=wanted)
        return {str(e.pk): e.full_name for e in rows}
    return {str(o.pk): o.name for o in model.objects.filter(pk__in=wanted)}


def events_for(payload: Mapping[str, Any]) -> list[dict[str, Any]]:
    """The history entries (kind, effective date, details) one ``people.employee_changed`` event
    stands for. Pure apart from name lookups; see :func:`on_employee_changed`."""
    change = payload["change"]
    before = payload.get("before") or {}
    after = payload["after"]
    default = today()
    found: list[dict[str, Any]] = []
    departments = _names(Department, {before.get("department_id"), after.get("department_id")})
    branches = _names(Branch, {before.get("branch_id"), after.get("branch_id")})
    people = _names(Employee, {before.get("manager_id"), after.get("manager_id")})

    def named(names: Mapping[str, str], key: str | None) -> str:
        return names.get(key, "") if key else ""

    if change == "created":
        found.append(
            {
                "kind": "joined",
                "effective_date": _date(after.get("joined_on"), default),
                "details": {
                    "job_title": after.get("job_title") or "",
                    "department": named(departments, after.get("department_id")),
                    "branch": named(branches, after.get("branch_id")),
                    "manager": named(people, after.get("manager_id")),
                },
            }
        )
        return found
    if change in ("deactivated", "reactivated"):
        found.append(
            {
                "kind": "status_change",
                "effective_date": (
                    _date(after.get("left_on"), default) if change == "deactivated" else default
                ),
                "details": {"from": before.get("status"), "to": after.get("status")},
            }
        )
        return found
    if before.get("department_id") != after.get("department_id") or before.get(
        "branch_id"
    ) != after.get("branch_id"):
        found.append(
            {
                "kind": "transfer",
                "effective_date": default,
                "details": {
                    "from_department": named(departments, before.get("department_id")),
                    "to_department": named(departments, after.get("department_id")),
                    "from_branch": named(branches, before.get("branch_id")),
                    "to_branch": named(branches, after.get("branch_id")),
                },
            }
        )
    if before.get("manager_id") != after.get("manager_id"):
        found.append(
            {
                "kind": "manager_change",
                "effective_date": default,
                "details": {
                    "from": named(people, before.get("manager_id")),
                    "to": named(people, after.get("manager_id")),
                    "reason": payload.get("reason") or "",
                },
            }
        )
    if (before.get("job_title") or "") != (after.get("job_title") or ""):
        found.append(
            {
                "kind": "job_title_change",
                "effective_date": default,
                "details": {
                    "from": before.get("job_title") or "",
                    "to": after.get("job_title") or "",
                },
            }
        )
    return found


def on_employee_changed(payload: Mapping[str, Any]) -> None:
    """Subscriber for ``people.employee_changed``. Does nothing while the history feature is off."""
    if not current().state.is_feature_enabled(HISTORY):
        return
    actor_id = payload.get("actor_id")
    with transaction.atomic():
        for entry in events_for(payload):
            EmploymentEvent.objects.create(
                employee_id=payload["employee_id"],
                kind=entry["kind"],
                effective_date=entry["effective_date"],
                details=entry["details"],
                created_by_id=actor_id,
            )


@requires_module(MODULE, HISTORY)
@transaction.atomic
def add_entry(
    employee_id: Any,
    data: Mapping[str, Any],
    *,
    user: Any = None,
    actor: Actor = SYSTEM_ACTOR,
) -> EmploymentEvent:
    """A manual note or confirmation (``kind``: note or confirmation) with an effective date."""
    unknown = sorted(set(data) - {"kind", "effective_date", "text"})
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    errors: list[dict[str, str]] = []
    kind = data.get("kind", "note")
    if kind not in MANUAL_KINDS:
        errors.append(error("kind", "INVALID", "Use note or confirmation."))
    text = data.get("text", "")
    if (
        not isinstance(text, str)
        or len(text.strip()) > MAX_NOTE
        or (kind == "note" and not str(text).strip())
    ):
        errors.append(error("text", "INVALID", f"Write a note of up to {MAX_NOTE} characters."))
    effective = today()
    if data.get("effective_date"):
        try:
            effective = dt.date.fromisoformat(str(data["effective_date"]))
        except ValueError:
            errors.append(error("effective_date", "INVALID", "Use YYYY-MM-DD."))
    if errors:
        raise ValidationFailed(details=errors)
    try:
        employee = Employee.objects.get(pk=employee_id)
    except (Employee.DoesNotExist, ValueError, TypeError):
        raise NotFound("Employee not found.") from None
    event = EmploymentEvent.objects.create(
        employee=employee,
        kind=kind,
        effective_date=effective,
        details={"text": str(text).strip()},
        created_by=user if getattr(user, "pk", None) else None,
    )
    record(
        module=MODULE,
        action="employment_event.create",
        entity_type="hr.employment_event",
        entity_id=event.pk,
        actor=actor,
        after={"employee": str(employee.pk), "kind": kind, "effective_date": effective},
        context={"text_length": len(str(text).strip())},
    )
    return event


def backfill_joined(*, employee_ids: list[uuid.UUID] | None = None) -> int:
    """Give every employee without one a ``joined`` entry (used by the migration and after the
    module is first enabled). Returns the number created."""
    queryset = Employee.objects.exclude(employment_events__kind="joined")
    if employee_ids is not None:
        queryset = queryset.filter(pk__in=employee_ids)
    created = 0
    for e in queryset.select_related("department", "branch", "manager"):
        EmploymentEvent.objects.create(
            employee=e,
            kind="joined",
            effective_date=e.joined_on or e.created_at.date(),
            details={
                "job_title": e.job_title,
                "department": e.department.name if e.department else "",
                "branch": e.branch.name if e.branch else "",
                "manager": e.manager.full_name if e.manager else "",
            },
        )
        created += 1
    return created
