"""How Attendance plugs into the approval engine: the handler for ``attendance.correction``.

Who may see a correction is decided here from the caller's attendance permissions.
"""

from collections.abc import Mapping
from typing import Any

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.approvals.interface import LevelSpec, SubjectSummary
from orgflow.modules.attendance import corrections, timeutil
from orgflow.modules.attendance.models import AttendanceCorrection, AttendanceRecord

VIEW = "attendance.record.view"
MANAGE = "attendance.record.manage"
REQUEST = "attendance.correction.request"


def may_view(user: Any, correction: AttendanceCorrection) -> bool:
    """The employee (with the request permission), or a holder of view or manage whose scope
    reaches the employee."""
    if (
        getattr(user, "employee_id", None) == correction.employee_id
        and not resolve(user, REQUEST).empty
    ):
        return True
    return any(
        resolve(user, code).contains_employee(correction.employee) for code in (VIEW, MANAGE)
    )


def _time(value: Any) -> str:
    return timeutil.local(value).strftime("%d %b %Y, %H:%M") if value else "-"


def _hm(value: Any) -> str:
    return timeutil.local(value).strftime("%H:%M") if value else "no check-out"


class CorrectionApprovalHandler:
    module = "attendance"
    feature = "attendance.corrections"
    workflow_name = "Attendance correction approval"
    approve_permission = "attendance.correction.approve"

    def default_levels(self) -> list[LevelSpec]:
        return [LevelSpec("line_manager", "", "Line manager")]

    def summary(self, subject_id: str) -> SubjectSummary:
        correction = corrections.get_correction(subject_id)
        if correction is None:
            return SubjectSummary("Attendance correction")
        return SubjectSummary(
            f"Attendance correction from {correction.employee.full_name}",
            f"{correction.work_date.isoformat()}, "
            f"{_hm(correction.requested_check_in_at)} to {_hm(correction.requested_check_out_at)}",
        )

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        correction = corrections.get_correction(subject_id)
        if correction is None:
            return {"fields": [], "attachments": []}
        recorded = [
            f"{_hm(r.check_in_at)} to {_hm(r.check_out_at)}"
            for r in AttendanceRecord.objects.filter(
                employee_id=correction.employee_id, work_date=correction.work_date
            )
            .exclude(source=AttendanceRecord.Source.CORRECTION)
            .order_by("check_in_at")
        ]
        fields = [
            ("employee", "Employee", correction.employee.full_name),
            ("work_date", "Day", correction.work_date.isoformat()),
            ("recorded", "Recorded now", "; ".join(recorded) or "Nothing recorded"),
            ("check_in", "Corrected check-in", _time(correction.requested_check_in_at)),
            ("check_out", "Corrected check-out", _time(correction.requested_check_out_at)),
            ("reason", "Reason", correction.reason),
        ]
        return {
            "fields": [{"key": k, "label": label, "value": value} for k, label, value in fields],
            "attachments": [],
        }

    def can_view(self, user: Any, subject_id: str) -> bool:
        correction = corrections.get_correction(subject_id)
        return correction is not None and may_view(user, correction)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        corrections.mark_approved(subject_id, request_id, by=user)
        self._tell(
            subject_id, "attendance.correction_approved", "Your attendance correction was approved"
        )

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        corrections.mark_rejected(subject_id, request_id, comment, by=user)
        self._tell(
            subject_id, "attendance.correction_rejected", "Your attendance correction was rejected"
        )

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        corrections.mark_cancelled(subject_id, request_id, by=user)

    @staticmethod
    def _tell(subject_id: str, kind: str, title: str) -> None:
        """The employee hears the outcome (the person who asked is told by the engine; this
        covers a correction requested on someone's behalf)."""
        correction = corrections.get_correction(subject_id)
        if correction is not None:
            corrections.tell_employee(correction, kind, title, skip=correction.created_by_id)
