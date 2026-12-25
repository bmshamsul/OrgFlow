"""How Recruitment plugs into the platform services and who may see what.

* ``manage`` (``recruitment.manage``): everything, salary figures included.
* ``interview`` (``recruitment.interview``): only the candidates of interviews the person is on,
  and the openings' hiring manager (an employee named on the opening) sees the candidates of that
  opening. Interviewers see their own scorecard; after they submitted it they see the other
  submitted ones of that interview.
"""

from collections.abc import Mapping
from typing import Any

from orgflow.common.shapes import file_brief
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.approvals.interface import LevelSpec, SubjectSummary, is_participant
from orgflow.modules.files.interface import links_of
from orgflow.modules.recruitment import candidates, positions
from orgflow.modules.recruitment.config import INTERVIEW, MANAGE, REQUEST, SUBJECT
from orgflow.modules.recruitment.models import Candidate, Interview, JobOpening, PositionRequest


def manages(user: Any) -> bool:
    return not resolve(user, MANAGE).empty


def interviews_rights(user: Any) -> bool:
    return not resolve(user, INTERVIEW).empty


def is_hiring_manager(user: Any, opening: JobOpening) -> bool:
    employee_id = getattr(user, "employee_id", None)
    return bool(
        employee_id and opening.hiring_manager_id == employee_id and interviews_rights(user)
    )


def is_interviewer(user: Any, candidate: Candidate) -> bool:
    return (
        interviews_rights(user)
        and Interview.objects.filter(
            candidate=candidate,
            status=Interview.Status.SCHEDULED,
            scorecards__interviewer=user,
        ).exists()
    )


def candidate_level(user: Any, candidate: Candidate) -> str | None:
    """``manage``, ``interview`` or ``None`` (the caller answers 404)."""
    if manages(user):
        return "manage"
    if candidate.anonymized_at is not None:
        return None
    if is_hiring_manager(user, candidate.opening) or is_interviewer(user, candidate):
        return "interview"
    return None


def visible_candidates(user: Any) -> Any:
    """The candidates the person may list: all for HR, else only those of their interviews and
    openings they hire for."""
    from django.db.models import Q

    queryset = candidates.candidates_of()
    if manages(user):
        return queryset
    if not interviews_rights(user):
        return queryset.none()
    q = Q(interviews__status=Interview.Status.SCHEDULED, interviews__scorecards__interviewer=user)
    employee_id = getattr(user, "employee_id", None)
    if employee_id:
        q |= Q(opening__hiring_manager_id=employee_id)
    return queryset.filter(q, anonymized_at__isnull=True).distinct()


def may_see_scorecards_of(user: Any, interview: Interview) -> str:
    """``all`` (HR, the hiring manager: submitted ones), ``own`` or ``others`` (an interviewer who
    submitted theirs sees the other submitted ones)."""
    if manages(user):
        return "all"
    if is_hiring_manager(user, interview.candidate.opening):
        return "submitted"
    mine = interview.scorecards.filter(interviewer=user).first()
    if mine is None:
        return "none"
    return "others" if mine.submitted_at is not None else "own"


def may_view_request(user: Any, found: PositionRequest) -> bool:
    if manages(user):
        return True
    if (
        getattr(user, "employee_id", None) == found.requester_id
        and not resolve(user, REQUEST).empty
    ):
        return True
    if resolve(user, REQUEST).contains_department(found.department_id):
        return True
    return is_participant(user, SUBJECT, found.pk)


def money_pair(low: Any, high: Any, currency: str) -> str:
    if low is None and high is None:
        return ""
    figures = " – ".join(f"{v:,.2f}" for v in (low, high) if v is not None)
    return f"{figures} {currency}".strip()


class PositionApprovalHandler:
    module = "recruitment"
    feature = "recruitment.positions"
    workflow_name = "Position request approval"
    approve_permission = "recruitment.position.approve"

    def default_levels(self) -> list[LevelSpec]:
        return [LevelSpec("line_manager", "", "Line manager")]

    def summary(self, subject_id: str) -> SubjectSummary:
        found = positions.get_request(subject_id)
        if found is None:
            return SubjectSummary("Position request")
        return SubjectSummary(
            f"Position request from {found.requester.full_name}",
            f"{found.title} ({found.headcount}), {found.department.name}",
        )

    def describe(self, subject_id: str, user: Any) -> Mapping[str, Any]:
        found = positions.get_request(subject_id)
        if found is None:
            return {"fields": [], "attachments": []}
        fields = [
            ("requester", "Requested by", found.requester.full_name),
            ("title", "Position", found.title),
            ("department", "Department", found.department.name),
            ("headcount", "Number of positions", str(found.headcount)),
            ("employment_type", "Employment type", found.employment_type.replace("_", " ")),
            ("reason", "Reason", found.reason),
        ]
        if found.wanted_start:
            fields.append(("wanted_start", "Wanted start", found.wanted_start.isoformat()))
        # The salary range is shown only to people who manage recruitment.
        if manages(user):
            pay = money_pair(found.salary_min, found.salary_max, found.currency)
            if pay:
                fields.append(("salary", "Salary range", pay))
        return {
            "fields": [{"key": k, "label": label, "value": v} for k, label, v in fields],
            "attachments": [],
        }

    def can_view(self, user: Any, subject_id: str) -> bool:
        found = positions.get_request(subject_id)
        return found is not None and may_view_request(user, found)

    def on_approved(self, subject_id: str, request_id: str, user: Any) -> None:
        positions.mark_approved(subject_id, request_id, by=user)

    def on_rejected(self, subject_id: str, request_id: str, comment: str, user: Any) -> None:
        positions.mark_rejected(subject_id, request_id, comment, by=user)

    def on_cancelled(self, subject_id: str, request_id: str, user: Any) -> None:
        positions.mark_cancelled(subject_id, request_id, by=user)


# --- the CV of a candidate ---------------------------------------------------------------------


def can_read_cv(user: Any, owner_type: str, owner_id: str) -> bool:
    found = candidates.get_candidate(owner_id)
    if found is None or owner_type != candidates.OWNER_TYPE:
        return False
    return candidate_level(user, found) is not None


def can_attach_cv(user: Any, owner_type: str, owner_id: str) -> bool:
    found = candidates.get_candidate(owner_id)
    return (
        found is not None
        and owner_type == candidates.OWNER_TYPE
        and found.anonymized_at is None
        and manages(user)
    )


def cv_files(candidate: Candidate) -> list[dict[str, Any]]:
    return [file_brief(f) for f in links_of(candidates.OWNER_TYPE, candidate.pk)]
