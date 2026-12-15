"""Report the state of the job queue; exit status 1 when something needs attention.

Run by ``deploy/bin/orgflow-check`` every hour (maintenance-guide.md section 2)."""

from typing import Any

from django.core.management.base import BaseCommand

from orgflow.modules.jobs.services import health


class Command(BaseCommand):
    help = "Print queued, running and failed job counts and exit non-zero when something is wrong."

    def handle(self, *args: Any, **options: Any) -> None:
        report = health()
        self.stdout.write(
            f"queued {report['queued']}, running {report['running']}, "
            f"failed in 24 h {report['failed_24h']}"
        )
        for problem in report["problems"]:
            self.stdout.write(f"WARN job queue: {problem}")
        if report["problems"]:
            raise SystemExit(1)
