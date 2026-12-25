"""Load realistic demo history (development and test databases only).

Adds months of synthetic activity on top of the ZOJE demo company, from ``--from`` (default
2024-01-01) up to today: people who joined and left, attendance, leave, finalized payroll runs with
payslips, claims and advances, quotations and invoices with payments, requisitions, tasks,
announcements, messages, meetings, documents and form submissions.

It runs one ``seed_demo_history_<section>`` command per area, in order. Each is idempotent (it
checks what exists), so running this twice adds nothing. History is written through the
normal services
with the clock pinned to the event date, so created and decided times are in the past. Audit
entries, notifications and background jobs that those services would create are switched off for the
run; a single audit entry records that the history was loaded. ``--dry-run`` runs everything inside
a transaction that is rolled back and prints the counts it would have added.
"""

import sys
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import Any

from django.core.management import call_command, get_commands
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.common.demohistory import DEFAULT_FROM, parse_day, require_dev
from orgflow.modules.audit.interface import SYSTEM_ACTOR, record

SECTIONS = (
    "seed_demo_history_people",
    "seed_demo_history_hr",
    "seed_demo_history_leave",
    "seed_demo_history_attendance",
    "seed_demo_history_payroll",
    "seed_demo_history_finance",
    "seed_demo_history_offboarding",
    "seed_demo_history_sales",
    "seed_demo_history_requisitions",
    "seed_demo_history_tasks",
    "seed_demo_history_projects",
    "seed_demo_history_announcements",
    "seed_demo_history_messaging",
    "seed_demo_history_calendar",
    "seed_demo_history_documents",
    "seed_demo_history_forms",
    "seed_demo_history_recruitment",
    "seed_demo_history_approvals",
)


def _replacements() -> list[tuple[Callable[..., Any], Callable[..., Any]]]:
    """(function, replacement) for the side effects the history must not have."""
    from orgflow.modules.audit.interface import record as record_audit
    from orgflow.modules.jobs.interface import enqueue
    from orgflow.modules.notifications.interface import notify

    def no_record(*args: Any, **kwargs: Any) -> None:
        return None

    def no_notify(*args: Any, **kwargs: Any) -> int:
        return 0

    def no_enqueue(*args: Any, **kwargs: Any) -> None:
        return None

    return [(record_audit, no_record), (notify, no_notify), (enqueue, no_enqueue)]


@contextmanager
def quiet() -> Iterator[None]:
    """Replace ``record``, ``notify`` and ``enqueue`` wherever a module imported them (by any
    name), so the services used for the history write no audit entries, notifications or jobs."""
    swaps: list[tuple[dict[str, Any], str, Any]] = []
    pairs = _replacements()
    for module in list(sys.modules.values()):
        if not getattr(module, "__name__", "").startswith("orgflow."):
            continue
        namespace = vars(module)
        for name, value in list(namespace.items()):
            for original, replacement in pairs:
                if value is original:
                    swaps.append((namespace, name, original))
                    namespace[name] = replacement
    try:
        yield
    finally:
        for namespace, name, original in swaps:
            namespace[name] = original


class DryRun(Exception):
    pass


class Command(BaseCommand):
    help = "Load realistic demo history from 2024 to today (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default=DEFAULT_FROM.isoformat())
        parser.add_argument("--dry-run", action="store_true", help="Print counts; change nothing.")
        parser.add_argument("--only", default="", help="Comma-separated sections (for example hr).")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history")
        start = parse_day(options["from_date"], "--from")
        only = {s.strip() for s in options["only"].split(",") if s.strip()}
        available = get_commands()
        names = [
            n
            for n in SECTIONS
            if n in available and (not only or n.removeprefix("seed_demo_history_") in only)
        ]
        if only and not names:
            raise CommandError("No such section.")
        started = time.monotonic()
        try:
            with quiet():
                if options["dry_run"]:
                    with transaction.atomic():
                        self._run(names, start, True)
                        raise DryRun
                else:
                    self._run(names, start, False)
        except DryRun:
            self.stdout.write("Dry run: nothing was saved.")
            return
        record(
            module="accounts",
            action="demo_history.load",
            entity_type="demo_history",
            entity_id="demo",
            actor=SYSTEM_ACTOR,
            context={"from": start.isoformat(), "sections": len(names)},
        )
        self.stdout.write(f"Demo history loaded in {time.monotonic() - started:.0f} seconds.")

    def _run(self, names: list[str], start: Any, dry_run: bool) -> None:
        for name in names:
            began = time.monotonic()
            call_command(name, from_date=start.isoformat(), dry_run=dry_run, stdout=self.stdout)
            self.stdout.write(f"  ({name}: {time.monotonic() - began:.1f}s)")
