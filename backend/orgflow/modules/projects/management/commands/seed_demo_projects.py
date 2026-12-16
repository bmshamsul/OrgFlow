"""Create one demo project per branch (development and test databases only): the branch head
owns it, a few people of the branch are members and it has tasks and a milestone.

Runs only when no project exists and never enables the module. The rows are written directly (the
services need the module enabled), so no audit entries are created for this synthetic data. The
tasks are rows of the Tasks module with the project as their context.
"""

import datetime as dt
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.accounts.interface import User
from orgflow.modules.organization.interface import branches
from orgflow.modules.people.interface import employees
from orgflow.modules.projects.models import Milestone, Project, ProjectCounter, ProjectMember
from orgflow.modules.tasks.interface import seed_demo_task

TASKS = (
    ("Plan the work", "done", -6),
    ("Collect requirements", "in_progress", 4),
    ("Build the first version", "todo", 12),
    ("Review with the team", "todo", 20),
    ("Fix the open issues", "blocked", -1),
)


class Command(BaseCommand):
    help = "Create one demo project per branch (development and test databases only)."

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
            for branch in branches().order_by("name"):
                owner = branch.head or employees(branch_id=branch.pk).order_by("first_name").first()
                creator = User.objects.filter(employee=owner).first() or User.objects.first()
                if owner is None or creator is None:
                    continue
                counter.last += 1
                project = Project.objects.create(
                    code=f"PRJ-{counter.last:04d}",
                    name=f"{branch.name} service improvement",
                    description="Demo project: improve how the branch serves its customers.",
                    owner=owner,
                    department=owner.department,
                    start_on=today - dt.timedelta(days=10),
                    due_on=today + dt.timedelta(days=45),
                    status="active",
                    created_by=creator,
                )
                ProjectMember.objects.create(project=project, employee=owner, role="owner")
                people = list(
                    employees(branch_id=branch.pk).exclude(pk=owner.pk).order_by("first_name")[:4]
                )
                for position, person in enumerate(people):
                    ProjectMember.objects.create(
                        project=project,
                        employee=person,
                        role="manager" if position == 0 else "member",
                    )
                for index, (title, status, offset) in enumerate(TASKS):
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
                    project=project, name="First release", due_on=today + dt.timedelta(days=30)
                )
                created += 1
            counter.save()
        self.stdout.write(f"Created {created} projects (the module stays off until you enable it).")
