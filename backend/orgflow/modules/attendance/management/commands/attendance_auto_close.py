"""Close check-ins left open longer than the configured number of hours (the person did not check
out). The record stays without a check-out and is flagged incomplete; the person can check in
again. Safe to run repeatedly; runs hourly from a timer."""

from typing import Any

from django.core.management.base import BaseCommand

from orgflow.modules.attendance.interface import auto_close
from orgflow.modules.modules.interface import JobSkipped


class Command(BaseCommand):
    help = "Close attendance check-ins that were left open too long."

    def handle(self, *args: Any, **options: Any) -> None:
        result = auto_close()
        if isinstance(result, JobSkipped):
            self.stdout.write(f"Skipped: {result.reason}.")
            return
        self.stdout.write(f"Closed {result} open check-in(s).")
