"""The basic employee directory record (ORG-05). Richer HR data is the optional ``hr`` module.
Private: other modules use ``orgflow.modules.people.interface``."""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class Employee(BaseModel):
    """An employee. Organizational placement (department, branch, manager) never grants access
    (authorization-model.md). A user account links to an employee from the accounts side (DR-11)."""

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        INACTIVE = "inactive", "Inactive"

    employee_code = models.CharField(max_length=30)
    first_name = models.CharField(max_length=100)
    last_name = models.CharField(max_length=100, blank=True, default="")
    job_title = models.CharField(max_length=150, blank=True, default="")
    work_email = models.EmailField(max_length=254, blank=True, default="")
    work_phone = models.CharField(max_length=40, blank=True, default="")
    # The person's own contact details (given at onboarding, before work ones are assigned).
    # Private: shown only with people.employee.view_personal or to the employee themselves.
    personal_email = models.EmailField(max_length=254, blank=True, default="")
    personal_phone = models.CharField(max_length=40, blank=True, default="")
    department = models.ForeignKey(
        "organization.Department",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="employees",
    )
    branch = models.ForeignKey(
        "organization.Branch",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="employees",
    )
    manager = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="direct_reports"
    )
    # Dotted-line (functional) manager, for example the head-office sales manager of a branch
    # sales manager whose line manager is the branch head. Informational: approvals and the
    # "reports" access scope follow only ``manager`` (DR-20).
    dotted_line_manager = models.ForeignKey(
        "self",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="dotted_line_reports",
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)
    joined_on = models.DateField(null=True, blank=True)
    left_on = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ("first_name", "last_name", "employee_code")
        indexes = [
            models.Index(fields=["manager"], name="idx_employee_manager"),
            models.Index(fields=["department", "status"], name="idx_employee_department"),
            models.Index(fields=["branch", "status"], name="idx_employee_branch"),
            models.Index(Lower("first_name"), Lower("last_name"), name="idx_employee_name"),
        ]
        constraints = [
            models.UniqueConstraint(Lower("employee_code"), name="uniq_employee_code"),
            models.CheckConstraint(
                condition=models.Q(status__in=["active", "inactive"]), name="chk_employee_status"
            ),
            models.CheckConstraint(
                condition=models.Q(status="inactive")
                | models.Q(department__isnull=False, branch__isnull=False),
                name="chk_employee_active_placed",
            ),
            models.CheckConstraint(
                condition=~models.Q(manager=models.F("id")), name="chk_employee_not_own_manager"
            ),
            models.CheckConstraint(
                condition=~models.Q(dotted_line_manager=models.F("id")),
                name="chk_employee_not_own_dotted_manager",
            ),
            models.CheckConstraint(
                condition=models.Q(left_on__isnull=True)
                | models.Q(joined_on__isnull=True)
                | models.Q(left_on__gte=models.F("joined_on")),
                name="chk_employee_dates",
            ),
        ]

    @property
    def full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()

    def __str__(self) -> str:
        return f"{self.full_name} ({self.employee_code})"


class JobTitle(BaseModel):
    """The organization's job titles. An employee keeps the title as text; a title typed for the
    first time is added here, so it is offered on the next onboarding (PO, 2026-12-13)."""

    name = models.CharField(max_length=150)

    class Meta:
        ordering = ("name",)
        constraints = [models.UniqueConstraint(Lower("name"), name="uniq_job_title_name")]

    def __str__(self) -> str:
        return self.name
