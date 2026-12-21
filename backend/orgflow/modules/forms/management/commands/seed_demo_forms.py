"""Create two demo forms (development and test databases only): an IT support request that goes
to approval and a Service visit report that does not.

Runs only when no form exists and never enables the module. The rows are written directly (the
services need the module enabled), so no audit entries are created for this synthetic data.
"""

from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import fieldvalues
from orgflow.modules.accounts.interface import User
from orgflow.modules.forms.models import Form

FORMS: tuple[tuple[str, str, bool, list[dict[str, Any]]], ...] = (
    (
        "IT support request",
        "Report a problem or ask IT for help. Your manager approves it.",
        True,
        [
            {"label": "What is wrong?", "type": "text", "required": True, "key": "subject"},
            {
                "label": "Category",
                "type": "single_choice",
                "required": True,
                "options": [
                    {"label": "Laptop"},
                    {"label": "Network"},
                    {"label": "Software"},
                    {"label": "Account or access"},
                ],
            },
            {"label": "Details", "type": "long_text"},
            {"label": "Urgent", "type": "yes_no"},
            {"label": "Screenshot", "type": "file"},
        ],
    ),
    (
        "Service visit report",
        "Record what was done at a customer's factory.",
        False,
        [
            {"label": "Customer", "type": "text", "required": True, "key": "customer"},
            {"label": "Machine model", "type": "text"},
            {
                "label": "Visit type",
                "type": "single_choice",
                "required": True,
                "options": [
                    {"label": "Installation"},
                    {"label": "Repair"},
                    {"label": "Preventive maintenance"},
                    {"label": "Training"},
                ],
            },
            {"label": "Work done", "type": "long_text", "required": True, "key": "work_done"},
            {"label": "Parts used", "type": "long_text"},
            {"label": "Customer confirmed the work", "type": "yes_no"},
            {"label": "Next visit", "type": "date"},
        ],
    ),
)


class Command(BaseCommand):
    help = "Create demo forms (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_forms runs only when ORGFLOW_ENV is development or test.")
        owner = User.objects.order_by("created_at").first()
        if owner is None:
            raise CommandError("Create a user first.")
        with transaction.atomic():
            if Form.objects.exists():
                self.stdout.write("Forms already exist; nothing created.")
                return
            for name, description, approval, fields in FORMS:
                Form.objects.create(
                    name=name,
                    description=description,
                    requires_approval=approval,
                    fields=fieldvalues.clean_definitions(
                        fields, allowed=tuple(fieldvalues.ALL_TYPES)
                    ),
                    created_by=owner,
                )
        self.stdout.write(f"Created {len(FORMS)} forms (the module stays off until you enable it).")
