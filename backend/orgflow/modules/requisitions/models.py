"""Requisition types, requisitions, their history and comments. Private: other modules use
``orgflow.modules.requisitions.interface``.

A requisition type carries its own small field definitions (JSON, ``orgflow.common.fieldvalues``).
A requisition stores the values of those fields, the placement of the requester when it was
submitted, and the id of its approval request.
"""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class RequisitionType(BaseModel):
    class Category(models.TextChoices):
        PURCHASE = "purchase", "Purchase"
        EQUIPMENT = "equipment", "Equipment"
        RESOURCE = "resource", "Resource"
        DEPARTMENT = "department", "Department request"
        CUSTOM = "custom", "Other"

    name = models.CharField(max_length=100)
    category = models.CharField(max_length=12, choices=Category.choices, default=Category.CUSTOM)
    description = models.CharField(max_length=500, blank=True, default="")
    is_active = models.BooleanField(default=True)
    amount_required = models.BooleanField(default=False)
    fields = models.JSONField(default=list, db_default=[], blank=True)

    class Meta:
        ordering = ("name", "id")
        constraints = [
            models.UniqueConstraint(Lower("name"), name="uniq_requisitiontype_name"),
            models.CheckConstraint(
                condition=models.Q(
                    category__in=["purchase", "equipment", "resource", "department", "custom"]
                ),
                name="chk_requisitiontype_category",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class Requisition(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SUBMITTED = "submitted", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"
        CANCELLED = "cancelled", "Cancelled"
        FULFILLED = "fulfilled", "Fulfilled"

    # REQ-YYYY-NNNNN, assigned when the requisition is submitted (blank for a draft).
    number = models.CharField(max_length=16, blank=True, default="")
    requisition_type = models.ForeignKey(
        RequisitionType, on_delete=models.PROTECT, related_name="requisitions"
    )
    requester = models.ForeignKey(
        "people.Employee", on_delete=models.PROTECT, related_name="requisitions"
    )
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    title = models.CharField(max_length=200)
    description = models.TextField(max_length=2000, blank=True, default="")
    values = models.JSONField(default=dict, db_default={}, blank=True)
    amount = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    currency = models.CharField(max_length=3, blank=True, default="")
    needed_by = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    approval_request_id = models.UUIDField(null=True, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    fulfilled_at = models.DateTimeField(null=True, blank=True)
    fulfilled_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    note = models.CharField(max_length=500, blank=True, default="")
    # The rejected requisition this one replaces (BR-65).
    resubmission_of = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="resubmissions"
    )
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["requester", "status"], name="idx_requisition_requester"),
            models.Index(fields=["status", "submitted_at"], name="idx_requisition_status"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(
                    status__in=[
                        "draft",
                        "submitted",
                        "approved",
                        "rejected",
                        "cancelled",
                        "fulfilled",
                    ]
                ),
                name="chk_requisition_status",
            ),
            models.UniqueConstraint(
                fields=["number"],
                condition=~models.Q(number=""),
                name="uniq_requisition_number",
            ),
            models.CheckConstraint(
                condition=models.Q(amount__isnull=True) | models.Q(amount__gte=0),
                name="chk_requisition_amount",
            ),
        ]


class RequisitionCounter(BaseModel):
    """The last number given in a year; changed only under an advisory lock."""

    year = models.PositiveSmallIntegerField(unique=True)
    last = models.PositiveIntegerField(default=0)


class RequisitionHistory(BaseModel):
    """What happened to a requisition, in order: the status changes people see on its page."""

    requisition = models.ForeignKey(Requisition, on_delete=models.CASCADE, related_name="history")
    from_status = models.CharField(max_length=10, blank=True, default="")
    to_status = models.CharField(max_length=10)
    by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    note = models.CharField(max_length=500, blank=True, default="")

    class Meta:
        ordering = ("created_at", "id")


class RequisitionComment(BaseModel):
    requisition = models.ForeignKey(Requisition, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    body = models.TextField(max_length=2000)

    class Meta:
        ordering = ("created_at", "id")
