"""Due-date reminders: the person a review waits for is told once per step."""

import uuid

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.interface import active_users_for_employees
from orgflow.modules.modules.interface import ensure_enabled
from orgflow.modules.organization.interface import organization_today
from orgflow.modules.performance import cycles, notices
from orgflow.modules.performance.config import CYCLES, MODULE
from orgflow.modules.performance.models import Review, ReviewCycle

LEAD_DAYS = 2
BATCH = 500


def send_due() -> int:
    """Returns how many reminders were sent. Does nothing (and remembers nothing) while the module
    or its cycles feature is off."""
    try:
        ensure_enabled(MODULE, CYCLES)
    except (ModuleDisabled, FeatureDisabled):
        return 0
    today = organization_today()
    waiting = (
        Review.objects.filter(
            cycle__status=ReviewCycle.Status.OPEN,
            status__in=[
                Review.Status.SELF_REVIEW,
                Review.Status.MANAGER_REVIEW,
                Review.Status.SIGNOFF,
            ],
        )
        .select_related("cycle", "employee")
        .order_by("id")
    )
    sent = 0
    last = None
    while True:
        batch = list(waiting.filter(id__gt=last)[:BATCH] if last else waiting[:BATCH])
        if not batch:
            return sent
        last = batch[-1].id
        due_rows = []
        for review in batch:
            due = cycles.due_of(review.cycle, review.status)
            if (
                due is not None
                and (due - today).days <= LEAD_DAYS
                and review.reminded_step != review.status
            ):
                due_rows.append((review, due))
        wanted = {w for w in (_responsible(review) for review, _ in due_rows) if w is not None}
        accounts = {u.employee_id: u for u in active_users_for_employees(wanted)}
        for review, due in due_rows:
            person = accounts.get(_responsible(review))
            if person is None:
                continue
            late = due < today
            notices.tell(
                [person.pk],
                review,
                kind="performance.reminder",
                title=(
                    f"A review is overdue: {review.employee_name}"
                    if late
                    else f"A review is due soon: {review.employee_name}"
                ),
                body=f"Due {due.isoformat()}.",
            )
            review.reminded_step = review.status
            review.save(update_fields=["reminded_step"])
            sent += 1


def _responsible(review: Review) -> uuid.UUID | None:
    if review.status == Review.Status.SELF_REVIEW:
        return review.employee_id
    if review.status == Review.Status.MANAGER_REVIEW:
        return review.manager_id
    return review.signoff_by_id
