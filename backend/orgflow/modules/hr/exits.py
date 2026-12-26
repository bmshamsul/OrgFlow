"""Exits and offboarding (PO decision 2026-12-25 00:34, delivery B).

HR starts an exit for an active employee: the exit type (a list HR keeps), when notice was given,
the last working day, the private reason and interview notes, whether the person may be rehired
and whether the sign-in account is deactivated automatically. Starting an exit also starts an
offboarding checklist from the active "offboarding" template (the same task kinds as onboarding,
read the other way round: *equipment* is done when nothing is left unreturned, *account* when the
sign-in account is inactive, and the new *settlement* kind when the final settlement is approved).

Employment ends on the last working day through the people service (``deactivate_employee``, which
publishes the history event). A periodic job does that every hour for exits whose last working day
has come, and deactivates the sign-in account the day after the last working day when the exit says
so. The final settlement itself belongs to Payroll; Payroll tells HR its state through a provider
registered here (``register_settlement_status``), so HR never imports Payroll (BR-50).

The reason and the interview notes are private: they are shown only to people whose
``hr.private.view`` reaches the employee.
"""

import datetime as dt
import logging
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.interface import (
    User,
    active_user_for_employee,
    deactivate_user,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.hr import onboarding
from orgflow.modules.hr.config import MODULE, error
from orgflow.modules.hr.history import today
from orgflow.modules.hr.models import EmployeeExit, HrExitType, OnboardingTemplate
from orgflow.modules.modules.interface import current, requires_module
from orgflow.modules.people.interface import Employee, deactivate_employee, direct_reports

logger = logging.getLogger("orgflow.hr")

EXITS = "hr.exits"
MAX_REASON = 1000
MAX_NOTES = 4000

StatusProvider = Callable[[uuid.UUID], str | None]
_settlement_status: dict[str, tuple[str, StatusProvider]] = {}
DONE_SETTLEMENT = ("approved", "paid")


def register_settlement_status(module: str, provider: StatusProvider) -> None:
    """Payroll registers a function ``(employee_id) -> status or None`` for the state of the
    final settlement of an employee (``draft``, ``submitted``, ``approved``, ``paid``)."""
    _settlement_status[module] = (module, provider)


def settlement_status(employee_id: uuid.UUID) -> str | None:
    state = current().state
    for module, provider in list(_settlement_status.values()):
        if not state.is_module_enabled(module):
            continue
        try:
            found = provider(employee_id)
        except Exception:
            logger.exception("settlement status provider failed", extra={"module_key": module})
            continue
        if found:
            return found
    return None


def settlement_done(employee_id: uuid.UUID) -> bool:
    return settlement_status(employee_id) in DONE_SETTLEMENT


@dataclass(frozen=True)
class ExitInfo:
    """What Payroll needs to know about an exit."""

    exit_id: uuid.UUID
    employee_id: uuid.UUID
    type_key: str
    type_name: str
    notice_given_on: dt.date | None
    last_working_day: dt.date
    status: str
    employment_type: str


# --- exit types ---------------------------------------------------------------------------------


def exit_types(*, active_only: bool = False) -> list[HrExitType]:
    queryset = HrExitType.objects.all()
    return list(queryset.filter(is_active=True) if active_only else queryset)


def _key_of(name: str) -> str:
    key = "".join(c if c.isalnum() else "_" for c in name.strip().lower()).strip("_")
    return key[:40] or "type"


@requires_module(MODULE, EXITS)
@transaction.atomic
def create_exit_type(data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR) -> HrExitType:
    name = data.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
        raise ValidationFailed(details=[error("name", "INVALID", "Give the exit type a name.")])
    base = _key_of(name)
    key, n = base, 1
    while HrExitType.objects.filter(key=key).exists():
        n += 1
        key = f"{base[:36]}_{n}"
    last = HrExitType.objects.order_by("-order").values_list("order", flat=True).first()
    try:
        with transaction.atomic():
            created = HrExitType.objects.create(
                key=key, name=name.strip(), order=(last or 0) + 1, is_active=True
            )
    except IntegrityError:
        raise Conflict("An exit type with this name already exists.") from None
    record(
        module=MODULE,
        action="hr_exit_type.create",
        entity_type="hr.exit_type",
        entity_id=created.pk,
        actor=actor,
        after={"key": created.key, "name": created.name},
    )
    return created


@requires_module(MODULE, EXITS)
@transaction.atomic
def update_exit_type(
    type_id: Any, data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR
) -> HrExitType:
    try:
        found = HrExitType.objects.select_for_update().get(pk=type_id)
    except (HrExitType.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Exit type not found.") from None
    before = {"name": found.name, "is_active": found.is_active, "order": found.order}
    unknown = sorted(set(data) - {"name", "is_active", "order"})
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    if "name" in data:
        name = data["name"]
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
            raise ValidationFailed(details=[error("name", "INVALID", "Give it a name.")])
        found.name = name.strip()
    if "is_active" in data:
        if not isinstance(data["is_active"], bool):
            raise ValidationFailed(
                details=[error("is_active", "INVALID", "Must be true or false.")]
            )
        found.is_active = data["is_active"]
    if "order" in data:
        order = data["order"]
        if isinstance(order, bool) or not isinstance(order, int) or not 0 <= order <= 1000:
            raise ValidationFailed(details=[error("order", "INVALID", "Use 0 to 1000.")])
        found.order = order
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("An exit type with this name already exists.") from None
    record(
        module=MODULE,
        action="hr_exit_type.update",
        entity_type="hr.exit_type",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after={"name": found.name, "is_active": found.is_active, "order": found.order},
    )
    return found


# --- reading ------------------------------------------------------------------------------------


def exit_of(employee_id: Any) -> EmployeeExit | None:
    """The exit that counts for an employee: the planned or ended one (never a cancelled one)."""
    try:
        return (
            EmployeeExit.objects.select_related("exit_type", "employee")
            .filter(employee_id=employee_id, status__in=["planned", "ended"])
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def get_exit(exit_id: Any, *, lock: bool = False) -> EmployeeExit | None:
    queryset = EmployeeExit.objects.select_related("exit_type", "employee")
    try:
        return (
            (queryset.select_for_update(of=("self",)) if lock else queryset)
            .filter(pk=exit_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def employment_type_of(employee_id: Any) -> str:
    """The employee's employment type (an HR profile field), or an empty string."""
    from orgflow.modules.hr.models import HrField, HrFieldValue
    from orgflow.modules.hr.report_dimension import FIELD_KEY

    field = HrField.objects.filter(key=FIELD_KEY, is_active=True).first()
    if field is None:
        return ""
    value = (
        HrFieldValue.objects.filter(field=field, employee_id=employee_id)
        .values_list("value", flat=True)
        .first()
    )
    if not isinstance(value, str) or not value:
        return ""
    labels = {o["value"]: o["label"] for o in field.options}
    return str(labels.get(value, value))


def info_of(employee_id: Any) -> ExitInfo | None:
    """For Payroll (through ``hr.interface``): the exit of the employee, or ``None`` (also while
    HR or its exits feature is off)."""
    if not current().state.is_feature_enabled(EXITS):
        return None
    found = exit_of(employee_id)
    if found is None:
        return None
    return ExitInfo(
        exit_id=found.pk,
        employee_id=found.employee_id,
        type_key=found.exit_type.key,
        type_name=found.exit_type.name,
        notice_given_on=found.notice_given_on,
        last_working_day=found.last_working_day,
        status=found.status,
        employment_type=employment_type_of(found.employee_id),
    )


def types_for_payroll() -> list[dict[str, str]]:
    return [{"key": t.key, "name": t.name} for t in exit_types(active_only=True)]


# --- starting an exit ---------------------------------------------------------------------------


def _date(data: Mapping[str, Any], name: str, *, required: bool) -> dt.date | None:
    raw = data.get(name)
    if raw in (None, ""):
        if required:
            raise ValidationFailed(details=[error(name, "REQUIRED", "Choose a date.")])
        return None
    if isinstance(raw, dt.date):
        return raw
    try:
        return dt.date.fromisoformat(str(raw))
    except ValueError:
        raise ValidationFailed(
            details=[error(name, "INVALID", "Use a date (YYYY-MM-DD).")]
        ) from None


def _text(data: Mapping[str, Any], name: str, maximum: int) -> str | None:
    if name not in data:
        return None
    value = data[name]
    if value is None:
        return ""
    if not isinstance(value, str) or len(value.strip()) > maximum:
        raise ValidationFailed(
            details=[error(name, "INVALID", f"Use at most {maximum} characters.")]
        )
    return value.strip()


def _flag(data: Mapping[str, Any], name: str, *, nullable: bool = False) -> Any:
    if name not in data:
        return "unset"
    value = data[name]
    if value is None and nullable:
        return None
    if not isinstance(value, bool):
        raise ValidationFailed(details=[error(name, "INVALID", "Must be true or false.")])
    return value


def _type(key: Any) -> HrExitType:
    try:
        return HrExitType.objects.get(key=key, is_active=True)
    except HrExitType.DoesNotExist:
        raise ValidationFailed(
            details=[error("exit_type", "INVALID", "Choose an exit type.")]
        ) from None


def _offboarding_template(template_id: Any) -> OnboardingTemplate | None:
    queryset = onboarding.templates().filter(is_active=True, purpose="offboarding")
    if template_id:
        try:
            found = queryset.filter(pk=template_id).first()
        except (ValueError, TypeError, DjangoValidationError):
            found = None
        if found is None:
            raise ValidationFailed(
                details=[error("template_id", "INVALID", "Choose an offboarding template.")]
            )
        return found
    return queryset.order_by("name").first()


@requires_module(MODULE, EXITS)
@transaction.atomic
def start_exit(
    employee_id: Any, data: Mapping[str, Any], *, user: Any = None, actor: Actor = SYSTEM_ACTOR
) -> EmployeeExit:
    unknown = sorted(
        set(data)
        - {
            "exit_type",
            "notice_given_on",
            "last_working_day",
            "reason",
            "rehire_eligible",
            "interview_notes",
            "deactivate_account",
            "replacement_manager_id",
            "template_id",
        }
    )
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    try:
        employee = Employee.objects.select_for_update().get(pk=employee_id)
    except (Employee.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Employee not found.") from None
    if employee.status != Employee.Status.ACTIVE:
        raise StateInvalid("The employee is already inactive.")
    if EmployeeExit.objects.filter(employee=employee, status__in=["planned", "ended"]).exists():
        raise Conflict("An exit is already recorded for this employee.")
    exit_type = _type(data.get("exit_type"))
    last_day = _date(data, "last_working_day", required=True)
    notice = _date(data, "notice_given_on", required=False)
    if last_day is None:  # _date refuses an empty value when it is required
        raise ValidationFailed(details=[error("last_working_day", "REQUIRED", "Choose a date.")])
    errors: list[dict[str, str]] = []
    if employee.joined_on and last_day < employee.joined_on:
        errors.append(error("last_working_day", "INVALID", "This is before the joining date."))
    if notice is not None and notice > last_day:
        errors.append(
            error("notice_given_on", "INVALID", "Notice cannot be given after the last day.")
        )
    if last_day > today() + dt.timedelta(days=730):
        errors.append(error("last_working_day", "INVALID", "This is too far ahead."))
    replacement = data.get("replacement_manager_id") or None
    if direct_reports(employee.pk).exists() and replacement is None:
        errors.append(
            error(
                "replacement_manager_id",
                "REQUIRED",
                "Choose who takes over the people who report to this employee.",
            )
        )
    if replacement is not None and str(replacement) == str(employee.pk):
        errors.append(error("replacement_manager_id", "INVALID", "Choose someone else."))
    if (
        replacement is not None
        and not Employee.objects.filter(
            pk=str(replacement) if _is_uuid(replacement) else uuid.UUID(int=0),
            status=Employee.Status.ACTIVE,
        ).exists()
    ):
        errors.append(error("replacement_manager_id", "INVALID", "Choose an active employee."))
    if errors:
        raise ValidationFailed(details=errors)
    reason = _text(data, "reason", MAX_REASON) or ""
    notes = _text(data, "interview_notes", MAX_NOTES) or ""
    rehire = _flag(data, "rehire_eligible", nullable=True)
    auto = _flag(data, "deactivate_account")
    template = _offboarding_template(data.get("template_id"))
    try:
        with transaction.atomic():
            created = EmployeeExit.objects.create(
                employee=employee,
                exit_type=exit_type,
                notice_given_on=notice,
                last_working_day=last_day,
                reason=reason,
                interview_notes=notes,
                rehire_eligible=None if rehire == "unset" else rehire,
                deactivate_account=True if auto == "unset" else auto,
                replacement_manager_id=replacement,
                started_by=user if getattr(user, "pk", None) else None,
            )
    except IntegrityError:
        raise Conflict("An exit is already recorded for this employee.") from None
    if template is not None and current().state.is_feature_enabled(onboarding.ONBOARDING):
        checklist = onboarding._start(  # noqa: SLF001 - the same module
            employee, template, user=user, actor=actor
        )
        created.checklist_id = checklist.pk
        created.save(update_fields=["checklist_id", "updated_at"])
        onboarding.sync_automatic_tasks(employee.pk, actor=actor)
    record(
        module=MODULE,
        action="hr_exit.start",
        entity_type="hr.exit",
        entity_id=created.pk,
        actor=actor,
        after={
            "employee": str(employee.pk),
            "exit_type": exit_type.key,
            "last_working_day": last_day,
            "notice_given_on": notice,
        },
        security=True,
    )
    _end_if_due(created, actor=actor)
    return get_exit(created.pk) or created


def _is_uuid(value: Any) -> bool:
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False


@requires_module(MODULE, EXITS)
@transaction.atomic
def update_exit(
    exit_id: Any,
    data: Mapping[str, Any],
    *,
    may_edit_private: bool,
    actor: Actor = SYSTEM_ACTOR,
) -> EmployeeExit:
    found = get_exit(exit_id, lock=True)
    if found is None:
        raise NotFound("Exit not found.")
    if found.status == "cancelled":
        raise StateInvalid("This exit was cancelled.")
    allowed = {
        "exit_type",
        "notice_given_on",
        "last_working_day",
        "rehire_eligible",
        "deactivate_account",
        "reason",
        "interview_notes",
    }
    unknown = sorted(set(data) - allowed)
    if unknown:
        raise ValidationFailed(
            details=[error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    if not may_edit_private and ({"reason", "interview_notes"} & set(data)):
        from orgflow.common.errors import PermissionDenied

        raise PermissionDenied("Only people who may see private HR details can change these.")
    before = {
        "exit_type": found.exit_type.key,
        "last_working_day": found.last_working_day,
        "notice_given_on": found.notice_given_on,
        "rehire_eligible": found.rehire_eligible,
        "deactivate_account": found.deactivate_account,
    }
    if "exit_type" in data:
        found.exit_type = _type(data["exit_type"])
    if "last_working_day" in data:
        if found.status == "ended":
            raise StateInvalid("Employment has already ended; the last working day is fixed.")
        found.last_working_day = _date(data, "last_working_day", required=True)  # type: ignore[assignment]
    if "notice_given_on" in data:
        found.notice_given_on = _date(data, "notice_given_on", required=False)
    if found.notice_given_on and found.notice_given_on > found.last_working_day:
        raise ValidationFailed(
            details=[
                error("notice_given_on", "INVALID", "Notice cannot be given after the last day.")
            ]
        )
    for name in ("rehire_eligible", "deactivate_account"):
        value = _flag(data, name, nullable=name == "rehire_eligible")
        if value != "unset":
            setattr(found, name, value)
    for name, limit in (("reason", MAX_REASON), ("interview_notes", MAX_NOTES)):
        text = _text(data, name, limit)
        if text is not None:
            setattr(found, name, text)
    found.save()
    record(
        module=MODULE,
        action="hr_exit.update",
        entity_type="hr.exit",
        entity_id=found.pk,
        actor=actor,
        before=before,
        after={
            "exit_type": found.exit_type.key,
            "last_working_day": found.last_working_day,
            "notice_given_on": found.notice_given_on,
            "rehire_eligible": found.rehire_eligible,
            "deactivate_account": found.deactivate_account,
        },
        context={"private_changed": sorted({"reason", "interview_notes"} & set(data))},
        security=True,
    )
    _end_if_due(found, actor=actor)
    return get_exit(found.pk) or found


@requires_module(MODULE, EXITS)
@transaction.atomic
def cancel_exit(exit_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> EmployeeExit:
    found = get_exit(exit_id, lock=True)
    if found is None:
        raise NotFound("Exit not found.")
    if found.status != "planned":
        raise StateInvalid("Only an exit that has not ended employment can be cancelled.")
    if settlement_status(found.employee_id) not in (None, "draft"):
        raise DependencyViolation(
            "The final settlement is already submitted. Withdraw or reject it first."
        )
    found.status = "cancelled"
    found.save(update_fields=["status", "updated_at"])
    if found.checklist_id:
        from orgflow.modules.hr.models import OnboardingChecklist

        checklist = OnboardingChecklist.objects.filter(
            pk=found.checklist_id, status="in_progress"
        ).first()
        if checklist is not None:
            onboarding.cancel_checklist(checklist.pk, actor=actor)
    record(
        module=MODULE,
        action="hr_exit.cancel",
        entity_type="hr.exit",
        entity_id=found.pk,
        actor=actor,
        context={"employee": str(found.employee_id)},
        security=True,
    )
    return found


# --- ending employment and the account ----------------------------------------------------------


def _end_if_due(found: EmployeeExit, *, actor: Actor) -> bool:
    if found.status != "planned" or found.last_working_day > today():
        return False
    return end_employment(found.pk, actor=actor)


def end_employment(exit_id: Any, *, actor: Actor = SYSTEM_ACTOR) -> bool:
    """End the employment of a planned exit through the people service. Idempotent."""
    with transaction.atomic():
        found = get_exit(exit_id, lock=True)
        if found is None or found.status != "planned":
            return False
        employee = Employee.objects.get(pk=found.employee_id)
        if employee.status == Employee.Status.ACTIVE:
            deactivate_employee(
                employee.pk,
                left_on=found.last_working_day,
                replacement_manager_id=found.replacement_manager_id,
                actor=actor,
                keep_account=True,  # the exit decides when the account goes
            )
        found.status = "ended"
        found.ended_at = clock.now()
        found.save(update_fields=["status", "ended_at", "updated_at"])
        record(
            module=MODULE,
            action="hr_exit.end_employment",
            entity_type="hr.exit",
            entity_id=found.pk,
            actor=actor,
            context={
                "employee": str(found.employee_id),
                "left_on": found.last_working_day.isoformat(),
            },
            security=True,
        )
    onboarding.sync_automatic_tasks(found.employee_id, actor=actor)
    return True


def run_due(*, actor: Actor = SYSTEM_ACTOR) -> dict[str, int]:
    """The hourly job: end employment where the last working day has come, then deactivate the
    sign-in accounts the day after (only for exits that asked for it)."""
    day = today()
    ended = deactivated = 0
    for pk in list(
        EmployeeExit.objects.filter(status="planned", last_working_day__lte=day).values_list(
            "pk", flat=True
        )
    ):
        try:
            ended += int(end_employment(pk, actor=actor))
        except Exception:
            logger.exception("could not end employment", extra={"exit_id": str(pk)})
    wanted = EmployeeExit.objects.filter(
        status="ended",
        deactivate_account=True,
        account_deactivated_at__isnull=True,
        last_working_day__lt=day,
    )
    for found in list(wanted):
        account = active_user_for_employee(found.employee_id)
        try:
            if account is not None:
                deactivate_user(account.pk, actor=actor)
                deactivated += 1
            found.account_deactivated_at = clock.now()
            found.save(update_fields=["account_deactivated_at", "updated_at"])
            onboarding.sync_automatic_tasks(found.employee_id, actor=actor)
        except Exception:
            logger.exception("could not deactivate the account", extra={"exit_id": str(found.pk)})
    return {"ended": ended, "accounts_deactivated": deactivated}


def on_user_deactivated(payload: Mapping[str, Any]) -> None:
    """An account was deactivated by someone: settle the offboarding account tasks."""
    employee_id = (
        User.objects.filter(pk=str(payload.get("user_id")))
        .values_list("employee_id", flat=True)
        .first()
    )
    if employee_id is None:
        return
    onboarding.sync_automatic_tasks(employee_id)


# --- demo history (development and test only) ---------------------------------------------------


def write_history_exit(
    employee_id: Any,
    *,
    exit_type: str,
    notice_given_on: dt.date | None,
    last_working_day: dt.date,
    reason: str,
    rehire_eligible: bool | None,
    by: Any = None,
) -> EmployeeExit | None:
    """Record an exit of somebody who already left, with a finished offboarding checklist, for the
    demo history seed. Refused outside development and test; does nothing when the employee
    already has an exit."""
    from django.conf import settings

    from orgflow.modules.hr.models import OnboardingChecklist, OnboardingTask

    if settings.ORGFLOW_ENV not in ("development", "test"):
        raise RuntimeError("Demo exits can only be written in development or test.")
    employee = Employee.objects.get(pk=employee_id)
    if EmployeeExit.objects.filter(employee=employee, status__in=["planned", "ended"]).exists():
        return None
    template = OnboardingTemplate.objects.filter(purpose="offboarding", is_active=True).first()
    when = clock.now()
    with transaction.atomic():
        made = EmployeeExit.objects.create(
            employee=employee,
            exit_type=HrExitType.objects.get(key=exit_type),
            notice_given_on=notice_given_on,
            last_working_day=last_working_day,
            reason=reason,
            rehire_eligible=rehire_eligible,
            deactivate_account=True,
            status="ended",
            ended_at=when,
            account_deactivated_at=when,
            started_by=by,
        )
        if template is not None:
            checklist = OnboardingChecklist.objects.create(
                employee=employee,
                template=template,
                template_name=template.name,
                purpose="offboarding",
                status="complete",
                started_on=notice_given_on or last_working_day,
                started_by=by,
            )
            OnboardingTask.objects.bulk_create(
                OnboardingTask(
                    checklist=checklist,
                    order=item.order,
                    title=item.title,
                    description=item.description,
                    assignee_rule=item.assignee_rule,
                    kind=item.kind,
                    due_on=last_working_day,
                    done_at=when,
                    note="Done." if item.kind == "manual" else "",
                )
                for item in template.tasks.all()
            )
            made.checklist_id = checklist.pk
            made.save(update_fields=["checklist_id"])
    return made
