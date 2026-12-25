"""The recruitment demo data: three openings, applicants at every stage, interviews, scorecards and
an offer; written directly (no audit entries, notifications or jobs); idempotent."""

import pytest
from django.core.management import call_command

from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.notifications.models import Notification
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from orgflow.modules.recruitment.models import (
    Candidate,
    Interview,
    JobOpening,
    Offer,
    PositionRequest,
    Scorecard,
)
from tests.recr_world import RecruitWorld

pytestmark = pytest.mark.django_db


def zoje_like(rw: RecruitWorld) -> None:
    sales = org.create_department({"name": "Sales"})
    service = org.create_department({"name": "Technical Service"})
    org.create_department({"name": "IT"})
    org.create_branch({"name": "Chittagong Sales Office"})
    dhaka = org.create_branch({"name": "Dhaka Office"})
    people.create_employee(
        {
            "first_name": "Sohel",
            "last_name": "Rana",
            "job_title": "Service Engineer",
            "department_id": service.pk,
            "branch_id": dhaka.pk,
            "joined_on": "2026-06-01",
        }
    )
    people.create_employee(
        {
            "first_name": "Tanvir",
            "last_name": "Ahmed",
            "job_title": "Head of Sales Bangladesh",
            "department_id": sales.pk,
            "branch_id": dhaka.pk,
        }
    )


def test_the_demo_data_has_the_openings_candidates_and_a_hire_linked_to_an_employee(
    rw: RecruitWorld,
) -> None:
    zoje_like(rw)
    before = (AuditEntry.objects.count(), Notification.objects.count())
    call_command("seed_demo_recruitment")
    assert JobOpening.objects.count() == 3
    assert dict(JobOpening.objects.values_list("title", "status")) == {
        "Sales Executive, Chittagong": "published",
        "Service Engineer": "closed",
        "IT Support Officer": "draft",
    }
    published = JobOpening.objects.get(status="published")
    kinds = set(published.candidates.values_list("stage__kind", flat=True))
    assert {"applied", "screening", "interview", "offer", "rejected"} <= kinds
    assert published.show_salary and published.closing_date is not None
    assert Offer.objects.filter(candidate__opening=published).count() == 1
    hired = Candidate.objects.get(stage__kind="hired")
    assert hired.employee_id is not None
    assert PositionRequest.objects.get().status == "approved"
    assert (
        Interview.objects.count() == 2
        and Scorecard.objects.filter(submitted_at__isnull=False).count() == 2
    )
    # Nothing was written through the services: no audit entry, no notification.
    assert (AuditEntry.objects.count(), Notification.objects.count()) == before


def test_running_it_twice_adds_nothing(rw: RecruitWorld) -> None:
    zoje_like(rw)
    call_command("seed_demo_recruitment")
    count = (JobOpening.objects.count(), Candidate.objects.count())
    call_command("seed_demo_recruitment")
    assert (JobOpening.objects.count(), Candidate.objects.count()) == count


def test_the_history_adds_closed_openings_once(rw: RecruitWorld) -> None:
    zoje_like(rw)
    org.create_department({"name": "Finance & Accounts"})
    org.create_department({"name": "Spare Parts & Warehouse"})
    call_command("seed_demo_history_recruitment")
    first = JobOpening.objects.count()
    assert first >= 2 and not JobOpening.objects.exclude(status="closed").exists()
    # Their candidates all left the process recently enough to stay (inside the retention).
    assert Candidate.objects.filter(anonymized_at__isnull=False).count() == 0
    call_command("seed_demo_history_recruitment")
    assert JobOpening.objects.count() == first
