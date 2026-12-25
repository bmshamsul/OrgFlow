"""The performance demo data: a closed and an open cycle with reviews at every step, one person
waiting for a reviewer; written directly (no audit entries, notifications or jobs); idempotent."""

import pytest
from django.core.management import call_command

from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from orgflow.modules.performance.models import Review, ReviewCycle, ReviewSubmission
from tests.perf_world import PerfWorld

pytestmark = pytest.mark.django_db


def staff(pf: PerfWorld, count: int = 8) -> None:
    """More people who report to Alice and can sign in (the world has only two managed people)."""
    for n in range(count):
        person = people.create_employee(
            {
                "employee_code": f"S{n}",
                "first_name": f"Staff{n}",
                "department_id": pf.w.departments["Engineering"].pk,
                "branch_id": pf.w.branches["HQ"].pk,
                "manager_id": pf.emp("alice").pk,
            }
        )
        User.objects.create(
            email=f"staff{n}@example.invalid", password=hash_password("x" * 20), employee=person
        )


def test_the_demo_data_has_both_cycles_and_every_step(pf: PerfWorld) -> None:
    staff(pf)
    before = (AuditEntry.objects.count(), Notification.objects.count())
    call_command("seed_demo_performance")
    assert dict(ReviewCycle.objects.values_list("name", "status")) == {
        "Annual review 2025": "closed",
        "Mid-year review 2026": "open",
    }
    open_cycle = ReviewCycle.objects.get(status="open")
    seen = set(open_cycle.reviews.values_list("status", flat=True))
    assert seen >= {"self_review", "manager_review", "ready", "released", "acknowledged"}
    assert open_cycle.reviews.filter(manager__isnull=True).exists()  # waits for HR
    assert not Review.objects.filter(cycle__status="closed").exclude(status="acknowledged").exists()
    # a review's submissions match its status
    for review in Review.objects.filter(status="ready"):
        assert set(review.submissions.values_list("step", flat=True)) == {"self", "manager"}
    assert ReviewSubmission.objects.count() > 10
    assert (AuditEntry.objects.count(), Notification.objects.count()) == before


def test_the_seed_is_idempotent(pf: PerfWorld) -> None:
    call_command("seed_demo_performance")
    total = (ReviewCycle.objects.count(), Review.objects.count(), ReviewSubmission.objects.count())
    call_command("seed_demo_performance")
    assert (
        ReviewCycle.objects.count(),
        Review.objects.count(),
        ReviewSubmission.objects.count(),
    ) == total


def test_the_seeded_reviews_work_through_the_api(pf: PerfWorld) -> None:
    staff(pf)
    call_command("seed_demo_performance")
    mine = pf.client("dina").get("/api/v1/performance/reviews/mine").json()["results"]
    assert mine and all(r["employee"]["name"] == "Dina" for r in mine)
    listed = pf.client("bob").get("/api/v1/performance/reviews?status=ready").json()
    assert listed["count"] >= 1
