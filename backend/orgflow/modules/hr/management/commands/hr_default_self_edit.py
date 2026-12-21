"""Let employees change their emergency contact and present address themselves (idempotent).

Safe in every environment: it only turns "the employee can change this" on for four fields that
exist, and never turns anything off.
"""

from typing import Any

from django.core.management.base import BaseCommand
from django.db import transaction

from orgflow.modules.hr import config


class Command(BaseCommand):
    help = "Turn on employee self-edit for the emergency contact fields and the present address."

    def handle(self, *args: Any, **options: Any) -> None:
        with transaction.atomic():
            changed = config.default_self_edit()
        if changed:
            self.stdout.write("Employees can now change: " + ", ".join(changed) + ".")
        else:
            self.stdout.write("Nothing to change.")
