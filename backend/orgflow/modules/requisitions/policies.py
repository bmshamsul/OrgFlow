"""How Requisitions plugs into the platform services: the approval subject handler and the file
access policy. Who may see a requisition is decided here."""

from collections.abc import Mapping
from typing import Any

from orgflow.common import fieldvalues
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.approvals.interface import LevelSpec, SubjectSummary, is_participant
from orgflow.modules.files.interface import links_of
from orgflow.modules.requisitions import services
from orgflow.modules.requisitions.models import Requisition

CREATE = "requisitions.request.create"
VIEW = "requisitions.request.view"
FULFIL = "requisitions.request.fulfil"


def may_view(user: Any, requisition: Requisition) -> bool:
    """The requester (with the create permission), holders of view or fulfil whose scope reaches
    the requester, and the people asked to decide it. A draft is the requester's alone."""
    mine = getattr(user, "employee_id", None) == requisition.requester_id
    if requisition.status == Requisition.Status.DRAFT:
        return mine and not resolve(user, CREATE).empty
    if mine and not resolve(user, CREATE).empty:
        return True
    if any(resolve(user, code).contains_employee(requisition.requester) for code in (VIEW, FULFIL)):
        return True
    return is_participant(user, services.SUBJECT, requisition.pk)


def money(requisition: Requisition) -> str:
    if requisition.amount is None:
        return ""
    return f"{requisition.amount:,.2f} {requisition.currency}".strip()


def value_rows(requisition: Requisition) -> list[dict[str, Any]]:
    kind = requisition.requisition_type
    rows = []
    for definition in kind.fields:
        stored = requisition.values.get(definition["key"])
        if stored is None:
            continue
        rows.append(
            {
                "key": definition["key"],
                "label": definition["label"],
                "value": fieldvalues.label_of(definition, stored),
            }
        )
    return rows


class RequisitionApprovalHandler:
    module = "requisitions"
    feature = "requisitions.requests"
    workflow_name = "Requisition approval"
    approve_permission = "requisitions.request.approve"

    def default_levels(self) -> list[LevelSpec]:
        return [LevelSpec("line_manager", "", "Line manager")]

    def summary(self, subject_id: str) -> SubjectSummary:
        found = services.get_requisition(subject_id)
        if found is None:
            return SubjectSummary("Requisition")
        amount = f", {money(found)}" if found.amount is not None else ""
        return SubjectSummary(
            f"Requisition from {found.requester.full_name}",
            f"{found.requisition_type.name}: {found.title}{amount}",
        )

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        found = services.get_requisition(subject_id)
        if found is None:
            return {"fields": [], "attachments": []}
        fields = [
            ("number", "Number", found.number),
            ("requester", "Requested by", found.requester.full_name),
            ("type", "Type", found.requisition_type.name),
            ("title", "Title", found.title),
        ]
        if found.description:
            fields.append(("description", "Description", found.description))
        if found.amount is not None:
            fields.append(("amount", "Estimated amount", money(found)))
        if found.needed_by:
            fields.append(("needed_by", "Needed by", found.needed_by.isoformat()))
        fields.extend((r["key"], r["label"], r["value"]) for r in value_rows(found))
        return {
            "fields": [{"key": k, "label": label, "value": v} for k, label, v in fields],
            "attachments": [
                {"id": f.pk, "name": f.original_name, "size": f.size}
                for f in links_of(services.SUBJECT, found.pk)
            ],
        }

    def can_view(self, user: Any, subject_id: str) -> bool:
        found = services.get_requisition(subject_id)
        return found is not None and may_view(user, found)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        services.mark_approved(subject_id, request_id, by=user)

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        services.mark_rejected(subject_id, request_id, comment, by=user)

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        services.mark_cancelled(subject_id, request_id, by=user)


def can_read_attachment(user: Any, owner_type: str, owner_id: str) -> bool:
    found = services.get_requisition(owner_id)
    if found is None or owner_type != services.SUBJECT:
        return False
    return may_view(user, found)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    found = services.get_requisition(owner_id)
    return (
        found is not None
        and owner_type == services.SUBJECT
        and getattr(user, "employee_id", None) == found.requester_id
        and found.status in ("draft", "submitted")
    )
