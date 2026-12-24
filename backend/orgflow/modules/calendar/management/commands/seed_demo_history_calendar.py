"""Demo history, calendar: monthly meetings and a few yearly events since the start date, with
invitations answered (development and test databases only).

Every month has the management review with China, a Sales Bangladesh review, a service team
briefing and a finance close meeting. Quarters have a town hall, the year a safety drill and a
dealer day. Invited people (the people with accounts who were employed at the time) mostly accepted.
Idempotent: an event with the same title and start is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import (
    ZONE,
    at,
    days_between,
    is_working_day,
    month_end,
    month_starts,
    parse_day,
    require_dev,
    roll,
)
from orgflow.modules.accounts.interface import User
from orgflow.modules.calendar import services
from orgflow.modules.calendar.models import Calendar, Event, Invitation
from orgflow.modules.organization.interface import Department

# title, organizer e-mail, calendar ("org" or a department name), nth working day of the month,
# hour, minutes, location, invitees (e-mails; empty means the department)
MONTHLY = (
    (
        "Monthly management review with China",
        "country.manager@zoje.test",
        "org",
        3,
        11,
        90,
        "Video call, Dhaka Office meeting room 1",
        (
            "md@zoje.test",
            "sales.head@zoje.test",
            "finance@zoje.test",
            "service.manager@zoje.test",
            "hr.head@zoje.test",
        ),
    ),
    (
        "Sales Bangladesh monthly review",
        "sales.head@zoje.test",
        "Sales",
        5,
        10,
        60,
        "Dhaka Office, meeting room 2",
        ("dhaka.sales@zoje.test", "ctg.manager@zoje.test", "ctg.sales@zoje.test"),
    ),
    (
        "Service team briefing",
        "service.manager@zoje.test",
        "Technical Service",
        6,
        9,
        45,
        "Dhaka Office, service bay",
        ("service.engineer@zoje.test", "warehouse@zoje.test", "store@zoje.test"),
    ),
    (
        "Month-end accounts close",
        "finance@zoje.test",
        "Finance & Accounts",
        14,
        15,
        60,
        "Dhaka Office, finance room",
        ("accounts@zoje.test", "finance.controller@zoje.test"),
    ),
)
YEARLY = (
    (3, "Dealer training day", "sales.head@zoje.test", "Dhaka Office, training room", 360),
    (7, "Fire safety drill", "hr.head@zoje.test", "Dhaka Office, front gate", 45),
    (10, "Annual stock count", "warehouse@zoje.test", "Dhaka Office, warehouse", 480),
)
QUARTERLY = ("Quarterly town hall", "md@zoje.test", "Dhaka Office, ground floor and online", 90)
EVERYONE = ("chairman@zoje.test",)


def _nth_working_day(first: dt.date, n: int) -> dt.date:
    days = [d for d in days_between(first, month_end(first)) if is_working_day(d)]
    return days[min(n, len(days)) - 1]


class Command(BaseCommand):
    help = "Create calendar history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_calendar")
        start = parse_day(options["from_date"], "--from")
        now = clock.now()
        today = now.astimezone(ZONE).date()
        users = {u.email: u for u in User.objects.select_related("employee")}
        organization = services.calendar_of(Calendar.Kind.ORGANIZATION)
        departments = {d.name: d for d in Department.objects.all()}
        made = invites = 0
        everyone = [u for u in users.values() if u.employee and u.employee.job_title]
        for first in month_starts(start, today):
            for title, organizer, where, nth, hour, minutes, place, emails in MONTHLY:
                day = _nth_working_day(first, nth)
                made_here, invited = self._event(
                    title,
                    organizer,
                    where,
                    day,
                    hour,
                    minutes,
                    place,
                    [users[e] for e in emails if e in users],
                    users,
                    organization,
                    departments,
                    now,
                )
                made += made_here
                invites += invited
            for month, title, organizer, place, minutes in YEARLY:
                if first.month == month:
                    day = _nth_working_day(first, 8)
                    a, b = self._event(
                        title,
                        organizer,
                        "org",
                        day,
                        10,
                        minutes,
                        place,
                        everyone,
                        users,
                        organization,
                        departments,
                        now,
                    )
                    made += a
                    invites += b
            if first.month in (1, 4, 7, 10):
                title, organizer, place, minutes = QUARTERLY
                day = _nth_working_day(first, 10)
                a, b = self._event(
                    title,
                    organizer,
                    "org",
                    day,
                    11,
                    minutes,
                    place,
                    everyone,
                    users,
                    organization,
                    departments,
                    now,
                )
                made += a
                invites += b
        self.stdout.write(f"calendar: events {made}, invitations {invites}")

    def _event(
        self,
        title: str,
        organizer: str,
        where: str,
        day: dt.date,
        hour: int,
        minutes: int,
        place: str,
        invitees: list[User],
        users: dict[str, User],
        organization: Calendar,
        departments: dict[str, Department],
        now: dt.datetime,
    ) -> tuple[int, int]:
        host = users.get(organizer)
        if host is None or day >= now.astimezone(ZONE).date():
            return 0, 0
        begin = at(day, hour)
        if Event.objects.filter(title=title, start=begin).exists():
            return 0, 0
        calendar = organization
        if where != "org" and where in departments:
            calendar = services.calendar_of(
                Calendar.Kind.DEPARTMENT, department_id=departments[where].pk
            )
        with clock.frozen(begin - dt.timedelta(days=7)):
            event = Event.objects.create(
                calendar=calendar,
                title=title,
                description="Agenda is shared in the meeting invitation.",
                location=place,
                start=begin,
                end=begin + dt.timedelta(minutes=minutes),
                organizer=host,
                reminder_minutes=60,
            )
        rows = []
        for user in invitees:
            if user.pk == host.pk or not user.employee:
                continue
            e = user.employee
            if (e.joined_on and e.joined_on > day) or (e.left_on and e.left_on < day):
                continue
            roll_answer = roll(title, day, user.email, modulo=100)
            answer = (
                "accepted"
                if roll_answer < 78
                else "tentative"
                if roll_answer < 86
                else "declined"
                if roll_answer < 94
                else "pending"
            )
            stamp = (
                begin
                - dt.timedelta(days=6)
                + dt.timedelta(hours=1 + roll(title, day, user.email, "t", modulo=90))
            )
            rows.append(
                Invitation(
                    event=event,
                    invitee=user,
                    response=answer,
                    responded_at=None if answer == "pending" else stamp,
                    created_at=begin - dt.timedelta(days=7),
                )
            )
        Invitation.objects.bulk_create(rows)
        return 1, len(rows)
