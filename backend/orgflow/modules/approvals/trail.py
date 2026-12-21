"""The approval trail of a record as plain rows, for printed documents: who was asked at each
level, who decided, what and when. Read only; the engine's own tables are never changed."""

import datetime as dt
from dataclasses import dataclass
from typing import Any

from orgflow.modules.accounts.interface import user_labels
from orgflow.modules.approvals.models import ApprovalRequest, ApprovalStep
from orgflow.modules.approvals.services import latest_request_for
from orgflow.modules.people.interface import employees as find_employees


@dataclass(frozen=True)
class TrailRow:
    level: int
    level_name: str
    approver_name: str
    approver_title: str
    # approved | rejected | skipped | notice | waiting | not_needed
    decision: str
    decided_at: dt.datetime | None
    comment: str


def trail_of(subject_type: str, subject_id: Any) -> list[TrailRow]:
    """The steps of the latest approval request of a subject, in the order of the levels."""
    request: ApprovalRequest | None = latest_request_for(subject_type, subject_id)
    if request is None:
        return []
    steps: list[ApprovalStep] = list(request.steps.select_related("approver"))
    names = {int(x["order"]): str(x.get("name") or "") for x in request.workflow.get("levels", [])}
    user_ids = {s.approver_id for s in steps if s.approver_id is not None}
    labels = user_labels(user_ids)
    employee_ids = {
        s.approver.employee_id
        for s in steps
        if s.approver is not None and s.approver.employee_id is not None
    }
    jobs = {
        e.pk: e.job_title for e in find_employees(include_inactive=True).filter(pk__in=employee_ids)
    }
    rows: list[TrailRow] = []
    for s in steps:
        if s.decided_as == ApprovalStep.DecidedAs.NOTICE:
            decision = "notice"
        elif s.decision is not None:
            decision = str(s.decision)
        elif request.status not in ApprovalRequest.OPEN or s.level_order != request.current_level:
            decision = "not_needed"
        else:
            decision = "waiting"
        employee_id = s.approver.employee_id if s.approver is not None else None
        rows.append(
            TrailRow(
                level=s.level_order,
                level_name=names.get(s.level_order, ""),
                approver_name=labels.get(s.approver_id, "") if s.approver_id else "",
                approver_title=jobs.get(employee_id, "") if employee_id else "",
                decision=decision,
                decided_at=s.decided_at,
                comment=s.comment,
            )
        )
    return rows
