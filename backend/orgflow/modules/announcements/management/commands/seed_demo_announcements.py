"""Create demo announcements for ZOJE (development and test databases only): a pinned
organization-wide Eid closure notice that asks for acknowledgement (written by the HR & Admin
Manager), a Chittagong Sales Office notice (by its manager), a scheduled new product training
announcement for Sales (by the International Sales Director, who holds the Department Head level
and so may publish it) and a draft, with some people having read
and acknowledged.

Rows are written directly (the services need the module enabled), so no audit entries or
notifications are created for this synthetic data. People are found by name; one who does not
exist is skipped. Runs only when no announcement exists. Dates are relative to the day it runs.
"""

import datetime as dt
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.accounts.interface import User
from orgflow.modules.announcements.models import (
    Announcement,
    AnnouncementAcknowledgement,
    AnnouncementRead,
    AnnouncementTarget,
)
from orgflow.modules.announcements.services import notify_published_demo
from orgflow.modules.organization.interface import Branch, Department
from orgflow.modules.people.interface import employees


def _user(first: str, last: str) -> Any:
    found = employees().filter(first_name=first, last_name=last).first()
    return (
        User.objects.filter(employee_id=found.pk).select_related("employee").first()
        if found
        else None
    )


def _make(author: Any, **fields: Any) -> Announcement | None:
    if author is None:
        return None
    employee = author.employee
    return Announcement.objects.create(
        author=author,
        author_employee=employee,
        department=employee.department if employee else None,
        branch=employee.branch if employee else None,
        **fields,
    )


class Command(BaseCommand):
    help = "Create demo announcements (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_announcements runs only when ORGFLOW_ENV is development or test."
            )
        if Announcement.objects.exists():
            self.stdout.write("Announcements already exist; nothing changed.")
            return
        with transaction.atomic():
            made = self._seed()
        self.stdout.write(f"Created {made} announcements (Announcements stays off until enabled).")

    def _seed(self) -> int:
        now = clock.now()
        hr_head = _user("Arif", "Hossain")
        ctg_manager = _user("Mahbub", "Alam")
        sales_head = _user("Haoran", "Lin")  # Department Head of Sales: holds the publish right
        count = 0
        first = _make(
            hr_head,
            title="Office closed for the Eid holidays",
            body=(
                "The Dhaka Office and the Chittagong Sales Office are closed from the first to "
                "the fourth day of Eid.\n\nBefore you leave:\n"
                "- Hand over urgent service calls to a colleague\n"
                "- Lock the spare parts store and hand in the keys\n"
                "- Submit pending leave requests\n\n"
                "Please acknowledge that you have read this."
            ),
            status=Announcement.Status.PUBLISHED,
            publish_at=now - dt.timedelta(days=2),
            published_at=now - dt.timedelta(days=2),
            expires_at=now + dt.timedelta(days=30),
            pinned=True,
            requires_acknowledgement=True,
        )
        if first is not None:
            count += 1
            for who, ack in (
                (_user("Mitu", "Das"), True),
                (_user("Shirin", "Akter"), False),
                (_user("Mahbub", "Alam"), True),
            ):
                if who is not None:
                    AnnouncementRead.objects.create(
                        announcement=first, user=who, read_at=now - dt.timedelta(days=1)
                    )
                    if ack:
                        AnnouncementAcknowledgement.objects.create(
                            announcement=first,
                            user=who,
                            acknowledged_at=now - dt.timedelta(hours=20),
                        )
        branch = Branch.objects.filter(code="CTG").first()
        second = _make(
            ctg_manager,
            title="Chittagong Sales Office: showroom fit-out on Thursday",
            body=(
                "Contractors fit out the new demo showroom on Thursday from 10:00.\n\n"
                "- Park on the side road\n- Keep the demo machines covered"
            ),
            status=Announcement.Status.PUBLISHED,
            audience_kind=Announcement.Audience.TARGETED,
            publish_at=now - dt.timedelta(days=1),
            published_at=now - dt.timedelta(days=1),
        )
        if second is not None and branch is not None:
            count += 1
            AnnouncementTarget.objects.create(
                announcement=second, kind=AnnouncementTarget.Kind.BRANCH, target_id=branch.pk
            )
        sales = Department.objects.filter(name="Sales").first()
        third = _make(
            sales_head,
            title="New product training for Sales",
            body=(
                "The new 4-thread overlock and the bartack machine are explained next week. "
                "Bring your customer questions."
            ),
            status=Announcement.Status.SCHEDULED,
            audience_kind=Announcement.Audience.TARGETED,
            publish_at=now + dt.timedelta(days=2),
        )
        if third is not None and sales is not None:
            count += 1
            AnnouncementTarget.objects.create(
                announcement=third, kind=AnnouncementTarget.Kind.DEPARTMENT, target_id=sales.pk
            )
        draft = _make(
            hr_head,
            title="New leave application steps",
            body="Draft: how to apply for leave from the phone.",
            status=Announcement.Status.DRAFT,
        )
        if draft is not None:
            count += 1
        # Published demo announcements reach the bell like a real publish does.
        for ann in (first, second, third):
            if ann is not None and ann.status == Announcement.Status.PUBLISHED:
                notify_published_demo(ann)
        return count
