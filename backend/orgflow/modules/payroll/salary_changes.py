"""Salary changes with a second person's approval (maker-checker; access step 1, 2026-12-22).

Nobody writes a salary directly. A change is saved as a pending ``SalaryChange``; no payroll run
reads it. A different person who holds ``payroll.salary.approve`` for the employee approves it
and the change is applied through ``config.assign_salary`` in the same transaction, or rejects it
and the salary stays as it was. Nobody asks for or approves a change to their own salary. Salary
amounts are sensitive (BR-56): the audit entries say that a change happened, never the numbers.
"""

from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    StateInvalid,
)
from orgflow.modules.accounts.interface import resolve, responsible_holders
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.payroll import config
from orgflow.modules.payroll.errors import OwnSalary, SamePerson
from orgflow.modules.payroll.models import EmployeeSalary, SalaryChange
from orgflow.modules.people.interface import employee as find_employee

MODULE = "payroll"
STRUCTURES = "payroll.structures"
SALARY_APPROVE = "payroll.salary.approve"
SALARY_VIEW = "payroll.salary.view"
LINK = "/payroll/salary-changes"
_SENSITIVE = ("basic", "overrides", "current_basic", "current_overrides")
_FIELDS = {"structure_id", "basic", "effective_from", "overrides", "reason"}


def _text(value: Decimal | None) -> str | None:
    return None if value is None else format(value, "f")


def _current_snapshot(employee_id: Any) -> dict[str, Any]:
    salary = (
        EmployeeSalary.objects.filter(employee_id=employee_id)
        .select_related("structure")
        .prefetch_related("overrides__component")
        .order_by("-effective_from")
        .first()
    )
    if salary is None:
        return {}
    return {
        "structure": {"id": str(salary.structure_id), "name": salary.structure.name},
        "basic": _text(salary.basic),
        "effective_from": salary.effective_from.isoformat(),
        "overrides": [
            {
                "component": {"id": str(o.component_id), "code": o.component.code},
                "amount": _text(o.amount),
                "percent": _text(o.percent),
            }
            for o in salary.overrides.all()
        ],
    }


