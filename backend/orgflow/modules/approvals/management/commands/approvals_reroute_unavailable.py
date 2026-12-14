"""Move open approval steps from approvers who are on leave today to the next available person
up their reporting line (chain of command). Safe to run repeatedly; runs hourly from a timer."""

from typing import Any

from django.core.management.base import BaseCommand

from orgflow.modules.approvals import services


class Command(BaseCommand):
    help = "Re-route open approval steps whose approver is on approved leave today."

    def handle(self, *args: Any, **options: Any) -> None:
        moved = services.reroute_unavailable()
        self.stdout.write(f"Re-routed {moved} request(s).")
