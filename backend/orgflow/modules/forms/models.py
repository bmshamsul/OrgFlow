"""Forms and their submissions. Private: other modules use ``orgflow.modules.forms.interface``.

A form carries its field definitions as JSON (``orgflow.common.fieldvalues``); a submission stores
the validated answers. The audience says who may fill the form in; it never says who may read the
answers.
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class Form(BaseModel):
    class Audience(models.TextChoices):
        EVERYONE = "everyone", "Everyone"
        DEPARTMENTS = "departments", "Departments"
        BRANCHES = "branches", "Branches"
        ACCESS_LEVELS = "access_levels", "Access levels"

    name = models.CharField(max_length=150)
    description = models.CharField(max_length=1000, blank=True, default="")
    audience = models.CharField(max_length=14, choices=Audience.choices, default=Audience.EVERYONE)
    # Ids of the departments, branches or access levels (strings), according to ``audience``.
    audience_ids = models.JSONField(default=list, db_default=[], blank=True)
    is_active = models.BooleanField(default=True)
    accepts_submissions = models.BooleanField(default=True)
    requires_approval = models.BooleanField(default=False)
    fields = models.JSONField(default=list, db_default=[], blank=True)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_form_name"),
            models.CheckConstraint(
                condition=models.Q(
                    audience__in=["everyone", "departments", "branches", "access_levels"]
                ),
                name="chk_form_audience",
            ),
        ]


class Submission(BaseModel):
    class Status(models.TextChoices):
        SUBMITTED = "submitted", "Submitted"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"

    form = models.ForeignKey(Form, on_delete=models.PROTECT, related_name="submissions")
    submitter = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    # The submitter's employee record (scope of the answers) and placement when it was sent.
    employee = models.ForeignKey(
        "people.Employee", null=True, on_delete=models.PROTECT, related_name="form_submissions"
    )
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    values = models.JSONField(default=dict, db_default={}, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.SUBMITTED)
    approval_request_id = models.UUIDField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["form", "created_at"], name="idx_formsub_form"),
            models.Index(fields=["submitter", "created_at"], name="idx_formsub_submitter"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["submitted", "approved", "rejected", "cancelled"]),
                name="chk_formsub_status",
            )
        ]
