"""Attendance corrections: a request through the approval engine (BR-41).

A correction names the day and the complete corrected check-in and check-out. Nothing is edited:
when it is approved a new record with source ``correction`` is added; it supersedes the records of
that day in the status and in reports, and the originals stay visible. A record still open on that
day is closed (it is the person's forgotten check-out) so they can check in again.
"""

import datetime as dt
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.attendance import timeutil
from orgflow.modules.attendance.config import get_settings, shift_for
from orgflow.modules.attendance.models import AttendanceCorrection, AttendanceRecord
from orgflow.modules.attendance.records import (
    MAX_SPAN,
    SKEW,
    _employee,
    _is_late,
    _leaves_early,
    lock_employee,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify

MODULE = "attendance"
SUBJECT = "attendance.correction"
CORRECTIONS = "attendance.corrections"
WINDOW_DAYS = 60


def _bad(field: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[timeutil.error(field, code, message)])


def snapshot(c: AttendanceCorrection) -> dict[str, Any]:
    return {
        "employee": str(c.employee_id),
        "work_date": c.work_date.isoformat(),
        "check_in_at": c.requested_check_in_at,
        "check_out_at": c.requested_check_out_at,
        "reason": c.reason,
        "status": c.status,
    }


def get_correction(correction_id: Any) -> AttendanceCorrection | None:
    try:
        return (
            AttendanceCorrection.objects.select_related(
                "employee", "employee__department", "employee__branch"
            )
            .filter(pk=correction_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def tell_employee(
    correction: AttendanceCorrection, kind: str, title: str, *, skip: Any = None
) -> None:
    from orgflow.modules.accounts.interface import active_user_for_employee

    user = active_user_for_employee(correction.employee_id)
    if user is None or user.pk == skip:
        return
    try:
        notify(
            [user.pk],
            source_module=MODULE,
            kind=kind,
            title=title,
            body=f"Attendance of {correction.work_date.isoformat()}",
            link=f"/attendance/corrections/{correction.pk}",
            subject_type=SUBJECT,
            subject_id=correction.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        return  # BR-98


@requires_module(MODULE, CORRECTIONS)
@transaction.atomic
def request_correction(
    employee_id: Any, data: Mapping[str, Any], *, user: Any
) -> AttendanceCorrection:
    from orgflow.modules.approvals.interface import submit

    unknown = sorted(
        set(data) - {"employee_id", "work_date", "check_in_at", "check_out_at", "reason"}
    )
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    employee = _employee(employee_id)
    now = clock.now()
    today = timeutil.today()
    work_date = timeutil.parse_date(data.get("work_date"), "work_date")
    if work_date > today:
        raise _bad("work_date", "IN_FUTURE", "Choose a day that has started.")
    if (today - work_date).days > WINDOW_DAYS:
        raise _bad(
            "work_date", "TOO_OLD", f"Corrections can go back {WINDOW_DAYS} days. Ask HR instead."
        )
    start = timeutil.parse_datetime(data.get("check_in_at"), "check_in_at")
    end = timeutil.parse_datetime(data.get("check_out_at"), "check_out_at")
    if not work_date <= timeutil.local(start).date() <= work_date + dt.timedelta(days=1):
        raise _bad(
            "check_in_at", "INVALID", "The check-in must be on the day or just after midnight."
        )
    if end <= start or end - start > MAX_SPAN:
        raise _bad(
            "check_out_at", "INVALID", "The check-out must be within 24 hours after the check-in."
        )
    if end > now + SKEW:
        raise _bad("check_out_at", "IN_FUTURE", "The time is in the future.")
    reason = data.get("reason")
    if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 500:
        raise _bad("reason", "INVALID", "Give a reason of up to 500 characters.")
    lock_employee(employee.pk)
    if AttendanceCorrection.objects.filter(
        employee_id=employee.pk, work_date=work_date, status=AttendanceCorrection.Status.PENDING
    ).exists():
        raise Conflict("There is already a correction waiting for approval for this day.")
    try:
        with transaction.atomic():
            correction = AttendanceCorrection.objects.create(
                employee_id=employee.pk,
                work_date=work_date,
                requested_check_in_at=start,
                requested_check_out_at=end,
                reason=reason.strip(),
                created_by_id=user.pk,
            )
    except IntegrityError:
        raise Conflict("There is already a correction waiting for approval for this day.") from None
    request = submit(
        SUBJECT,
        correction.pk,
        requested_by=user,
        requester_employee_id=employee.pk,
    )
    correction.approval_request_id = request.pk
    correction.save(update_fields=["approval_request_id"])
    record(
        module=MODULE,
        action="attendance_correction.create",
        entity_type="attendance_correction",
        entity_id=correction.pk,
        actor=Actor(user_id=user.pk),
        after=snapshot(correction),
        context={"on_behalf": getattr(user, "employee_id", None) != employee.pk},
    )
    if getattr(user, "employee_id", None) != employee.pk:
        tell_employee(
            correction, "attendance.correction_for_you", "A correction was requested for you"
        )
    return correction


def _locked(correction_id: Any) -> AttendanceCorrection:
    try:
        return AttendanceCorrection.objects.select_for_update().get(pk=correction_id)
    except (AttendanceCorrection.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Correction not found.") from None


def _actor_of(by: Any) -> Actor:
    return Actor(user_id=by.pk) if by is not None else SYSTEM_ACTOR


def mark_approved(correction_id: str, request_id: str, *, by: Any = None) -> None:
    """The approval engine approved the request: add the corrected record."""
    correction = _locked(correction_id)
    if correction.status != AttendanceCorrection.Status.PENDING:
        return
    now = clock.now()
    lock_employee(correction.employee_id)
    # A record still open on this day is the forgotten check-out; closing it lets the person
    # check in again. The record itself stays as it was.
    AttendanceRecord.objects.filter(
        employee_id=correction.employee_id,
        work_date=correction.work_date,
        check_out_at__isnull=True,
        auto_closed_at__isnull=True,
    ).update(auto_closed_at=now, updated_at=now)
    settings = get_settings()
    shift = shift_for(correction.employee_id, correction.work_date)
    start, end = correction.requested_check_in_at, correction.requested_check_out_at
    if end is None:
        raise StateInvalid("This correction has no check-out.")
    created = AttendanceRecord.objects.create(
        employee_id=correction.employee_id,
        work_date=correction.work_date,
        check_in_at=start,
        check_out_at=end,
        source=AttendanceRecord.Source.CORRECTION,
        check_out_source=AttendanceRecord.CheckOutSource.CORRECTION,
        received_at=now,
        out_received_at=now,
        late=_is_late(
            shift, correction.work_date, timeutil.local(start), settings.late_after_minutes
        ),
        early_leave=_leaves_early(
            shift, correction.work_date, timeutil.local(end), settings.early_leave_minutes
        ),
        note=correction.reason[:300],
        created_by_id=getattr(by, "pk", None),
        correction=correction,
    )
    correction.status = AttendanceCorrection.Status.APPROVED
    correction.save(update_fields=["status"])
    record(
        module=MODULE,
        action="attendance_correction.approve",
        entity_type="attendance_correction",
        entity_id=correction.pk,
        actor=_actor_of(by),
        before={"status": "pending"},
        after={"status": "approved", "record": str(created.pk)},
        context={"approval_request": request_id},
    )


def mark_rejected(correction_id: str, request_id: str, comment: str, *, by: Any = None) -> None:
    correction = _locked(correction_id)
    if correction.status != AttendanceCorrection.Status.PENDING:
        return
    correction.status = AttendanceCorrection.Status.REJECTED
    correction.save(update_fields=["status"])
    record(
        module=MODULE,
        action="attendance_correction.reject",
        entity_type="attendance_correction",
        entity_id=correction.pk,
        actor=_actor_of(by),
        before={"status": "pending"},
        after={"status": "rejected"},
        context={"approval_request": request_id},
    )


def mark_cancelled(correction_id: str, request_id: str, *, by: Any = None) -> None:
    """The requester withdrew the request through the approval engine."""
    correction = _locked(correction_id)
    if correction.status != AttendanceCorrection.Status.PENDING:
        return
    correction.status = AttendanceCorrection.Status.CANCELLED
    correction.cancelled_by_id = getattr(by, "pk", None)
    correction.save(update_fields=["status", "cancelled_by"])
    record(
        module=MODULE,
        action="attendance_correction.cancel",
        entity_type="attendance_correction",
        entity_id=correction.pk,
        actor=_actor_of(by),
        before={"status": "pending"},
        after={"status": "cancelled"},
        context={"approval_request": request_id},
    )


@requires_module(MODULE, CORRECTIONS)
@transaction.atomic
def cancel(
    correction_id: Any, *, user: Any, as_owner: bool, as_manager: bool
) -> AttendanceCorrection:
    """Withdraw a correction that is still waiting, by its employee or by someone who manages
    attendance in scope."""
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    lock_open_request(SUBJECT, correction_id)
    correction = _locked(correction_id)
    if not (as_owner or as_manager):
        raise PermissionDenied()
    if correction.status != AttendanceCorrection.Status.PENDING:
        raise StateInvalid("This correction is already closed.")
    correction.status = AttendanceCorrection.Status.CANCELLED
    correction.cancelled_by_id = user.pk
    correction.save(update_fields=["status", "cancelled_by"])
    cancel_open_request(SUBJECT, correction.pk, actor=Actor(user_id=user.pk))
    record(
        module=MODULE,
        action="attendance_correction.cancel",
        entity_type="attendance_correction",
        entity_id=correction.pk,
        actor=Actor(user_id=user.pk),
        before={"status": "pending"},
        after={"status": "cancelled"},
    )
    if getattr(user, "employee_id", None) != correction.employee_id:
        tell_employee(
            correction, "attendance.correction_cancelled", "Your correction was withdrawn"
        )
    return correction
