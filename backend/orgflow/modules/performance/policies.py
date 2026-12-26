"""Who may see what of a review.

* the employee: their own review; the manager's and sign-off's content only after release;
* the assigned reviewers (manager, manager's manager): everything submitted, from the start;
* ``performance.review.view_all`` in scope: everything submitted (never one's own review in that
  capacity: the person rules above apply to it);
* ``performance.cycle.manage``: the status of every review to run the cycle, never the content.

Anyone else gets 404, as does a stranger asking for any review.
"""

from dataclasses import dataclass
from typing import Any

from django.db.models import Q, QuerySet

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.performance.config import (
    ACKNOWLEDGE,
    MANAGE,
    MANAGER,
    PROPOSE,
    SELF,
    SIGNOFF,
    VIEW_ALL,
)
from orgflow.modules.performance.models import Review, ReviewCycle


def employee_id_of(user: Any) -> Any:
    return getattr(user, "employee_id", None)


def manages(user: Any) -> bool:
    return not resolve(user, MANAGE).empty


@dataclass(frozen=True)
class Rights:
    employee: bool
    manager: bool
    signoff: bool
    hr: bool
    cycle_manager: bool

    @property
    def involved(self) -> bool:
        return self.employee or self.manager or self.signoff or self.hr or self.cycle_manager

    @property
    def sees_content(self) -> bool:
        return self.employee or self.manager or self.signoff or self.hr

    @property
    def roles(self) -> list[str]:
        return [
            name
            for name, held in (
                ("employee", self.employee),
                ("manager", self.manager),
                ("signoff", self.signoff),
                ("hr", self.hr),
                ("cycle_manager", self.cycle_manager),
            )
            if held
        ]


def rights(user: Any, review: Review) -> Rights:
    me = employee_id_of(user)
    own = me is not None and me == review.employee_id
    return Rights(
        employee=own,
        manager=not own and me is not None and me == review.manager_id,
        signoff=not own and me is not None and me == review.signoff_by_id,
        hr=not own and resolve(user, VIEW_ALL).contains_employee(review.employee),
        cycle_manager=not own and manages(user),
    )


def visible_steps(review: Review, found: Rights) -> set[str]:
    """The submitted steps whose content this person may read."""
    if found.manager or found.signoff or found.hr:
        return {SELF, MANAGER, SIGNOFF, ACKNOWLEDGE}
    if found.employee:
        steps = {SELF, ACKNOWLEDGE}
        if review.status in (Review.Status.RELEASED, Review.Status.ACKNOWLEDGED):
            steps |= {MANAGER, SIGNOFF}
        return steps
    return set()


def may_propose(user: Any, review: Review) -> bool:
    """Holds the increment right over this employee, which is not oneself, and the review is
    complete (the feature switch is checked by the callers that need it)."""
    if employee_id_of(user) == review.employee_id:
        return False
    if review.status not in (
        Review.Status.READY,
        Review.Status.RELEASED,
        Review.Status.ACKNOWLEDGED,
    ):
        return False
    return resolve(user, PROPOSE).contains_employee(review.employee)


def reviews_for(user: Any) -> QuerySet[Review]:
    """Every review the person may open at all (own, as reviewer, view_all or cycle manager)."""
    queryset = Review.objects.select_related("cycle", "employee", "manager", "signoff_by")
    if manages(user):
        return queryset
    me = employee_id_of(user)
    q = Q(pk__in=[])
    if me is not None:
        q |= Q(employee_id=me) | Q(manager_id=me) | Q(signoff_by_id=me)
    reach = resolve(user, VIEW_ALL)
    if reach.all:
        return queryset
    if not reach.empty:
        q |= reach.employee_q("employee__")
    return queryset.filter(q)


def cycle_is_open(cycle: ReviewCycle) -> bool:
    return cycle.status == ReviewCycle.Status.OPEN
