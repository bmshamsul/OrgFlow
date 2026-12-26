"""The training demo data: courses, held and upcoming sessions, certificates that run out and
that ran out, a full session with a waiting list, three requests; written directly (no audit
entries, notifications, calendar events or jobs); idempotent; and the data works through the API."""

import datetime as dt
from typing import Any

import pytest
from django.core.management import call_command

from orgflow.modules.accounts.models import User
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.calendar.models import Event
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from orgflow.modules.training import reminders
from orgflow.modules.training.models import (
    Certificate,
    Course,
    Enrolment,
    Session,
    TrainingRequest,
)
from tests.leave_world import NOW
from tests.train_world import TrainWorld, V

pytestmark = pytest.mark.django_db


def staff(tw: TrainWorld, count: int = 6) -> None:
    for n in range(count):
        person = people.create_employee(
            {
                "employee_code": f"S{n}",
                "first_name": f"Staff{n}",
                "department_id": tw.w.departments["Engineering"].pk,
                "branch_id": tw.w.branches["HQ"].pk,
                "manager_id": tw.emp("alice").pk,
            }
        )
        User.objects.create(
            email=f"staff{n}@example.invalid", password=hash_password("x" * 20), employee=person
        )


def test_the_demo_data_covers_every_state(tw: TrainWorld) -> None:
    staff(tw)
    before = (AuditEntry.objects.count(), Notification.objects.count(), Event.objects.count())
    call_command("seed_demo_training")
    assert Course.objects.filter(is_active=False).count() == 1
    assert Course.objects.filter(is_active=True).count() == 5
    assert set(Session.objects.values_list("status", flat=True)) == {
        "completed",
        "scheduled",
        "cancelled",
    }
    full = Session.objects.exclude(capacity=None).filter(enrolments__status="waitlisted").distinct()
    assert full.count() == 1
    assert set(Enrolment.objects.values_list("status", flat=True)) == {"enrolled", "waitlisted"}
    assert {"completed", "not_completed", ""} <= set(
        Enrolment.objects.values_list("outcome", flat=True)
    )
    today = NOW.date()
    soon = Certificate.objects.filter(
        status="valid", expires_on__gte=today, expires_on__lte=today + dt.timedelta(days=30)
    )
    assert soon.exists()
    assert Certificate.objects.filter(status="expired").exists()
    assert set(TrainingRequest.objects.values_list("status", flat=True)) == {
        "approved",
        "rejected",
        "submitted",
    }
    assert Enrolment.objects.filter(events__isnull=True).count() == 0
    assert (
        AuditEntry.objects.count(),
        Notification.objects.count(),
        Event.objects.count(),
    ) == before


def test_the_seed_is_idempotent(tw: TrainWorld) -> None:
    staff(tw)
    call_command("seed_demo_training")
    total = (
        Course.objects.count(),
        Session.objects.count(),
        Enrolment.objects.count(),
        Certificate.objects.count(),
    )
    call_command("seed_demo_training")
    assert total == (
        Course.objects.count(),
        Session.objects.count(),
        Enrolment.objects.count(),
        Certificate.objects.count(),
    )


def test_it_does_nothing_with_too_few_people(tw: TrainWorld) -> None:
    call_command("seed_demo_training")  # five people with an account in the world
    assert not Course.objects.exists()


def test_the_seeded_data_works_through_the_api_and_the_jobs(tw: TrainWorld) -> None:
    staff(tw)
    call_command("seed_demo_training")
    bob = tw.client("bob")
    assert bob.get(f"{V}training/courses").json()["count"] == 6
    assert bob.get(f"{V}training/certificates?scope=all&expiring=true").json()["count"] >= 1
    report = bob.get(f"{V}training/reports/summary?from=2029-06-01&to=2031-12-31").json()
    assert report["totals"]["completed"] > 0 and report["certificates"]["expired_count"] >= 1
    mine = tw.client("alice").get(f"{V}training/enrolments?when=upcoming").json()
    assert mine["count"] >= 1
    # the session tomorrow sends its reminders; the expiring certificates are warned about
    assert reminders.send_session_reminders() >= 4
    assert reminders.check_certificates() >= 1
    assert reminders.send_session_reminders() == 0


def _training_rights(email: str) -> set[str]:
    from orgflow.modules.accounts.models import RolePermission

    return set(
        RolePermission.objects.filter(
            role__assignments__user__email=email, permission__code__startswith="training."
        ).values_list("permission__code", flat=True)
    )


def test_the_demo_company_has_training_and_its_levels_can_be_added_later(tmp_path: Any) -> None:
    from io import StringIO

    from orgflow.modules.accounts.models import Role, RolePermission, UserRole

    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    assert Course.objects.filter(is_active=True).count() == 5 and Certificate.objects.exists()
    head = "hr.head@zoje.test"
    assert _training_rights(head) == {
        "training.catalogue.manage",
        "training.enrolment.manage",
        "training.report.view",
    }
    assert _training_rights("md@zoje.test") == {"training.report.view"}  # as a line manager
    assert _training_rights("admin@zoje.test") == set()  # the Administrator holds none
    # an older demo database without the training grants
    RolePermission.objects.filter(permission__code__startswith="training.").delete()
    assert _training_rights(head) == set()
    out = StringIO()
    call_command("seed_demo_access_levels", prefix="training.", stdout=out)
    assert _training_rights(head) == {
        "training.catalogue.manage",
        "training.enrolment.manage",
        "training.report.view",
    }
    again = StringIO()
    call_command("seed_demo_access_levels", prefix="training.", stdout=again)
    assert again.getvalue().strip() == "Added 0 grants and 0 level assignments."
    assert Role.objects.filter(name="HR Officer").exists() and UserRole.objects.exists()
