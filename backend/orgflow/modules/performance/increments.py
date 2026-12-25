"""Salary increment proposals from a finished review.

Performance never changes a salary. It asks Payroll (through ``payroll.interface``) for a pending
salary change; a second person with ``payroll.salary.approve`` decides it there, exactly as for
any other salary change, and Payroll tells only the person who asked. The amounts are salary data:
only holders of ``performance.increment.propose`` over the employee see them, and the audit log
never records them.
"""

from collections.abc import Mapping
from typing import Any

from django.db import transaction

from orgflow.common import inputs
from orgflow.common.errors import Conflict, NotFound, PermissionDenied, StateInvalid
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.payroll.interface import propose_salary_increment, salary_change_statuses
from orgflow.modules.performance import policies, reviews
from orgflow.modules.performance.config import INCREMENTS, MODULE, PROPOSE, actor_of, error
from orgflow.modules.performance.models import IncrementProposal, Review

FIELDS = {"percent", "new_basic", "effective_from", "reason"}
SENSITIVE = ("percent", "new_basic")
ACTIVE = ("pending", "approved")


def may_see(user: Any, review: Review) -> bool:
    return policies.employee_id_of(user) != review.employee_id and resolve(
        user, PROPOSE
    ).contains_employee(review.employee)


def proposals_of(review: Review) -> list[IncrementProposal]:
    return list(
        IncrementProposal.objects.filter(review=review).select_related("proposed_by__employee")
    )


def statuses(rows: list[IncrementProposal]) -> dict[str, str]:
    return salary_change_statuses([r.salary_change_id for r in rows])


@requires_module(MODULE, INCREMENTS)
@transaction.atomic
def propose(review_id: Any, data: Mapping[str, Any], *, user: Any) -> IncrementProposal:
    review = reviews.get_review(review_id, lock=True)
    if review is None or not resolve(user, PROPOSE).contains_employee(review.employee):
        raise NotFound("Review not found.")
    if policies.employee_id_of(user) == review.employee_id:
        raise PermissionDenied("You cannot propose an increment for yourself.")
    unknown = set(data) - FIELDS
    if unknown:
        raise error(sorted(unknown)[0], "UNKNOWN", "This field is not accepted.")
    if review.status not in (
        Review.Status.READY,
        Review.Status.RELEASED,
        Review.Status.ACKNOWLEDGED,
    ):
        raise StateInvalid("An increment can be proposed once the review is complete.")
    existing = proposals_of(review)
    if any(s in ACTIVE for s in statuses(existing).values()):
        raise Conflict("An increment for this review is already waiting or approved.")
    percent = data.get("percent")
    new_basic = data.get("new_basic")
    effective = inputs.day(data.get("effective_from"), "effective_from", required=True)
    if effective is None:  # pragma: no cover - required=True raises first
        raise error("effective_from", "REQUIRED", "Give the date it starts.")
    reason = inputs.line(data, "reason", limit=300, required=True, label="A reason")
    actor = actor_of(user)
    change = propose_salary_increment(
        review.employee_id,
        percent=percent,
        new_basic=new_basic,
        effective_from=effective.isoformat(),
        reason=reason,
        user=user,
        actor=actor,
    )
    made = IncrementProposal.objects.create(
        review=review,
        employee=review.employee,
        proposed_by=user,
        percent=None if percent in (None, "") else percent,
        new_basic=None if new_basic in (None, "") else new_basic,
        effective_from=effective,
        reason=reason,
        salary_change_id=change.pk,
    )
    record(
        module=MODULE,
        action="increment.propose",
        entity_type="performance.increment",
        entity_id=made.pk,
        actor=actor,
        after={
            "review": str(review.pk),
            "employee": str(review.employee_id),
            "effective_from": effective.isoformat(),
            "salary_change": str(change.pk),
            "percent": made.percent,
            "new_basic": made.new_basic,
        },
        sensitive_fields=SENSITIVE,
        security=True,
    )
    return made
