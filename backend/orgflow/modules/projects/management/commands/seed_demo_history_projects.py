"""Demo history, projects: finished and cancelled projects of 2024 to 2026 with their tasks and
milestones (development and test databases only).

Six projects are added next to the three live ones: installations and launches that ran for a few
months, each with a manager, members, tasks that were all completed, and a milestone that was
reached. Idempotent: a project whose name already exists is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import ZONE, at, parse_day, require_dev, roll
from orgflow.modules.accounts.interface import User
from orgflow.modules.people.interface import employees
from orgflow.modules.projects.models import Milestone, Project, ProjectCounter, ProjectMember
from orgflow.modules.tasks.interface import seed_demo_task

D = dt.date
# name, description, owner title, branch, start, end, status, tasks, milestone
PROJECTS = (
    (
        "Savar knitwear line installation: 60 machines",
        "Install and hand over 60 machines at a new Savar knitting unit.",
        "Service Manager",
        "DHK",
        D(2024, 2, 5),
        D(2024, 5, 20),
        "completed",
        (
            "Site survey",
            "Deliver machines",
            "Install and test",
            "Train operators",
            "Hand-over meeting",
        ),
        "Line running",
    ),
    (
        "Dhaka showroom refit",
        "Refit the Dhaka showroom for the new model range.",
        "Country Manager Bangladesh",
        "DHK",
        D(2024, 7, 1),
        D(2024, 9, 30),
        "completed",
        (
            "Choose the layout",
            "Order fittings",
            "Move the display machines",
            "Reopen with a customer day",
        ),
        "Showroom reopened",
    ),
    (
        "Dealer network drive 2024",
        "Sign up five new dealers in the north.",
        "Head of Sales Bangladesh",
        "DHK",
        D(2024, 10, 1),
        D(2025, 1, 31),
        "completed",
        (
            "Shortlist dealers",
            "Visit the shortlisted dealers",
            "Agree the terms",
            "Run the first training",
        ),
        "Five dealers signed",
    ),
    (
        "Chattogram EPZ service desk",
        "Open a small service desk near the EPZ factories.",
        "Branch Manager",
        "CTG",
        D(2025, 3, 3),
        D(2025, 6, 30),
        "completed",
        (
            "Find the premises",
            "Stock the first spare parts",
            "Hire a technician",
            "Announce to customers",
        ),
        "Service desk open",
    ),
    (
        "Warehouse barcode pilot",
        "Try barcode labels on the spare parts racks.",
        "Warehouse Manager",
        "DHK",
        D(2025, 8, 1),
        D(2025, 10, 15),
        "cancelled",
        ("Choose the scanner", "Label one rack"),
        "Pilot decision",
    ),
    (
        "Annual stock audit 2025",
        "Count all spare parts and reconcile with the books.",
        "Finance Manager",
        "DHK",
        D(2025, 12, 1),
        D(2026, 2, 28),
        "completed",
        (
            "Plan the count",
            "Count the racks",
            "Reconcile the differences",
            "Report to the management",
        ),
        "Audit signed off",
    ),
)


class Command(BaseCommand):
    help = "Create project history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_projects")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        counter, _ = ProjectCounter.objects.get_or_create()
        made = 0
        for name, text, title, branch, began, ended, status, tasks, milestone in PROJECTS:
            if began < start or began > today or Project.objects.filter(name=name).exists():
                continue
            owner = (
                employees(include_inactive=True)
                .filter(job_title=title, branch__code=branch)
                .first()
            )
            creator = User.objects.filter(employee=owner).first() if owner else None
            if owner is None or creator is None:
                continue
            counter.last += 1
            with clock.frozen(at(began, 9)):
                project = Project.objects.create(
                    code=f"PRJ-{counter.last:04d}",
                    name=name,
                    description=text,
                    owner=owner,
                    department=owner.department,
                    start_on=began,
                    due_on=ended,
                    status=status,
                    created_by=creator,
                )
                ProjectMember.objects.create(project=project, employee=owner, role="owner")
                team = list(
                    employees(include_inactive=True)
                    .filter(branch__code=branch, joined_on__lte=began)
                    .exclude(pk=owner.pk)
                    .exclude(job_title="")
                    .order_by("employee_code")[:5]
                )
                for position, person in enumerate(team):
                    ProjectMember.objects.create(
                        project=project,
                        employee=person,
                        role="manager" if position == 0 else "member",
                    )
            span = max((ended - began).days, 1)
            for index, text_ in enumerate(tasks):
                due = began + dt.timedelta(days=span * (index + 1) // len(tasks))
                finished = status == "completed" or (status == "cancelled" and index == 0)
                assignee = team[index % len(team)] if team else owner
                seed_demo_task(
                    title=text_,
                    assignee=assignee,
                    created_by=creator,
                    creator_employee=owner,
                    status="done" if finished else "cancelled",
                    completed_at=at(due - dt.timedelta(days=roll(name, index, modulo=3)), 15)
                    if finished
                    else None,
                    due_on=due,
                    context_type="projects.project",
                    context_id=str(project.pk),
                    created_at=at(began, 10),
                    updated_at=at(due, 15),
                )
            Milestone.objects.create(
                project=project,
                name=milestone,
                due_on=ended,
                done=status == "completed",
                done_at=at(ended, 12) if status == "completed" else None,
            )
            made += 1
        counter.save()
        self.stdout.write(f"projects: created {made}")
