"""How Training plugs into the platform services: the approval handler for training requests and
the file policy of certificate scans. Who may see a record is decided in ``access``."""

from collections.abc import Mapping
from typing import Any

from orgflow.modules.approvals.interface import LevelSpec, SubjectSummary, is_participant
from orgflow.modules.training import access, certificates, requests
from orgflow.modules.training.config import ENROL, SUBJECT
from orgflow.modules.training.models import TrainingRequest


def may_view_request(user: Any, found: TrainingRequest) -> bool:
    """The requester, the people above them, HR in scope and the approvers of the request."""
    return access.may_see(user, found.employee) or is_participant(user, SUBJECT, found.pk)


class RequestApprovalHandler:
    module = "training"
    feature = "training.requests"
    workflow_name = "Training request approval"
    # A person or access level named in the workflow must hold it (HR can be a final level).
    approve_permission = ENROL

    def default_levels(self) -> list[LevelSpec]:
        return [LevelSpec("line_manager", "", "Line manager")]

    def summary(self, subject_id: str) -> SubjectSummary:
        found = requests.get_request(subject_id)
        if found is None:
            return SubjectSummary("Training request")
        return SubjectSummary(
            f"Training request from {found.employee.full_name}", found.course.title
        )

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        found = requests.get_request(subject_id)
        if found is None:
            return {"fields": [], "attachments": []}
        fields = [
            ("requester", "Requested by", found.employee.full_name),
            ("course", "Course", found.course.title),
            ("reason", "Reason", found.reason),
        ]
        if found.course.provider:
            fields.append(("provider", "Provider", found.course.provider))
        if found.course.cost is not None:
            fields.append(("cost", "Cost", f"{found.course.cost:,.2f} {found.course.currency}"))
        if found.session is not None:
            fields.append(("session", "Session", found.session.starts_at.date().isoformat()))
        return {
            "fields": [{"key": k, "label": label, "value": v} for k, label, v in fields],
            "attachments": [],
        }

    def can_view(self, user: Any, subject_id: str) -> bool:
        found = requests.get_request(subject_id)
        return found is not None and may_view_request(user, found)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        requests.mark_approved(subject_id, request_id, by=user)

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        requests.mark_rejected(subject_id, request_id, comment, by=user)

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        requests.mark_cancelled(subject_id, request_id, by=user)


# --- the scan of a certificate -----------------------------------------------------------------


def can_read_certificate_file(user: Any, owner_type: str, owner_id: str) -> bool:
    if owner_type != certificates.ENTITY:
        return False
    found = certificates.get_certificate(owner_id)
    return found is not None and access.may_see(user, found.employee)


def can_attach_certificate_file(user: Any, owner_type: str, owner_id: str) -> bool:
    if owner_type != certificates.ENTITY:
        return False
    found = certificates.get_certificate(owner_id)
    return (
        found is not None
        and found.status != found.Status.VOID
        and access.manages(user, found.employee)
    )
