"""Create demo calendar events for ZOJE (development and test databases only): organization
events for the next month (the monthly management review with the China head office), a weekly Sales
Bangladesh meeting on the Sales calendar with invitations, planned service visits on the Technical
Service calendar and a personal customer visit for the head of Sales.

Rows are written directly (the services need the module enabled), so no audit entries or
notifications are created. People and departments are found by name; one that does not exist is
skipped. Runs only when no event exists. Dates are relative to the day it runs.
"""

import datetime as dt
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.accounts.interface import User
from orgflow.modules.calendar import services
from orgflow.modules.calendar.models import Calendar, Event, Invitation
from orgflow.modules.organization.interface import Department
from orgflow.modules.people.interface import employees

SALES_TEAM = (
    ("Mitu", "Das"),
    ("Shakil", "Mahmud"),
    ("Nusrat", "Jahan"),
    ("Mahbub", "Alam"),
    ("Shirin", "Akter"),
    ("Haoran", "Lin"),
)


def _user(first: str, last: str) -> Any:
    found = employees().filter(first_name=first, last_name=last).first()
    return User.objects.filter(employee_id=found.pk).first() if found else None


def _local(day: dt.date, hour: int, minute: int = 0) -> dt.datetime:
    return dt.datetime.combine(day, dt.time(hour, minute), tzinfo=services.zone()).astimezone(
        dt.UTC
    )


class Command(BaseCommand):
    help = "Create demo calendar events (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_calendar runs only when ORGFLOW_ENV is development or test."
            )
        if Event.objects.exists():
            self.stdout.write("Events already exist; nothing changed.")
            return
        with transaction.atomic():
            made = self._seed()
        self.stdout.write(f"Created {made} events (Calendar stays off until enabled).")

    def _seed(self) -> int:
        today = clock.now().astimezone(services.zone()).date()
        hr_head = _user("Arif", "Hossain")
        country_manager = _user("Iftekhar", "Rahman")
        service_head = _user("Rezaul", "Karim")
        sales_head = _user("Tanvir", "Ahmed")
        fallback = hr_head or sales_head or User.objects.order_by("created_at").first()
        if fallback is None:
            raise CommandError("There is no user yet: run seed_demo_company first.")
        organization = services.calendar_of(Calendar.Kind.ORGANIZATION)
        made = 0
        monday = today + dt.timedelta(days=(7 - today.weekday()) % 7 or 7)
        for title, offset, hour, length, recurrence, location, host in (
            (
                "Monthly management review with China",
                3,
                11,
                90,
                Event.Recurrence.MONTHLY,
                "Video call, Dhaka Office meeting room 1",
                country_manager,
            ),
            (
                "Dealer training day",
                9,
                10,
                360,
                Event.Recurrence.NONE,
                "Dhaka Office, training room",
                sales_head,
            ),
            ("Quarter-end accounts close", 20, 9, 480, Event.Recurrence.NONE, "", hr_head),
        ):
            day = today + dt.timedelta(days=offset)
            Event.objects.create(
                calendar=organization,
                title=title,
                location=location,
                start=_local(day, hour),
                end=_local(day, hour) + dt.timedelta(minutes=length),
                organizer=host or hr_head or fallback,
                recurrence=recurrence,
                reminder_minutes=60,
            )
            made += 1
        sales = Department.objects.filter(name="Sales").first()
        if sales is not None and sales_head is not None:
            calendar = services.calendar_of(Calendar.Kind.DEPARTMENT, department_id=sales.pk)
            meeting = Event.objects.create(
                calendar=calendar,
                title="Sales Bangladesh weekly meeting",
                description="Pipeline, blockers and next week's visits.",
                location="Dhaka Office, meeting room 2",
                start=_local(monday, 10),
                end=_local(monday, 10, 30),
                organizer=sales_head,
                recurrence=Event.Recurrence.WEEKLY,
                reminder_minutes=15,
            )
            made += 1
            answers = (
                Invitation.Response.ACCEPTED,
                Invitation.Response.ACCEPTED,
                Invitation.Response.TENTATIVE,
                Invitation.Response.PENDING,
                Invitation.Response.DECLINED,
                Invitation.Response.PENDING,
            )
            for (first, last), response in zip(SALES_TEAM, answers, strict=False):
                user = _user(first, last)
                if user is not None:
                    Invitation.objects.create(
                        event=meeting,
                        invitee=user,
                        response=response,
                        responded_at=None
                        if response == Invitation.Response.PENDING
                        else clock.now(),
                    )
        if sales_head is not None:
            personal = services.calendar_of(Calendar.Kind.PERSONAL, owner=sales_head)
            day = today + dt.timedelta(days=3)
            Event.objects.create(
                calendar=personal,
                title="Customer visit: Gazipur Apparels",
                location="Gazipur",
                start=_local(day, 11),
                end=_local(day, 12, 30),
                organizer=sales_head,
                reminder_minutes=30,
            )
            made += 1
        technical = Department.objects.filter(name="Technical Service").first()
        if technical is not None and service_head is not None:
            service_calendar = services.calendar_of(
                Calendar.Kind.DEPARTMENT, department_id=technical.pk
            )
            for title, offset, place in (
                ("Service visit: Narayanganj Garments", 4, "Narayanganj"),
                ("Service visit: Savar Knitwear", 6, "Savar"),
            ):
                day = today + dt.timedelta(days=offset)
                Event.objects.create(
                    calendar=service_calendar,
                    title=title,
                    location=place,
                    start=_local(day, 10),
                    end=_local(day, 13),
                    organizer=service_head,
                    reminder_minutes=60,
                )
                made += 1
        return made
