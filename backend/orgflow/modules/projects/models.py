"""Projects, their members and milestones. Private: other modules use
``orgflow.modules.projects.interface``. A project's tasks are ordinary tasks whose context is the
project (``orgflow.modules.tasks.interface``); this module stores none of them."""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class Project(BaseModel):
    class Status(models.TextChoices):
        PLANNED = "planned", "Planned"
        ACTIVE = "active", "Active"
        ON_HOLD = "on_hold", "On hold"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"

    code = models.CharField(max_length=20)
    name = models.CharField(max_length=150)
    description = models.TextField(max_length=4000, blank=True, default="")
    owner = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="owned_projects"
    )
    department = models.ForeignKey(
        "organization.Department",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="+",
    )
    start_on = models.DateField(null=True, blank=True)
    due_on = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PLANNED)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("code"), name="uniq_project_code"),
            models.CheckConstraint(
                condition=models.Q(
                    status__in=["planned", "active", "on_hold", "completed", "cancelled"]
                ),
                name="chk_project_status",
            ),
            models.CheckConstraint(
                condition=models.Q(start_on__isnull=True)
                | models.Q(due_on__isnull=True)
                | models.Q(due_on__gte=models.F("start_on")),
                name="chk_project_dates",
            ),
        ]


class ProjectCounter(BaseModel):
    """The last automatic project number; changed only under an advisory lock."""

    last = models.PositiveIntegerField(default=0)


class ProjectMember(BaseModel):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        MANAGER = "manager", "Manager"
        MEMBER = "member", "Member"
        VIEWER = "viewer", "Viewer"

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="members")
    employee = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="project_memberships"
    )
    role = models.CharField(max_length=8, choices=Role.choices, default=Role.MEMBER)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(fields=["project", "employee"], name="uniq_projectmember"),
            models.CheckConstraint(
                condition=models.Q(role__in=["owner", "manager", "member", "viewer"]),
                name="chk_projectmember_role",
            ),
            # One owner per project, and the owner is the project's owner employee.
            models.UniqueConstraint(
                fields=["project"],
                condition=models.Q(role="owner"),
                name="uniq_project_one_owner",
            ),
        ]


class Milestone(BaseModel):
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="milestones")
    name = models.CharField(max_length=150)
    due_on = models.DateField(null=True, blank=True)
    done = models.BooleanField(default=False)
    done_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("due_on", "created_at", "id")
