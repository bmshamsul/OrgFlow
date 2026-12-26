"""Organization (single row), departments (tree) and branches. Private: other modules use
``orgflow.modules.organization.interface``."""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel

WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")


class Organization(BaseModel):
    """The one organization of this installation (BR-01). ``singleton`` is always true and unique,
    so a second row is rejected by the database. Settings follow DR-12 (organization-configurable;
    nothing hard-coded)."""

    singleton = models.BooleanField(default=True, editable=False)
    name = models.CharField(max_length=200)
    legal_name = models.CharField(max_length=200, blank=True, default="")
    email = models.EmailField(max_length=254, blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    address = models.TextField(max_length=1000, blank=True, default="")
    website = models.URLField(max_length=300, blank=True, default="")
    country = models.CharField(max_length=2, blank=True, default="")  # ISO 3166-1 alpha-2
    base_currency = models.CharField(max_length=3, blank=True, default="")  # ISO 4217
    timezone = models.CharField(max_length=64, default="UTC")  # IANA name
    language = models.CharField(max_length=16, default="en")
    weekly_off_days = models.JSONField(default=list, blank=True)  # subset of WEEKDAYS
    # Holders of a sensitive level must use two-step sign-in (only an Owner changes it).
    require_two_step = models.BooleanField(default=False, db_default=False)
    # Who an employee can find by name (the narrow people.directory.view right): the whole
    # company, the same office, the same department, or only their manager and reports.
    directory_reach = models.CharField(
        max_length=12,
        choices=[
            ("company", "Whole company"),
            ("office", "Same office"),
            ("department", "Same department"),
            ("nobody", "Only their manager and reports"),
        ],
        default="company",
        db_default="company",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["singleton"], name="uniq_organization_singleton"),
            models.CheckConstraint(
                condition=models.Q(singleton=True), name="chk_organization_singleton"
            ),
            models.CheckConstraint(
                condition=models.Q(country="") | models.Q(country__regex=r"^[A-Z]{2}$"),
                name="chk_organization_country",
            ),
            models.CheckConstraint(
                condition=models.Q(base_currency="") | models.Q(base_currency__regex=r"^[A-Z]{3}$"),
                name="chk_organization_currency",
            ),
        ]

    def __str__(self) -> str:
        return self.name


class Department(BaseModel):
    """A node of the department tree (BR-30). Cycles are rejected by the service and by a database
    trigger. Names are unique (case-insensitive) among active siblings."""

    name = models.CharField(max_length=150)
    code = models.CharField(max_length=30, blank=True, default="")
    description = models.TextField(max_length=1000, blank=True, default="")
    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="children"
    )
    head = models.ForeignKey(
        "people.Employee",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="headed_departments",
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name",)
        indexes = [models.Index(fields=["parent"], name="idx_department_parent")]
        constraints = [
            models.UniqueConstraint(
                Lower("name"),
                "parent",
                condition=models.Q(is_active=True),
                nulls_distinct=False,
                name="uniq_department_sibling_name",
            ),
            models.UniqueConstraint(
                Lower("code"), condition=~models.Q(code=""), name="uniq_department_code"
            ),
            models.CheckConstraint(
                condition=~models.Q(parent=models.F("id")), name="chk_department_not_own_parent"
            ),
        ]

    def __str__(self) -> str:
        return self.name


class Branch(BaseModel):
    """A physical office or location, independent of departments (BR-31)."""

    name = models.CharField(max_length=150)
    code = models.CharField(max_length=30, blank=True, default="")
    address = models.TextField(max_length=1000, blank=True, default="")
    city = models.CharField(max_length=100, blank=True, default="")
    country = models.CharField(max_length=2, blank=True, default="")
    phone = models.CharField(max_length=40, blank=True, default="")
    # The person in charge of the branch (branch manager); suggested as a manager for its staff.
    head = models.ForeignKey(
        "people.Employee",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="headed_branches",
    )
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ("name",)
        constraints = [
            models.UniqueConstraint(
                Lower("name"), condition=models.Q(is_active=True), name="uniq_branch_active_name"
            ),
            models.UniqueConstraint(
                Lower("code"), condition=~models.Q(code=""), name="uniq_branch_code"
            ),
            models.CheckConstraint(
                condition=models.Q(country="") | models.Q(country__regex=r"^[A-Z]{2}$"),
                name="chk_branch_country",
            ),
        ]

    def __str__(self) -> str:
        return self.name
