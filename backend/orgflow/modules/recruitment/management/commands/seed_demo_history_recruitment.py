"""Demo history, recruitment: closed openings of the past year with a few candidates each
(development and test databases only). Candidates were rejected, withdrew or were hired, all well
inside the retention period. Idempotent: an opening with the same title is skipped; it writes no
audit entries, notifications or jobs (the coordinator switches them off)."""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import pick, require_dev, roll
from orgflow.modules.organization.interface import branches, departments
from orgflow.modules.recruitment import candidates, openings
from orgflow.modules.recruitment.models import JobOpening

PAST = (
    ("Accounts Officer", "Finance & Accounts", 300),
    ("Storekeeper", "Spare Parts & Warehouse", 240),
    ("Sales Coordinator", "Sales", 190),
    ("Service Coordinator", "Technical Service", 130),
)
FIRST = ("Anika", "Bashir", "Cynthia", "Dipu", "Eshita", "Faisal", "Gulshan", "Hasan")
LAST = ("Ahmed", "Begum", "Chowdhury", "Das", "Hossain", "Khan", "Rahman", "Sarker")


class Command(BaseCommand):
    help = "Create recruitment history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_recruitment")
        names = {d.name: d for d in departments()}
        office = next(iter(branches()), None)
        if office is None:
            return
        added = 0
        for title, department, days in PAST:
            if department not in names or JobOpening.objects.filter(title=title).exists():
                continue
            opening = openings.build(
                {
                    "title": title,
                    "department_id": names[department].pk,
                    "branch_id": office.pk,
                    "headcount": 1,
                    "description": f"{title} for the ZOJE {department} team.",
                    "closing_date": clock.now().date() - dt.timedelta(days=days - 30),
                },
                user=None,
            )
            opening.status = "closed"
            opening.published_at = clock.now() - dt.timedelta(days=days)
            opening.save()
            for index in range(3 + roll(title, modulo=3)):
                first = pick(FIRST, title, index, "f")
                last = pick(LAST, title, index, "l")
                person = {
                    "name": f"{first} {last}",
                    "email": f"{first}.{last}.{index}@example.test".lower(),
                    "phone": "",
                    "cover_note": "",
                }
                made = candidates.build(opening, person, source="careers_page", consent=True)
                applied = clock.now() - dt.timedelta(days=days - index)
                rejected = opening.stages.filter(kind="rejected").first()
                if rejected is None:
                    continue
                made.stage = rejected
                made.created_at = applied
                made.closed_at = applied + dt.timedelta(days=10)
                made.rejection_reason = pick(
                    ("Position filled", "Salary expectation too high", "Did not attend"),
                    title,
                    index,
                )
                made.withdrawn = roll(title, index, "w", modulo=4) == 0
                made.save()
            added += 1
        self.stdout.write(f"Added {added} closed openings.")
