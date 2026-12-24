# ruff: noqa: E501  (the announcement texts are data)
"""Demo history, announcements: about ten a year, published in the past, read and acknowledged by
most of the people they reached (development and test databases only).

Holiday notices, policy changes, training and office news, written by HR, the managing director,
the managers and finance. Old ones are archived, recent ones are still live. A reader record exists
for most people employed at the time and, when acknowledgement was asked, an acknowledgement for
nearly all of them. Idempotent: an announcement with the same title and date is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import ZONE, at, parse_day, require_dev, roll
from orgflow.modules.accounts.interface import User
from orgflow.modules.announcements.models import (
    Announcement,
    AnnouncementAcknowledgement,
    AnnouncementRead,
    AnnouncementTarget,
)
from orgflow.modules.organization.interface import Branch, Department

D = dt.date
HOLIDAY = "The Dhaka Office and the Chittagong Sales Office stay closed. Hand over urgent service calls to a colleague and lock the spare parts store before you leave."
# date, title, body, author e-mail, acknowledgement asked, pinned, audience ("org", "dept:<name>", "branch:<code>")
LIST = (
    (
        D(2024, 1, 8),
        "Welcome to 2024: office hours and holiday calendar",
        "The holiday calendar for 2024 is in Documents. Office hours stay 9:00 to 18:00, Sunday to Thursday.",
        "hr.head@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2024, 2, 19),
        "Office closed on 21 February",
        "International Mother Language Day. " + HOLIDAY,
        "hr.head@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2024, 3, 18),
        "Ramadan office hours",
        "During Ramadan the office runs from 9:00 to 16:00. Service calls continue as usual.",
        "hr.head@zoje.test",
        True,
        True,
        "org",
    ),
    (D(2024, 4, 4), "Eid-ul-Fitr holiday notice", HOLIDAY, "hr.head@zoje.test", True, False, "org"),
    (
        D(2024, 5, 13),
        "New product training for Sales",
        "The 4-thread overlock and the bartack machine are explained next week. Bring your customer questions.",
        "sales.head@zoje.test",
        False,
        False,
        "dept:Sales",
    ),
    (
        D(2024, 6, 10),
        "Eid-ul-Adha holiday notice",
        HOLIDAY,
        "hr.head@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2024, 7, 22),
        "Fire safety drill on Thursday",
        "We run a fire drill at 11:00. Use the stairs and gather at the front gate.",
        "hr.head@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2024, 9, 2),
        "Service team: new spare parts request process",
        "Spare parts for service visits are requested through a requisition. The warehouse fulfils it within two days.",
        "service.manager@zoje.test",
        False,
        False,
        "dept:Technical Service",
    ),
    (
        D(2024, 10, 14),
        "Annual stock count in the warehouse",
        "The warehouse is counted on Thursday and Friday. Do not collect parts on those days unless it is urgent.",
        "country.manager@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2024, 12, 9),
        "Victory Day and year-end schedule",
        "Victory Day is on 16 December. The year-end schedule and the January targets will follow.",
        "hr.head@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2025, 1, 6),
        "Welcome to 2025: targets and calendar",
        "Thank you for 2024. The 2025 targets are in the management review; your manager will share yours.",
        "md@zoje.test",
        False,
        True,
        "org",
    ),
    (
        D(2025, 2, 17),
        "Office closed on 21 February",
        "International Mother Language Day. " + HOLIDAY,
        "hr.head@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2025, 3, 24),
        "Eid-ul-Fitr holiday notice",
        HOLIDAY,
        "hr.head@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2025, 4, 7),
        "Chittagong: service desk opening",
        "The new service desk near the EPZ opens next Sunday. Customers can drop machines and parts there.",
        "ctg.manager@zoje.test",
        False,
        False,
        "branch:CTG",
    ),
    (
        D(2025, 5, 26),
        "New attendance rules: explaining late arrivals",
        "From June, a very late arrival or an early leave must be explained in OrgFlow before the end of the next month. Read the policy in Documents.",
        "hr.head@zoje.test",
        True,
        True,
        "org",
    ),
    (D(2025, 6, 2), "Eid-ul-Adha holiday notice", HOLIDAY, "hr.head@zoje.test", True, False, "org"),
    (
        D(2025, 8, 11),
        "Tea with the Managing Director",
        "Join the Managing Director for tea in the Dhaka Office on Thursday at 16:00. Ask anything.",
        "md@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2025, 9, 22),
        "Updated expense claim limits",
        "The daily meal limit and the courier receipt rule changed. See the categories in the expense claim form.",
        "finance.controller@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2025, 11, 17),
        "Dealer meet 2026: planning",
        "The dealer meet is planned for February. Sales and Service please send your ideas by the end of the month.",
        "sales.head@zoje.test",
        False,
        False,
        "dept:Sales",
    ),
    (
        D(2025, 12, 8),
        "Victory Day and year-end schedule",
        "Victory Day is on 16 December. The office closes at 14:00 on the last working day of the year.",
        "hr.head@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2026, 1, 5),
        "Welcome to 2026",
        "The 2026 holiday calendar is in Documents. Payroll runs on the first working days of each month.",
        "md@zoje.test",
        False,
        True,
        "org",
    ),
    (
        D(2026, 2, 16),
        "Office closed on 21 February",
        "International Mother Language Day. " + HOLIDAY,
        "hr.head@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2026, 3, 16),
        "Eid-ul-Fitr holiday notice",
        HOLIDAY,
        "hr.head@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2026, 4, 6),
        "Payslips are now in OrgFlow",
        "Your payslip appears under My payslips when payroll is published. Download it as a PDF.",
        "hr.head@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2026, 5, 18),
        "Eid-ul-Adha holiday notice",
        HOLIDAY,
        "hr.head@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2026, 7, 13),
        "Dhaka Office: second floor renovation",
        "The second floor is repainted over two weekends. Keep your desk clear on Thursday evening.",
        "hr.head@zoje.test",
        False,
        False,
        "branch:DHK",
    ),
    (
        D(2026, 9, 7),
        "Sign-in security: use a strong password",
        "Please change your password if you have not in the last 90 days. Two-step sign-in is available in your account page.",
        "it@zoje.test",
        True,
        False,
        "org",
    ),
    (
        D(2026, 10, 12),
        "Quarterly town hall",
        "The quarterly town hall is on Sunday at 11:00 in the Dhaka Office and online for Chittagong and China.",
        "md@zoje.test",
        False,
        False,
        "org",
    ),
    (
        D(2026, 11, 30),
        "Year-end holidays and Victory Day schedule",
        "Victory Day is on 16 December and Christmas Day on 25 December. See the calendar for the year-end schedule.",
        "hr.head@zoje.test",
        False,
        False,
        "org",
    ),
)


class Command(BaseCommand):
    help = "Create announcement history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_announcements")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        users = [
            u
            for u in User.objects.filter(employee__isnull=False).select_related(
                "employee", "employee__department", "employee__branch"
            )
            if u.employee is not None
        ]
        authors = {u.email: u for u in users}
        made = reads = acks = 0
        for day, title, body, email, ack, pinned, audience in LIST:
            if day < start or day > today or email not in authors:
                continue
            if Announcement.objects.filter(title=title, published_at__date=day).exists():
                continue
            author = authors[email]
            published = at(day, 9, 15)
            old = (today - day).days > 90
            targeted = audience != "org"
            reached = [
                u
                for u in users
                if u.employee is not None
                and u.employee.joined_on
                and u.employee.joined_on <= day
                and (u.employee.left_on is None or u.employee.left_on > day)
                and (not targeted or self._in(u, audience))
            ]
            with clock.frozen(published):
                announcement = Announcement.objects.create(
                    title=title,
                    body=body,
                    audience_kind="targeted" if targeted else "organization",
                    status="archived" if old else "published",
                    author=author,
                    author_employee=author.employee,
                    department=author.employee.department if author.employee else None,
                    branch=author.employee.branch if author.employee else None,
                    publish_at=published,
                    published_at=published,
                    expires_at=published + dt.timedelta(days=30 if old else 60),
                    archived_at=published + dt.timedelta(days=30) if old else None,
                    pinned=pinned and not old,
                    requires_acknowledgement=ack,
                    notified_count=len(reached),
                )
                if targeted:
                    kind, _, value = audience.partition(":")
                    row = (
                        Department.objects.filter(name=value).first()
                        if kind == "dept"
                        else Branch.objects.filter(code=value).first()
                    )
                    if row is not None:
                        AnnouncementTarget.objects.create(
                            announcement=announcement,
                            kind="department" if kind == "dept" else "branch",
                            target_id=row.pk,
                        )
            read_rows, ack_rows = [], []
            for user in reached:
                if roll(title, user.email, "read", modulo=100) >= 88:
                    continue
                seen = published + dt.timedelta(
                    hours=1 + roll(title, user.email, "when", modulo=60)
                )
                if seen > clock.now():
                    continue
                read_rows.append(
                    AnnouncementRead(
                        announcement=announcement, user=user, read_at=seen, created_at=seen
                    )
                )
                if ack and roll(title, user.email, "ack", modulo=100) < 92:
                    when = seen + dt.timedelta(
                        minutes=2 + roll(title, user.email, "ackm", modulo=600)
                    )
                    ack_rows.append(
                        AnnouncementAcknowledgement(
                            announcement=announcement,
                            user=user,
                            acknowledged_at=when,
                            created_at=when,
                        )
                    )
            AnnouncementRead.objects.bulk_create(read_rows)
            AnnouncementAcknowledgement.objects.bulk_create(ack_rows)
            made += 1
            reads += len(read_rows)
            acks += len(ack_rows)
        self.stdout.write(f"announcements: created {made}, reads {reads}, acknowledgements {acks}")

    @staticmethod
    def _in(user: Any, audience: str) -> bool:
        kind, _, value = audience.partition(":")
        if kind == "dept":
            return bool(user.employee.department and user.employee.department.name == value)
        return bool(user.employee.branch and user.employee.branch.code == value)
