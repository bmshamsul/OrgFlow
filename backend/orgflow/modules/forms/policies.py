"""How Forms plugs into the platform services: the approval subject handler and the file policy."""

from collections.abc import Mapping
from typing import Any

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.approvals.interface import LevelSpec, SubjectSummary, is_participant
from orgflow.modules.forms import services

VIEW = "forms.submission.view"


def may_view(user: Any, submission: Any) -> bool:
    """The submitter, holders of ``forms.submission.view`` reaching the submitter, and the people
    asked to decide it."""
    if submission.submitter_id == user.pk:
        return True
    employee = submission.employee
    if employee is not None and resolve(user, VIEW).contains_employee(employee):
        return True
    return is_participant(user, services.SUBJECT, submission.pk)


class SubmissionApprovalHandler:
    module = "forms"
    feature = "forms.submissions"
    workflow_name = "Form approval"
    approve_permission = "forms.submission.approve"

    def default_levels(self) -> list[LevelSpec]:
        return [LevelSpec("line_manager", "", "Line manager")]

    def summary(self, subject_id: str) -> SubjectSummary:
        row = services.get_submission(subject_id)
        if row is None:
            return SubjectSummary("Form")
        who = row.employee.full_name if row.employee else row.submitter.email
        return SubjectSummary(f"{row.form.name} from {who}", row.form.description[:200])

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        row = services.get_submission(subject_id)
        if row is None:
            return {"fields": [], "attachments": []}
        fields = [("form", "Form", row.form.name)]
        for answer in services.answer_rows(row):
            if answer["type"] != "file":
                fields.append((answer["key"], answer["label"], answer["value"]))
        return {
            "fields": [{"key": k, "label": label, "value": v} for k, label, v in fields],
            "attachments": services.attachments(row.pk),
        }

    def can_view(self, user: Any, subject_id: str) -> bool:
        row = services.get_submission(subject_id)
        return row is not None and may_view(user, row)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        services.mark_approved(subject_id, request_id, by=user)

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        services.mark_rejected(subject_id, request_id, by=user)

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        services.mark_cancelled(subject_id, request_id, by=user)


def can_read_attachment(user: Any, owner_type: str, owner_id: str) -> bool:
    row = services.get_submission(owner_id)
    return row is not None and owner_type == services.SUBJECT and may_view(user, row)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    row = services.get_submission(owner_id)
    return (
        row is not None
        and owner_type == services.SUBJECT
        and row.submitter_id == user.pk
        and row.status == "submitted"
    )
