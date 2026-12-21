"""Create demo folders for ZOJE (development and test databases only): Company policies
(everyone may view), HR (tied to the HR & Admin department), Sales (tied to Sales, with a
confidential Price lists folder inside), Technical service manuals (tied to Technical Service) and
Chittagong Sales Office (open to that branch).

Rows are written directly (the services need the module enabled), so no audit entries are created.
No documents are made: upload some to try versions and downloads. People and departments are found
by name; one that does not exist is skipped. Runs only when no folder exists.
"""

from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.modules.accounts.interface import User
from orgflow.modules.documents.models import Folder, FolderAccess
from orgflow.modules.organization.interface import Branch, Department
from orgflow.modules.people.interface import employees


def _user(first: str, last: str) -> Any:
    found = employees().filter(first_name=first, last_name=last).first()
    return User.objects.filter(employee_id=found.pk).first() if found else None


class Command(BaseCommand):
    help = "Create demo folders (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_documents runs only when ORGFLOW_ENV is development or test."
            )
        if Folder.objects.exists():
            self.stdout.write("Folders already exist; nothing changed.")
            return
        with transaction.atomic():
            made = self._seed()
        self.stdout.write(f"Created {made} folders (Documents stays off until enabled).")

    def _seed(self) -> int:
        hr_head = _user("Arif", "Hossain")
        # The Sales folder belongs to the Department Head of Sales (holds the folder create right).
        sales_head = _user("Haoran", "Lin")
        ctg_manager = _user("Mahbub", "Alam")
        fallback = hr_head or sales_head or User.objects.order_by("created_at").first()
        if fallback is None:
            raise CommandError("There is no user yet: run seed_demo_company first.")
        made = 0
        policies = Folder.objects.create(
            name="Company policies", owner=hr_head or fallback, access_mode=Folder.Mode.OWN
        )
        FolderAccess.objects.create(
            folder=policies, subject_kind=FolderAccess.Kind.EVERYONE, level=FolderAccess.Level.VIEW
        )
        Folder.objects.create(
            name="Leave and attendance", parent=policies, owner=hr_head or fallback
        )
        made += 2
        hr = Department.objects.filter(name="HR & Admin").first()
        Folder.objects.create(
            name="HR", owner=hr_head or fallback, department=hr, access_mode=Folder.Mode.OWN
        )
        made += 1
        service = Department.objects.filter(name="Technical Service").first()
        service_head = _user("Rezaul", "Karim")
        Folder.objects.create(
            name="Technical service manuals",
            owner=service_head or fallback,
            department=service,
            access_mode=Folder.Mode.OWN,
        )
        made += 1
        sales = Department.objects.filter(name="Sales").first()
        sales_folder = Folder.objects.create(
            name="Sales",
            owner=sales_head or fallback,
            department=sales,
            access_mode=Folder.Mode.OWN,
        )
        Folder.objects.create(
            name="Price lists",
            parent=sales_folder,
            owner=sales_head or fallback,
            is_confidential=True,
        )
        made += 2
        branch = Branch.objects.filter(code="CTG").first()
        ctg = Folder.objects.create(
            name="Chittagong Sales Office",
            owner=ctg_manager or fallback,
            access_mode=Folder.Mode.OWN,
        )
        if branch is not None:
            FolderAccess.objects.create(
                folder=ctg,
                subject_kind=FolderAccess.Kind.BRANCH,
                subject_id=branch.pk,
                level=FolderAccess.Level.EDIT,
            )
        made += 1
        return made
