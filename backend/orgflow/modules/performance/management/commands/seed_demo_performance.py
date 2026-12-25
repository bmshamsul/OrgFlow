"""Create demo performance reviews for ZOJE (development and test databases only).

Two cycles: "Annual review 2025", closed, every review acknowledged; and "Mid-year review 2026",
open, with reviews at every step (waiting for the self review, for the manager, complete, released,
acknowledged) and one person with no line manager who waits for HR to choose a reviewer. Idempotent:
it does nothing when a cycle exists. The rows are written directly, so no audit entries,
notifications or jobs are made, and the module stays off until you enable it.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand
from django.db import transaction

from orgflow.common import clock
from orgflow.common.demohistory import require_dev
from orgflow.modules.accounts.interface import User, an_owner
from orgflow.modules.organization.interface import organization_today
from orgflow.modules.people.interface import Employee
from orgflow.modules.performance.config import DEFAULT_COMPETENCIES
from orgflow.modules.performance.models import (
    Competency,
    Review,
    ReviewCycle,
    ReviewSubmission,
)

COMMENTS = (
    "Reliable and calm under pressure.",
    "Takes ownership and finishes what is started.",
    "Good with customers; needs to document more.",
    "Strong technical skills; could share them more with the team.",
)
STATUSES = ("self_review", "manager_review", "ready", "released", "acknowledged")
STEPS_DONE = {
    "self_review": (),
    "manager_review": ("self",),
    "ready": ("self", "manager"),
    "released": ("self", "manager"),
    "acknowledged": ("self", "manager", "acknowledge"),
}


def _cycle(name: str, start: dt.date, end: dt.date, due: dt.date, status: str) -> ReviewCycle:
    cycle = ReviewCycle.objects.create(
        name=name,
        period_start=start,
        period_end=end,
        self_due=due,
        manager_due=due + dt.timedelta(days=14),
        status=status,
        opened_at=clock.now() - dt.timedelta(days=60),
        closed_at=clock.now() - dt.timedelta(days=20) if status == "closed" else None,
    )
    Competency.objects.bulk_create(
        [Competency(cycle=cycle, name=n, order=i) for i, n in enumerate(DEFAULT_COMPETENCIES)]
    )
    return cycle


def _ratings(cycle: ReviewCycle, base: int, comment: str) -> list[dict[str, Any]]:
    return [
        {
            "competency_id": str(c.pk),
            "name": c.name,
            "rating": max(1, min(5, base + (i % 2) - (i % 3 == 0))),
            "comment": comment if i == 0 else "",
        }
        for i, c in enumerate(cycle.competencies.all())
    ]


def _submit(
    review: Review, step: str, author: User | None, name: str, index: int, at: dt.datetime
) -> None:
    row = ReviewSubmission.objects.create(
        review=review,
        step=step,
        author=author,
        author_name=name,
        ratings=_ratings(review.cycle, 3 if step == "self" else 4, COMMENTS[index % 4])
        if step in ("self", "manager")
        else [],
        overall_rating=4 if step == "manager" else None,
        comments="Thank you." if step == "acknowledge" else COMMENTS[(index + 1) % 4],
        goals="Learn the new machine range and mentor a newcomer." if step == "self" else "",
        agree=True if step == "acknowledge" else None,
    )
    ReviewSubmission.objects.filter(pk=row.pk).update(created_at=at, updated_at=at)


def _review(cycle: ReviewCycle, person: Employee, status: str, index: int) -> Review:
    manager = person.manager if person.manager and person.manager.status == "active" else None
    made = Review.objects.create(
        cycle=cycle,
        employee=person,
        employee_name=person.full_name,
        job_title=person.job_title,
        department_name=person.department.name if person.department is not None else "",
        manager=manager,
        status=status,
        released_at=clock.now() - dt.timedelta(days=5)
        if status in ("released", "acknowledged")
        else None,
        acknowledged_at=clock.now() - dt.timedelta(days=2) if status == "acknowledged" else None,
    )
    mine = User.objects.filter(employee=person).first()
    boss = User.objects.filter(employee=manager).first() if manager else None
    for n, step in enumerate(STEPS_DONE[status]):
        at = clock.now() - dt.timedelta(days=30 - 5 * n)
        if step == "manager":
            _submit(made, step, boss, manager.full_name if manager else "HR", index, at)
        else:
            _submit(made, step, mine, person.full_name, index, at)
    return made


class Command(BaseCommand):
    help = "Create demo performance reviews (development and test only)."

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_performance")
        if ReviewCycle.objects.exists():
            self.stdout.write("Performance reviews exist already; nothing to do.")
            return
        people = list(
            Employee.objects.select_related("manager", "department")
            .filter(status="active", user__is_active=True)
            .order_by("employee_code")
        )
        if not people:
            self.stdout.write("No employees with an account; nothing to do.")
            return
        today = organization_today()
        with transaction.atomic():
            last = _cycle(
                "Annual review 2025",
                dt.date(today.year - 1, 1, 1),
                dt.date(today.year - 1, 12, 31),
                today - dt.timedelta(days=80),
                "closed",
            )
            reported = [p for p in people if p.manager_id][:6]
            for index, person in enumerate(reported):
                _review(last, person, "acknowledged", index)
            now_cycle = _cycle(
                "Mid-year review 2026",
                dt.date(today.year, 1, 1),
                dt.date(today.year, 6, 30),
                today + dt.timedelta(days=10),
                "open",
            )
            managed = [p for p in people if p.manager is not None and p.manager.status == "active"]
            for index, person in enumerate(managed[:10]):
                _review(now_cycle, person, STATUSES[index % len(STATUSES)], index)
            lonely = next((p for p in people if not p.manager_id), None)
            if lonely is not None:
                _review(now_cycle, lonely, "self_review", 0)
        owner = an_owner()
        count = Review.objects.count()
        self.stdout.write(
            f"Created 2 review cycles with {count} reviews"
            + (f" (Owner {owner.email} can release them)." if owner else ".")
        )
