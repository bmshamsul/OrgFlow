"""Create three demo projects for ZOJE (development and test databases only): the Gazipur factory
installation (owned by the Service Manager), the Chattogram showroom launch (owned by the
Chittagong branch manager) and the dealer training program (owned by the Head of Sales Bangladesh).
Each has members, five tasks and a milestone.

Runs only when no project exists and never enables the module. The rows are written directly (the
services need the module enabled), so no audit entries are created for this synthetic data. The
tasks are rows of the Tasks module with the project as their context. People are found by job
title; a project whose owner does not exist is skipped.
"""

import datetime as dt
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.accounts.interface import User
from orgflow.modules.people.interface import employees
from orgflow.modules.projects.models import Milestone, Project, ProjectCounter, ProjectMember
from orgflow.modules.tasks.interface import seed_demo_task

# name, description, owner job title, owner branch code, member job titles (the first becomes the
# project manager), milestone, tasks (title, status, due in days from today)
PROJECTS: tuple[
    tuple[str, str, str, str, tuple[str, ...], str, tuple[tuple[str, str, int], ...]], ...
] = (
    (
        "Gazipur factory installation: 120 machines",
        "Install, set up and hand over 120 ZOJE machines at the new Gazipur factory.",
        "Service Manager",
        "DHK",
        ("Senior Service Engineer", "Service Engineer", "Service Coordinator", "Warehouse Manager"),
        "All machines running",
        (
            ("Site survey and power check", "done", -8),
            ("Deliver the first 40 machines", "in_progress", 5),
            ("Install and test the lockstitch lines", "todo", 14),
            ("Train the operators", "todo", 24),
            ("Missing spare parts kits from Taizhou", "blocked", -1),
        ),
    ),
    (
        "Chattogram showroom launch",
        "Open a demonstration showroom for the Chattogram garment factories.",
        "Branch Manager",
        "CTG",
        ("Sales Coordinator", "Sales Executive"),
        "Showroom opening day",
        (
            ("Sign the showroom lease", "done", -12),
            ("Ship the demo machines from Dhaka", "in_progress", 6),
            ("Fit out the showroom", "todo", 16),
            ("Invite the customers", "todo", 25),
            ("Approval for the signboard", "blocked", -2),
        ),
    ),
    (
        "Dealer training program",
        "Train dealers and their mechanics on the new ZOJE models.",
        "Head of Sales Bangladesh",
        "DHK",
        ("Sales Executive", "Service Engineer", "Service Coordinator"),
        "First dealer batch certified",
        (
            ("Choose the dealers to invite", "done", -5),
            ("Prepare the training material", "in_progress", 4),
            ("Book the training hall", "todo", 12),
            ("Run the first two-day batch", "todo", 21),
            ("Printed manuals not delivered", "blocked", -1),
        ),
    ),
)


class Command(BaseCommand):
    help = "Create the three ZOJE demo projects (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_projects runs only when ORGFLOW_ENV is development or test."
            )
        today = dt.date.today()
        created = 0
        with transaction.atomic():
            if Project.objects.exists():
                self.stdout.write("Projects already exist; nothing created.")
                return
            counter, _ = ProjectCounter.objects.get_or_create()
            for name, text, owner_title, owner_branch, member_titles, milestone, tasks in PROJECTS:
                owner = (
                    employees()
                    .filter(job_title=owner_title, branch__code=owner_branch)
                    .select_related("department")
                    .first()
                )
                creator = User.objects.filter(employee=owner).first() or User.objects.first()
                if owner is None or creator is None:
                    continue
                counter.last += 1
                project = Project.objects.create(
                    code=f"PRJ-{counter.last:04d}",
                    name=name,
                    description=text,
                    owner=owner,
                    department=owner.department,
                    start_on=today - dt.timedelta(days=10),
                    due_on=today + dt.timedelta(days=45),
                    status="active",
                    created_by=creator,
                )
                ProjectMember.objects.create(project=project, employee=owner, role="owner")
                people = list(
                    employees()
                    .filter(job_title__in=member_titles)
                    .select_related("branch")
                    .exclude(pk=owner.pk)
                    .order_by("employee_code")[:6]
                )
                if owner_branch == "CTG":
                    people = [p for p in people if p.branch and p.branch.code == "CTG"]
                for position, person in enumerate(people):
                    ProjectMember.objects.create(
                        project=project,
                        employee=person,
                        role="manager" if position == 0 else "member",
                    )
                for index, (title, status, offset) in enumerate(tasks):
                    assignee = people[index % len(people)] if people else owner
                    seed_demo_task(
                        title=title,
                        assignee=assignee,
                        created_by=creator,
                        creator_employee=owner,
                        status=status,
                        completed_at=clock.now() if status == "done" else None,
                        due_on=today + dt.timedelta(days=offset),
                        context_type="projects.project",
                        context_id=str(project.pk),
                    )
                Milestone.objects.create(
                    project=project, name=milestone, due_on=today + dt.timedelta(days=30)
                )
                created += 1
            counter.save()
        self.stdout.write(f"Created {created} projects (the module stays off until you enable it).")
