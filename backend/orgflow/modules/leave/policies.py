"""How Leave plugs into the platform services: the approval subject handler and the file access
policy. Who may see a leave application is decided here, from the caller's leave permissions."""

from collections.abc import Mapping
from typing import Any

from orgflow.common.shapes import file_brief
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.approvals.interface import (
    LevelSpec,
    SubjectSummary,
    is_approver,
    is_participant,
)
from orgflow.modules.files.interface import links_of
from orgflow.modules.leave import services
from orgflow.modules.leave.models import LeaveApplication
from orgflow.modules.modules.interface import current

VIEW = "leave.application.view"
APPLY = "leave.application.apply"
MANAGE = "leave.application.manage"
BALANCE_VIEW = "leave.balance.view"
VIEW_DETAIL = "leave.application.view_detail"


def days(value: Any) -> str:
    """2.00 -> "2", 0.50 -> "0.5"."""
    text = f"{value.normalize():f}"
    return text


def may_view(user: Any, application: LeaveApplication) -> bool:
    """The employee (with the apply permission), or a holder of view/manage whose scope reaches the
    employee."""
    if (
        getattr(user, "employee_id", None) == application.employee_id
        and not resolve(user, APPLY).empty
    ):
        return True
    return any(
        resolve(user, code).contains_employee(application.employee) for code in (VIEW, MANAGE)
    )


def may_see_detail(user: Any, application: LeaveApplication) -> bool:
    """The reason and the attached documents (a medical certificate) of an application: the
    person it is for, whoever entered it, the people asked to approve it and their managers, and
    holders of ``leave.application.view_detail`` in reach. Seeing that someone is away (the plain
    view right) is not seeing why (F4)."""
    if getattr(user, "employee_id", None) == application.employee_id:
        return True
    if application.created_by_id == user.pk:
        return True
    if is_participant(user, services.SUBJECT, application.pk):
        return True
    return resolve(user, VIEW_DETAIL).contains_employee(application.employee)


def _application(application_id: str) -> LeaveApplication | None:
    return services.get_application(application_id)


class LeaveApprovalHandler:
    module = "leave"
    feature = "leave.applications"
    workflow_name = "Leave approval"
    approve_permission = "leave.application.approve"

    def default_levels(self) -> list[LevelSpec]:
        return [LevelSpec("line_manager", "", "Line manager")]

    def summary(self, subject_id: str) -> SubjectSummary:
        application = _application(subject_id)
        if application is None:
            return SubjectSummary("Leave request")
        return SubjectSummary(
            f"Leave request from {application.employee.full_name}",
            f"{application.leave_type.name}, "
            f"{services.format_range(application.start_date, application.end_date)} "
            f"({days(application.days)} day{'' if application.days == 1 else 's'})",
        )

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        application = _application(subject_id)
        if application is None:
            return {"fields": [], "attachments": []}
        fields = [
            ("employee", "Employee", application.employee.full_name),
            ("leave_type", "Leave type", application.leave_type.name),
            ("dates", "Dates", services.format_range(application.start_date, application.end_date)),
            (
                "days",
                "Days",
                days(application.days) + (" (half day)" if application.half_day else ""),
            ),
        ]
        if application.reason:
            fields.append(("reason", "Reason", application.reason))
        if self._may_see_balance(user, application):
            balance = services.balance(
                application.employee_id, application.leave_type_id, application.start_date.year
            )
            fields.append(("balance", "Balance after this request", f"{days(balance)} days"))
        attachments = [file_brief(f) for f in links_of(services.SUBJECT, application.pk)]
        return {
            "fields": [{"key": k, "label": label, "value": value} for k, label, value in fields],
            "attachments": attachments,
        }

    @staticmethod
    def _may_see_balance(user: Any, application: LeaveApplication) -> bool:
        """The balance is shown to the employee, to the people asked to decide, and to holders of
        ``leave.balance.view`` for that employee: seeing the request is not seeing the ledger."""
        if not current().state.is_feature_enabled(services.BALANCES):
            return False
        if getattr(user, "employee_id", None) == application.employee_id:
            return True
        if is_approver(user, services.SUBJECT, application.pk):
            return True
        return resolve(user, BALANCE_VIEW).contains_employee(application.employee)

    def can_view(self, user: Any, subject_id: str) -> bool:
        application = _application(subject_id)
        return application is not None and may_view(user, application)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        services.mark_approved(subject_id, request_id, by=user)
        self._tell(subject_id, "leave.approved", "Your leave was approved")

    def on_notice(self, subject_id: str, request_id: str, user: Any) -> None:
        """Top management gives notice: the leave is booked and the people concerned are told."""
        services.mark_approved(subject_id, request_id, by=user, notice=True)
        application = _application(subject_id)
        if application is not None:
            services.tell_of_notice(application)

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        services.mark_rejected(subject_id, request_id, comment, by=user)
        self._tell(subject_id, "leave.rejected", "Your leave was rejected")

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        services.mark_cancelled(subject_id, request_id, by=user)

    def _tell(self, subject_id: str, kind: str, title: str) -> None:
        """The employee hears the outcome (the requester is told by the engine; this covers leave
        applied on someone's behalf)."""
        application = _application(subject_id)
        if application is None:
            return
        services.tell_employee(
            application,
            kind,
            title,
            f"{application.leave_type.name}, "
            f"{services.format_range(application.start_date, application.end_date)}",
            skip=application.created_by_id,
        )


def can_read_attachment(user: Any, owner_type: str, owner_id: str) -> bool:
    application = _application(owner_id)
    if application is None or owner_type != services.SUBJECT:
        return False
    return may_see_detail(user, application)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    """Only the person the leave is for, or whoever entered it, attaches a document to it (F13:
    the right to see a report's leave is not the right to add to it)."""
    application = _application(owner_id)
    if application is None:
        return False
    if getattr(user, "employee_id", None) == application.employee_id:
        return not resolve(user, APPLY).empty
    return application.created_by_id == user.pk and resolve(user, MANAGE).contains_employee(
        application.employee
    )
