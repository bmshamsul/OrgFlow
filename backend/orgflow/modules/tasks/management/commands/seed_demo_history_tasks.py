"""Demo history, tasks: a dozen tasks every month, set by managers, nearly all done (development and
test databases only).

Tasks belong to the working routine of each department. They are created by a manager (or the
person themselves), assigned to someone in the team, have due dates and priorities, and are
completed, mostly on time. A few older tasks are still open or blocked, and the current month has
open tasks with future due dates. Idempotent: a month that already has a history task is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import (
    ZONE,
    at,
    month_end,
    month_starts,
    parse_day,
    pick,
    require_dev,
    roll,
)
from orgflow.modules.accounts.interface import User, active_user_for_employee
from orgflow.modules.people.interface import employees
from orgflow.modules.tasks.models import ChecklistItem, Task, TaskComment

MARK = "Demo history."
ROUTINE = {
    "Sales": (
        "Follow up the open quotations",
        "Visit two garment factories in the area",
        "Update the customer list",
        "Prepare the weekly sales report",
        "Call customers with overdue invoices",
    ),
    "Technical Service": (
        "Service visit and machine check",
        "Complete the installation checklist",
        "Order spare parts for the next visits",
        "Train the operators at a customer site",
        "Write the service report",
    ),
    "Spare Parts & Warehouse": (
        "Count the spare parts in stock",
        "Receive and check the incoming shipment",
        "Pack the parts for a customer order",
        "Update the stock sheet",
        "Reorder fast-moving parts",
    ),
    "Finance & Accounts": (
        "Prepare the monthly expense report",
        "Reconcile the bank statement",
        "Chase the overdue invoices",
        "Pay the approved claims",
        "Check the supplier bills",
    ),
    "HR & Admin": (
        "Update the attendance sheet",
        "Prepare the leave summary",
        "Renew an office contract",
        "Arrange the training room",
        "File the new joiners' documents",
    ),
    "IT": (
        "Back up the file server",
        "Set up a new laptop",
        "Review sign-in accounts",
        "Update the antivirus",
        "Fix the office printer",
    ),
    "Management": (
        "Review the branch targets",
        "Prepare the monthly review with the head office",
        "Approve the budget proposals",
        "Visit the Chattogram office",
    ),
}
PRIORITY = ("normal", "normal", "high", "low", "urgent")
COMMENTS = (
    "Done, details in the report.",
    "Waiting for the customer to confirm.",
    "Started, will finish tomorrow.",
    "Please check and close.",
)


class Command(BaseCommand):
    help = "Create task history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_tasks")
        start = parse_day(options["from_date"], "--from")
        now = clock.now()
        today = now.astimezone(ZONE).date()
        made = open_ = 0
        for first in month_starts(start, today):
            last = min(month_end(first), today)
            if Task.objects.filter(
                description__endswith=MARK, created_at__date__gte=first, created_at__date__lte=last
            ).exists():
                continue
            people = [
                e
                for e in employees(include_inactive=True)
                if e.joined_on
                and e.job_title
                and e.branch is not None
                and e.branch.code != "CN"
                and e.joined_on <= last
                and (e.left_on is None or e.left_on >= first)
            ]
            for n in range(10 + roll(first, "n", modulo=6)):
                assignee = pick(people, first, n, "who")
                day = first + dt.timedelta(days=roll(first, n, "d", modulo=(last - first).days + 1))
                if day < assignee.joined_on or (assignee.left_on and day > assignee.left_on):
                    continue
                boss = assignee.manager or assignee
                creator = active_user_for_employee(boss.pk) or User.objects.get(
                    email="sales.head@zoje.test"
                )
                made += 1
                open_ += self._task(day, n, assignee, boss, creator, today, now)
        self.stdout.write(f"tasks: created {made} (open {open_})")

    def _task(
        self,
        day: dt.date,
        n: int,
        assignee: Any,
        boss: Any,
        creator: Any,
        today: dt.date,
        now: dt.datetime,
    ) -> int:
        titles = ROUTINE.get(assignee.department.name, ROUTINE["Management"])
        due = day + dt.timedelta(days=3 + roll(day, n, "due", modulo=18))
        r = roll(day, n, assignee.employee_code, "state", modulo=100)
        done_on = (
            due - dt.timedelta(days=roll(day, n, "early", modulo=4))
            if r < 80
            else due + dt.timedelta(days=1 + roll(day, n, "late", modulo=5))
        )
        status = "done"
        completed: dt.datetime | None = at(max(done_on, day), 16, 10)
        if r >= 94 or due >= today:
            status, completed = ("in_progress" if r % 2 else "todo"), None
        if r >= 97 and due < today - dt.timedelta(days=20):
            status, completed = "blocked", None
        if r in (90, 91) and due < today:
            status, completed = "cancelled", None
        if status == "done" and completed is not None and completed > now:
            status, completed = "in_progress", None
        if due < today - dt.timedelta(days=40) and status in ("todo", "in_progress") and r < 99:
            status, completed = "done", at(due, 15, 30)
        with clock.frozen(at(day, 9, 30)):
            task = Task.objects.create(
                title=pick(titles, day, n, "t"),
                description=f"Part of the regular work of the team. {MARK}",
                assignee=assignee,
                created_by=creator,
                creator_employee=boss,
                status=status,
                priority=pick(PRIORITY, day, n, "prio"),
                due_on=due,
                completed_at=completed,
            )
            if n % 4 == 0:
                for position, text in enumerate(("Prepare", "Do the work", "Report back")):
                    ChecklistItem.objects.create(
                        task=task, text=text, done=status == "done", position=position
                    )
        if n % 3 == 0:
            commenter = active_user_for_employee(assignee.pk) or creator
            with clock.frozen(at(min(day + dt.timedelta(days=1), today), 14, 0)):
                TaskComment.objects.create(
                    task=task, author=commenter, body=pick(COMMENTS, day, n, "c")
                )
        return int(status in ("todo", "in_progress", "blocked"))
