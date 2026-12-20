"""Create demo HR data: document types, a default onboarding template and a few profile values
(development and test databases only).

Runs only when no HR document type, template or value exists and never enables the module:
enabling HR is a choice the person testing makes. The rows are written directly (the HR services
need the module enabled), so no audit entries are created for this synthetic data.
"""

from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.modules.hr import config
from orgflow.modules.hr.models import (
    HrDocumentType,
    HrField,
    HrFieldValue,
    OnboardingTaskTemplate,
    OnboardingTemplate,
)
from orgflow.modules.people.interface import employees

DOCUMENT_TYPES = (
    # name, private, requires expiry
    ("National ID copy", True, False),
    ("Certificate", False, False),
    ("Contract", True, True),
)
TASKS = (
    # title, description, assignee rule, days after the start
    ("Prepare laptop and accounts", "Equipment, email and system access.", "hr", 0),
    ("Welcome and introduce the team", "First-day meeting with the team.", "line_manager", 1),
    ("Complete your profile", "Check your personal details and emergency contact.", "employee", 3),
    ("Collect signed contract and ID copy", "Add them under Documents.", "hr", 7),
    ("30-day check-in", "How is it going? Agree goals for the next quarter.", "line_manager", 30),
)
GENDERS = ("female", "male")
TYPES = ("permanent", "permanent", "contract", "probation")


class Command(BaseCommand):
    help = "Create demo HR document types, an onboarding template and profile values."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_hr runs only when ORGFLOW_ENV is development or test.")
        if (
            HrDocumentType.objects.exists()
            or OnboardingTemplate.objects.exists()
            or HrFieldValue.objects.exists()
        ):
            raise CommandError("HR demo data already exists.")
        with transaction.atomic():
            for name, private, expiry in DOCUMENT_TYPES:
                HrDocumentType.objects.create(name=name, private=private, requires_expiry=expiry)
            config.default_self_edit()
            template = OnboardingTemplate.objects.create(name="New employee", is_default=True)
            OnboardingTaskTemplate.objects.bulk_create(
                [
                    OnboardingTaskTemplate(
                        template=template,
                        order=index * 10,
                        title=title,
                        description=description,
                        assignee_rule=rule,
                        due_offset_days=offset,
                    )
                    for index, (title, description, rule, offset) in enumerate(TASKS, start=1)
                ]
            )
            by_key = {f.key: f for f in HrField.objects.filter(is_system=True)}
            filled = 0
            for index, person in enumerate(
                employees().select_related("branch").order_by("employee_code")
            ):
                branch = person.branch
                country = branch.country if branch and branch.country else "BD"
                city = branch.city if branch and branch.city else "Dhaka"
                for key, value in (
                    ("gender", GENDERS[index % 2]),
                    ("nationality", country),
                    ("employment_type", TYPES[index % len(TYPES)]),
                    ("present_address", f"House {index + 1}, Road {index + 3}, {city}"),
                ):
                    HrFieldValue.objects.create(employee=person, field=by_key[key], value=value)
                    filled += 1
        self.stdout.write(
            f"Created {len(DOCUMENT_TYPES)} document types, 1 onboarding template "
            f"and {filled} profile values."
        )
