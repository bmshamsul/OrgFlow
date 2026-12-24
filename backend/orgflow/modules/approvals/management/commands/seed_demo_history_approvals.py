"""Demo history, approvals: a check of the inbox after the history was loaded (development and test
databases only). Changes nothing: it prints how many requests are open and how old the oldest is,
so a request that was left undecided in the past shows up."""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser
from django.db.models import Count

from orgflow.common import clock
from orgflow.common.demohistory import require_dev
from orgflow.modules.approvals.models import ApprovalRequest


class Command(BaseCommand):
    help = "Report the open approval requests (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_approvals")
        open_ = ApprovalRequest.objects.filter(status__in=ApprovalRequest.OPEN)
        by_type = dict(open_.values_list("subject_type").annotate(n=Count("id")))
        oldest = open_.order_by("created_at").first()
        age = (clock.now() - oldest.created_at) // dt.timedelta(days=1) if oldest else 0
        self.stdout.write(
            f"approvals: {open_.count()} open {by_type or ''}; oldest {age} days; "
            f"decided {ApprovalRequest.objects.exclude(status__in=ApprovalRequest.OPEN).count()}"
        )
