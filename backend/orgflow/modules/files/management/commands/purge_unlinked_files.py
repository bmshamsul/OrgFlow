"""Delete uploads that were never attached to a record (default: older than 24 hours)."""

from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.modules.files import services


class Command(BaseCommand):
    help = "Delete unlinked uploads older than the given number of hours."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--hours", type=int, default=services.PURGE_AFTER_HOURS)

    def handle(self, *args: Any, **options: Any) -> None:
        removed = services.purge_unlinked(older_than_hours=options["hours"])
        self.stdout.write(f"Removed {removed} unlinked file(s).")