def _notify(recipients: Any, change: SalaryChange, *, kind: str, title: str) -> None:
    """Best effort: the in-app switch may be off (BR-98); the change itself is what matters."""
    try:
        notify(
            recipients,
            source_module=MODULE,
            kind=kind,
            title=title,
            link=LINK,
            subject_type="payroll.salary_change",
            subject_id=change.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        pass


def may_see_salary(user: Any, employee: Any) -> bool:
    """Does ``user`` hold ``payroll.salary.view`` or ``approve`` over this person right now? The
    amounts of a salary change, and what the salary in force is, go only to those people (F2)."""
    if employee is None:
        return False
    return any(
        resolve(user, code).contains_employee(employee) for code in (SALARY_VIEW, SALARY_APPROVE)
    )


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def request_change(
    employee_id: Any, data: Mapping[str, Any], *, user: Any, actor: Actor = SYSTEM_ACTOR
) -> SalaryChange:
    """Save a proposed salary for approval. The same checks as the write itself run now, so a
    request that could never be applied is refused at once."""
    config.unknown_fields(data, _FIELDS)
    employee = find_employee(employee_id)
    if employee is None:
        raise NotFound("Employee not found.")
    if config.is_own(user, employee.pk):
        raise OwnSalary()
    reason = config.text(data.get("reason"), "reason", maximum=300)
    values = config.parse_salary(data)
    latest = (
        EmployeeSalary.objects.filter(employee_id=employee.pk).order_by("-effective_from").first()
    )
    if latest is not None and values["start"] <= latest.effective_from:
        # The date of the salary in force is pay data: only a person who may see it is told.
        after = (
            f"after {latest.effective_from.isoformat()}"
            if may_see_salary(user, employee)
            else "after the salary now in force"
        )
        raise config.bad("effective_from", "DATE_ORDER", f"The new salary must start {after}.")
    proposed = {
        "structure_id": str(values["structure"].pk),
        "basic": _text(values["basic"]),
        "effective_from": values["start"].isoformat(),
        "overrides": [
            {"component_id": str(c.pk), "amount": _text(a), "percent": _text(p)}
            for c, a, p in values["overrides"]
        ],
    }
    try:
        with transaction.atomic():
            change = SalaryChange.objects.create(
                employee=employee,
                proposed=proposed,
                current=_current_snapshot(employee.pk),
                effective_from=values["start"],
                reason=reason,
                requested_by=user,
            )
    except IntegrityError:
        raise Conflict("A salary change for this employee is already waiting.") from None
    record(
        module=MODULE,
        action="salary_change.request",
        entity_type="salary_change",
        entity_id=change.pk,
        actor=actor,
        after={
            "employee": str(employee.pk),
            "effective_from": proposed["effective_from"],
            "reason": reason,
            "basic": proposed["basic"],
            "overrides": proposed["overrides"],
            "current_basic": change.current.get("basic"),
            "current_overrides": change.current.get("overrides"),
        },
        sensitive_fields=_SENSITIVE,
        security=True,
    )
    approvers = responsible_holders(SALARY_APPROVE, employee, exclude=[user.pk])
    if approvers:
        _notify(
            approvers,
            change,
            kind="payroll.salary_change_waiting",
            title="Salary change waiting for approval",
        )
    return change


def _locked(change_id: Any) -> SalaryChange:
    try:
        found = (
            SalaryChange.objects.select_for_update(of=("self",))
            .select_related("employee", "requested_by")
            .filter(pk=change_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise NotFound("Salary change not found.")
    return found


def get_change(change_id: Any) -> SalaryChange | None:
    try:
        return (
            SalaryChange.objects.select_related("employee", "requested_by", "decided_by")
            .filter(pk=change_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _pending(change: SalaryChange) -> None:
    if change.status != SalaryChange.Status.PENDING:
        raise StateInvalid("This salary change is no longer waiting for a decision.")


def _override_rows(proposed: Mapping[str, Any]) -> list[dict[str, Any]]:
    rows = []
    for o in proposed.get("overrides", []):
        row: dict[str, Any] = {"component_id": o["component_id"]}
        if o.get("amount") is not None:
            row["amount"] = o["amount"]
        if o.get("percent") is not None:
            row["percent"] = o["percent"]
        rows.append(row)
    return rows


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def approve(
    change_id: Any, *, user: Any, note: str = "", actor: Actor = SYSTEM_ACTOR
) -> SalaryChange:
    change = _locked(change_id)
    _pending(change)
    if config.is_own(user, change.employee_id):
        raise OwnSalary()
    if change.requested_by_id == user.pk:
        raise SamePerson("You asked for this change; a second person must approve it.")
    if not change.requested_by.is_active:
        raise StateInvalid(
            "The person who asked for this change no longer has an active account. "
            "Reject it and ask again."
        )
    cleaned = config.text(note, "note", maximum=500, required=False)
    proposed = change.proposed
    salary = config.assign_salary(
        change.employee_id,
        {
            "structure_id": proposed["structure_id"],
            "basic": proposed["basic"],
            "effective_from": proposed["effective_from"],
            "overrides": _override_rows(proposed),
        },
        user=change.requested_by,
        actor=actor,
    )
    change.status = SalaryChange.Status.APPROVED
    change.decided_by = user
    change.decided_at = clock.now()
    change.decision_note = cleaned
    change.save()
    record(
        module=MODULE,
        action="salary_change.approve",
        entity_type="salary_change",
        entity_id=change.pk,
        actor=actor,
        after={
            "employee": str(change.employee_id),
            "effective_from": proposed["effective_from"],
            "salary": str(salary.pk),
            "basic": proposed["basic"],
        },
        sensitive_fields=_SENSITIVE,
        context={"requested_by": str(change.requested_by_id)},
        security=True,
    )
    _notify(
        [change.requested_by_id],
        change,
        kind="payroll.salary_change_decided",
        title="Salary change approved",
    )
    return change


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def reject(change_id: Any, *, user: Any, note: str, actor: Actor = SYSTEM_ACTOR) -> SalaryChange:
    change = _locked(change_id)
    _pending(change)
    if config.is_own(user, change.employee_id):
        raise OwnSalary()
    if change.requested_by_id == user.pk:
        raise SamePerson("You asked for this change; withdraw it instead.")
    cleaned = config.text(note, "note", maximum=500)
    change.status = SalaryChange.Status.REJECTED
    change.decided_by = user
    change.decided_at = clock.now()
    change.decision_note = cleaned
    change.save()
    record(
        module=MODULE,
        action="salary_change.reject",
        entity_type="salary_change",
        entity_id=change.pk,
        actor=actor,
        after={"employee": str(change.employee_id), "effective_from": str(change.effective_from)},
        context={"requested_by": str(change.requested_by_id)},
        security=True,
    )
    _notify(
        [change.requested_by_id],
        change,
        kind="payroll.salary_change_decided",
        title="Salary change rejected",
    )
    return change


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def cancel(change_id: Any, *, user: Any, actor: Actor = SYSTEM_ACTOR) -> SalaryChange:
    """The requester withdraws their own pending change."""
    change = _locked(change_id)
    if change.requested_by_id != user.pk:
        raise NotFound("Salary change not found.")
    _pending(change)
    change.status = SalaryChange.Status.CANCELLED
    change.decided_by = user
    change.decided_at = clock.now()
    change.save()
    record(
        module=MODULE,
        action="salary_change.cancel",
        entity_type="salary_change",
        entity_id=change.pk,
        actor=actor,
        after={"employee": str(change.employee_id)},
        security=True,
    )
    return change


def changes_queryset() -> Any:
    return SalaryChange.objects.select_related("employee", "requested_by", "decided_by")


# --- increment proposals from other modules (Performance) ---------------------------------------


def _money_text(raw: Any, name: str) -> Decimal:
    try:
        value = Decimal(str(raw))
    except Exception:
        raise config.bad(name, "INVALID", "Enter a number.") from None
    if not value.is_finite():
        raise config.bad(name, "INVALID", "Enter a number.")
    return value


@requires_module(MODULE, STRUCTURES)
@transaction.atomic
def propose_increment(
    employee_id: Any,
    *,
    percent: Any = None,
    new_basic: Any = None,
    effective_from: Any,
    reason: str,
    user: Any,
    actor: Actor = SYSTEM_ACTOR,
) -> SalaryChange:
    """Ask for a higher basic salary for one employee: by a percentage of the salary in force, or
    to an amount. The structure and the overrides stay as they are. This only saves a pending
    ``SalaryChange``; nothing changes until a second person with ``payroll.salary.approve``
    approves it. The caller (Performance) has already checked its own permission and scope."""
    if (percent in (None, "")) == (new_basic in (None, "")):
        raise config.bad("percent", "INVALID", "Give either a percentage or a new basic salary.")
    employee = find_employee(employee_id)
    if employee is None:
        raise NotFound("Employee not found.")
    latest = (
        EmployeeSalary.objects.filter(employee_id=employee.pk)
        .select_related("structure")
        .prefetch_related("overrides")
        .order_by("-effective_from")
        .first()
    )
    if latest is None:
        raise config.bad("employee_id", "NO_SALARY", "This person has no salary recorded yet.")
    if percent not in (None, ""):
        rate = _money_text(percent, "percent")
        if rate <= 0 or rate > 100:
            raise config.bad("percent", "INVALID", "Use a percentage above 0 and up to 100.")
        target = (latest.basic * (Decimal(1) + rate / Decimal(100))).quantize(
            Decimal("0.01"), rounding="ROUND_HALF_UP"
        )
    else:
        target = _money_text(new_basic, "new_basic").quantize(Decimal("0.01"))
    # Only a person who may see the salary is told that a figure is not above it. Anyone else
    # (a reviewer with the increment right but no payroll right) gets no answer about the
    # basic, so that repeated proposals cannot find it by bisection (F2): the approver, who sees
    # both figures, rejects a proposal that does not raise it.
    if target <= latest.basic and may_see_salary(user, employee):
        raise config.bad("new_basic", "INVALID", "An increment must raise the basic salary.")
    data: dict[str, Any] = {
        "structure_id": str(latest.structure_id),
        "basic": format(target, "f"),
        "effective_from": effective_from,
        "reason": reason,
        "overrides": [
            {
                "component_id": str(o.component_id),
                **({"amount": _text(o.amount)} if o.amount is not None else {}),
                **({"percent": _text(o.percent)} if o.percent is not None else {}),
            }
            for o in latest.overrides.all()
        ],
    }
    return request_change(employee.pk, data, user=user, actor=actor)


def change_statuses(change_ids: Any) -> dict[str, str]:
    """The status (pending, approved, rejected, cancelled) of salary changes by id."""
    ids = [str(raw) for raw in change_ids]
    return {
        str(pk): status
        for pk, status in SalaryChange.objects.filter(pk__in=ids).values_list("pk", "status")
    }
