"""API bodies of Performance. Decimals are left as ``Decimal``: the views run them through
``plain`` so the JSON carries strings."""

from typing import Any

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.modules.interface import ensure_enabled
from orgflow.modules.performance import cycles, policies, reviews
from orgflow.modules.performance.config import (
    ACKNOWLEDGE,
    INCREMENTS,
    MANAGER,
    MODULE,
    SCALE,
    SELF,
    SIGNOFF,
    STEPS,
)
from orgflow.modules.performance.models import (
    IncrementProposal,
    Review,
    ReviewCycle,
    ReviewSubmission,
)

SCALE_BODY = [{"value": v, "label": label} for v, label in SCALE]


def person(employee: Any) -> dict[str, Any] | None:
    if employee is None:
        return None
    return {"id": str(employee.pk), "name": employee.full_name}


def cycle_body(cycle: ReviewCycle, counts: dict[str, int] | None = None) -> dict[str, Any]:
    return {
        "id": str(cycle.pk),
        "name": cycle.name,
        "period_start": cycle.period_start.isoformat(),
        "period_end": cycle.period_end.isoformat(),
        "self_due": cycle.self_due.isoformat(),
        "manager_due": cycle.manager_due.isoformat(),
        "signoff_due": cycle.signoff_due.isoformat() if cycle.signoff_due else None,
        "skip_level": cycle.skip_level,
        "scope": cycle.scope,
        "departments": [{"id": str(d.pk), "name": d.name} for d in cycle.departments.all()],
        "branches": [{"id": str(b.pk), "name": b.name} for b in cycle.branches.all()],
        "status": cycle.status,
        "opened_at": cycle.opened_at,
        "closed_at": cycle.closed_at,
        "competencies": [
            {"id": str(c.pk), "name": c.name, "description": c.description}
            for c in cycle.competencies.all()
        ],
        "scale": SCALE_BODY,
        "progress": counts or {},
        "review_count": sum((counts or {}).values()),
    }


def _waiting_on(review: Review) -> dict[str, Any] | None:
    status = review.status
    if status == Review.Status.SELF_REVIEW:
        return {"role": "employee", "person": person(review.employee)}
    if status == Review.Status.MANAGER_REVIEW:
        return {"role": "manager", "person": person(review.manager)}
    if status == Review.Status.SIGNOFF:
        return {"role": "signoff", "person": person(review.signoff_by)}
    if status == Review.Status.READY:
        return {"role": "hr", "person": None}
    if status == Review.Status.RELEASED:
        return {"role": "employee", "person": person(review.employee)}
    return None


def row_body(review: Review, found: policies.Rights) -> dict[str, Any]:
    due = cycles.due_of(review.cycle, review.status)
    return {
        "id": str(review.pk),
        "cycle": {
            "id": str(review.cycle_id),
            "name": review.cycle.name,
            "status": review.cycle.status,
        },
        "employee": {
            "id": str(review.employee_id),
            "name": review.employee_name,
            "job_title": review.job_title,
            "department": review.department_name,
        },
        "manager": person(review.manager),
        "signoff": person(review.signoff_by),
        "status": review.status,
        "status_label": Review.Status(review.status).label,
        "waiting_on": _waiting_on(review),
        "needs_reviewer": review.manager_id is None
        and review.status in (Review.Status.SELF_REVIEW, Review.Status.MANAGER_REVIEW),
        "due": due.isoformat() if due else None,
        "my_roles": found.roles,
        "released_at": review.released_at,
        "acknowledged_at": review.acknowledged_at,
    }


def submission_body(row: ReviewSubmission) -> dict[str, Any]:
    return {
        "step": row.step,
        "author_name": row.author_name,
        "submitted_at": row.created_at,
        "ratings": row.ratings,
        "overall_rating": row.overall_rating,
        "comments": row.comments,
        "goals": row.goals,
        "agree": row.agree,
    }


def _increments_on() -> bool:
    try:
        ensure_enabled(MODULE, INCREMENTS)
    except (ModuleDisabled, FeatureDisabled):
        return False
    return True


def detail_body(user: Any, review: Review, found: policies.Rights) -> dict[str, Any]:
    out = row_body(review, found)
    open_cycle = policies.cycle_is_open(review.cycle)
    steps = policies.visible_steps(review, found)
    submissions = sorted(
        (s for s in review.submissions.all() if s.step in steps), key=lambda s: STEPS.index(s.step)
    )
    submitted = {s.step for s in review.submissions.all()}
    mine: dict[str, Any] = {}
    writing = {
        SELF: found.employee and review.status == Review.Status.SELF_REVIEW and open_cycle,
        MANAGER: found.manager and review.status == Review.Status.MANAGER_REVIEW and open_cycle,
        SIGNOFF: found.signoff and review.status == Review.Status.SIGNOFF and open_cycle,
        ACKNOWLEDGE: found.employee and review.status == Review.Status.RELEASED,
    }
    for step in STEPS:
        if writing[step]:
            draft = reviews.draft_of(review, user, step)
            mine[step] = draft.data if draft is not None else None
    out.update(
        {
            "competencies": [
                {"id": str(c.pk), "name": c.name, "description": c.description}
                for c in review.cycle.competencies.all()
            ],
            "scale": SCALE_BODY,
            "cycle": {
                "id": str(review.cycle_id),
                "name": review.cycle.name,
                "status": review.cycle.status,
                "period_start": review.cycle.period_start.isoformat(),
                "period_end": review.cycle.period_end.isoformat(),
                "self_due": review.cycle.self_due.isoformat(),
                "manager_due": review.cycle.manager_due.isoformat(),
                "signoff_due": review.cycle.signoff_due.isoformat()
                if review.cycle.signoff_due
                else None,
                "skip_level": review.cycle.skip_level,
            },
            "content_visible": found.sees_content,
            "submitted_steps": sorted(submitted),
            "submissions": [submission_body(s) for s in submissions],
            "drafts": mine,
            "can": {
                "write_step": [step for step in STEPS if writing[step]],
                "set_reviewer": bool(
                    found.cycle_manager
                    and open_cycle
                    and review.status
                    in (
                        Review.Status.SELF_REVIEW,
                        Review.Status.MANAGER_REVIEW,
                        Review.Status.SIGNOFF,
                    )
                ),
                "release": bool(
                    found.cycle_manager and open_cycle and review.status == Review.Status.READY
                ),
                "propose_increment": bool(policies.may_propose(user, review) and _increments_on()),
            },
        }
    )
    return out


def increment_body(row: IncrementProposal, status: str | None) -> dict[str, Any]:
    return {
        "id": str(row.pk),
        "review_id": str(row.review_id),
        "percent": row.percent,
        "new_basic": row.new_basic,
        "effective_from": row.effective_from.isoformat(),
        "reason": row.reason,
        "proposed_by": row.proposed_by.employee.full_name
        if row.proposed_by.employee is not None
        else row.proposed_by.email,
        "proposed_at": row.created_at,
        "salary_change_id": str(row.salary_change_id),
        "status": status or "unknown",
    }
