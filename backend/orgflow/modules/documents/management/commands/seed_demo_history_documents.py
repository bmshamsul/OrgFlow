"""Demo history, documents: a few company documents per quarter, some with a second version
(development and test databases only).

Policies, price lists, manuals and office notes are added to the folders that already exist,
as small generated PDFs stored through the files service. Idempotent: a document with the same
title in the
same folder is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.db import transaction

from orgflow.common import clock
from orgflow.common.demohistory import ZONE, at, fake_pdf, parse_day, require_dev
from orgflow.modules.accounts.interface import User, an_owner
from orgflow.modules.documents.models import Document, DocumentVersion, Folder
from orgflow.modules.files import interface as files

D = dt.date
# date, folder, title, uploader e-mail, (date of the second version, note) or None
LIST = (
    (D(2024, 1, 10), "Company policies", "Holiday calendar 2024", "hr.head@zoje.test", None),
    (
        D(2024, 2, 20),
        "Leave and attendance",
        "Leave policy",
        "hr.head@zoje.test",
        (D(2025, 1, 12), "Updated carry-forward rule"),
    ),
    (
        D(2024, 3, 12),
        "Price lists",
        "Price list Q1 2024",
        "sales.head@zoje.test",
        (D(2024, 4, 3), "New prices from April"),
    ),
    (
        D(2024, 5, 6),
        "Technical service manuals",
        "Overlock machine service manual",
        "service.manager@zoje.test",
        None,
    ),
    (
        D(2024, 7, 15),
        "HR",
        "Employee handbook",
        "hr.head@zoje.test",
        (D(2025, 6, 2), "Added the attendance explanation rules"),
    ),
    (
        D(2024, 9, 9),
        "Chittagong Sales Office",
        "Showroom layout plan",
        "ctg.manager@zoje.test",
        None,
    ),
    (D(2024, 11, 18), "Price lists", "Price list Q4 2024", "sales.head@zoje.test", None),
    (D(2025, 1, 8), "Company policies", "Holiday calendar 2025", "hr.head@zoje.test", None),
    (
        D(2025, 3, 17),
        "Technical service manuals",
        "Bartack machine service manual",
        "service.manager@zoje.test",
        None,
    ),
    (
        D(2025, 5, 12),
        "Leave and attendance",
        "Attendance rules 2025",
        "hr.head@zoje.test",
        (D(2025, 6, 2), "Explanation deadline added"),
    ),
    (D(2025, 8, 4), "Price lists", "Price list Q3 2025", "sales.head@zoje.test", None),
    (D(2025, 10, 20), "HR", "Onboarding guide", "hr.head@zoje.test", None),
    (D(2026, 1, 7), "Company policies", "Holiday calendar 2026", "hr.head@zoje.test", None),
    (
        D(2026, 3, 9),
        "Technical service manuals",
        "Flatlock machine service manual",
        "service.manager@zoje.test",
        None,
    ),
    (
        D(2026, 5, 11),
        "Price lists",
        "Price list Q2 2026",
        "sales.head@zoje.test",
        (D(2026, 6, 1), "Eid season discounts"),
    ),
    (
        D(2026, 8, 17),
        "Chittagong Sales Office",
        "Service desk procedure",
        "ctg.manager@zoje.test",
        None,
    ),
    (
        D(2026, 10, 19),
        "Company policies",
        "Expense and advance policy",
        "finance.controller@zoje.test",
        None,
    ),
)


class Command(BaseCommand):
    help = "Create document history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_documents")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        owner = an_owner()
        users = {u.email: u for u in User.objects.all()}
        folders = {f.name: f for f in Folder.objects.all()}
        made = versions = 0
        for day, folder_name, title, email, again in LIST:
            folder = folders.get(folder_name)
            if folder is None or day < start or day > today:
                continue
            if Document.objects.filter(folder=folder, title=title).exists():
                continue
            by = users.get(email) or folder.owner
            with transaction.atomic(), clock.frozen(at(day, 11)):
                document = Document.objects.create(folder=folder, title=title, created_by=by)
                self._version(document, 1, "First version", by, owner, title)
            made += 1
            versions += 1
            if again and again[0] <= today:
                with transaction.atomic(), clock.frozen(at(again[0], 15)):
                    self._version(document, 2, again[1], by, owner, title)
                    document.current_number = 2
                    document.save(update_fields=["current_number"])
                versions += 1
        self.stdout.write(f"documents: created {made}, versions {versions}")

    @staticmethod
    def _version(
        document: Document, number: int, note: str, by: Any, fallback: Any, title: str
    ) -> None:
        content = fake_pdf(title, (f"Version {number}", note, "Demo document: fictional content."))
        name = f"{title.lower().replace(' ', '-')}-v{number}.pdf"
        uploader = fallback  # the Owner holds Manage on every folder, which linking a file needs
        stored = files.upload(
            user=uploader, purpose="documents.file", filename=name, content=content
        )
        version = DocumentVersion.objects.create(
            document=document, number=number, file_id=stored.pk, note=note, uploaded_by=uploader
        )
        files.link(
            stored.pk,
            user=uploader,
            owner_module="documents",
            owner_type="documents.version",
            owner_id=version.pk,
            purpose="documents.file",
        )
