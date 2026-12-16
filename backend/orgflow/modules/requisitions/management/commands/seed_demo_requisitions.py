"""Create three demo requisition types (development and test databases only): Purchase (with an
estimated amount), Equipment and Training request.

Runs only when no requisition type exists and never enables the module. The rows are written
directly (the services need the module enabled), so no audit entries are created for this
synthetic data. Requisitions themselves are made by the people testing.
"""

from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import fieldvalues
from orgflow.modules.requisitions.models import RequisitionType

TYPES: tuple[tuple[str, str, str, bool, list[dict[str, Any]]], ...] = (
    (
        "Purchase",
        "purchase",
        "Buy goods or services for the business.",
        True,
        [
            {"label": "Supplier", "type": "text", "required": True},
            {"label": "Quantity", "type": "number", "required": True},
            {
                "label": "Budget line",
                "type": "single_choice",
                "options": [{"label": "Operations"}, {"label": "Marketing"}, {"label": "IT"}],
            },
        ],
    ),
    (
        "Equipment",
        "equipment",
        "Ask for a laptop, phone or other equipment.",
        False,
        [
            {
                "label": "Item",
                "type": "single_choice",
                "required": True,
                "options": [{"label": "Laptop"}, {"label": "Phone"}, {"label": "Monitor"}],
            },
            {"label": "Why do you need it?", "type": "long_text", "required": True},
        ],
    ),
    (
        "Training request",
        "custom",
        "Ask to attend a course or conference.",
        True,
        [
            {"label": "Course", "type": "text", "required": True},
            {"label": "Provider", "type": "text"},
            {"label": "Start date", "type": "date", "required": True},
            {"label": "Online", "type": "yes_no"},
        ],
    ),
)


class Command(BaseCommand):
    help = "Create demo requisition types (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_requisitions runs only when ORGFLOW_ENV is development or test."
            )
        with transaction.atomic():
            if RequisitionType.objects.exists():
                self.stdout.write("Requisition types already exist; nothing created.")
                return
            for name, category, description, amount, fields in TYPES:
                RequisitionType.objects.create(
                    name=name,
                    category=category,
                    description=description,
                    amount_required=amount,
                    fields=fieldvalues.clean_definitions(
                        fields,
                        allowed=(
                            "text",
                            "long_text",
                            "number",
                            "decimal",
                            "date",
                            "single_choice",
                            "yes_no",
                        ),
                    ),
                )
        self.stdout.write(
            f"Created {len(TYPES)} requisition types (the module stays off until you enable it)."
        )
