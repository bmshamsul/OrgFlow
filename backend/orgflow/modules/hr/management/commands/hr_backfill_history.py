"""Give every employee without one a "joined" history entry (idempotent).

Run after HR is enabled on an installation that already has employees created while HR was off.
"""

from typing import Any

from django.core.management.base import BaseCommand
from django.db import transaction

from orgflow.modules.hr.history import backfill_joined


class Command(BaseCommand):
    help = "Create the missing 'joined' employment history entries."

    def handle(self, *args: Any, **options: Any) -> None:
        with transaction.atomic():
            created = backfill_joined()
        self.stdout.write(f"Created {created} 'joined' entr{'y' if created == 1 else 'ies'}.")
