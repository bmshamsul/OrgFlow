"""Create three demo requisition types for ZOJE (development and test databases only): Spare parts
purchase (with an estimated amount), Demo machine for showroom and Training request.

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
        "Spare parts purchase",
        "purchase",
        "Order spare parts from the ZOJE head office or a local supplier.",
        True,
        [
            {"label": "Supplier", "type": "text", "required": True},
            {"label": "Part numbers and description", "type": "long_text", "required": True},
            {"label": "Quantity", "type": "number", "required": True},
            {
                "label": "How urgent?",
                "type": "single_choice",
                "options": [{"label": "Normal"}, {"label": "Urgent: a machine is down"}],
            },
        ],
    ),
    (
        "Demo machine for showroom",
        "equipment",
        "Ask for a demonstration machine for a showroom or a customer trial.",
        False,
        [
            {
                "label": "Machine",
                "type": "single_choice",
                "required": True,
                "options": [
                    {"label": "Single-needle lockstitch (direct drive)"},
                    {"label": "4-thread overlock"},
                    {"label": "Flatlock / interlock"},
                    {"label": "Bartack"},
                    {"label": "Buttonhole"},
                ],
            },
            {
                "label": "Showroom",
                "type": "single_choice",
                "required": True,
                "options": [{"label": "Dhaka showroom"}, {"label": "Chattogram showroom"}],
            },
            {"label": "Needed by", "type": "date", "required": True},
            {"label": "Why do you need it?", "type": "long_text", "required": True},
        ],
    ),
    (
        "Training request",
        "custom",
        "Ask to attend a course, a factory training or a supplier workshop.",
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
