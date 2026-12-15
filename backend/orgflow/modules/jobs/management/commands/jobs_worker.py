"""Run the background job worker (``orgflow-worker.service``)."""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.modules.jobs.worker import Worker


class Command(BaseCommand):
    help = "Run the background job worker until stopped (SIGTERM finishes the running job first)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--poll", type=float, default=5.0, help="seconds between polls")
        parser.add_argument(
            "--stale-after", type=int, default=120, help="seconds without a heartbeat"
        )
        parser.add_argument(
            "--once",
            action="store_true",
            help="recover, schedule and run what is due, then exit (for checks and tests)",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        worker = Worker(
            poll_seconds=options["poll"], stale_after=dt.timedelta(seconds=options["stale_after"])
        )
        if options["once"]:
            worker.housekeeping()
            ran = worker.drain()
            self.stdout.write(f"Ran {ran} job(s).")
            return
        worker.install_signal_handlers()
        worker.run_forever()
