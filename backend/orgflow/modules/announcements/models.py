"""Announcements. Private: other modules do not import these models."""

from django.db import models

from orgflow.common.models import BaseModel


class Announcement(BaseModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        SCHEDULED = "scheduled", "Scheduled"
        PUBLISHED = "published", "Published"
        ARCHIVED = "archived", "Archived"

    class Audience(models.TextChoices):
        ORGANIZATION = "organization", "Everyone"
        TARGETED = "targeted", "Selected audience"

    title = models.CharField(max_length=200)
    # Plain text. Blank lines separate paragraphs; a line starting with "- " is a bullet.
    # Never HTML.
    body = models.TextField(max_length=10000)
    audience_kind = models.CharField(
        max_length=12, choices=Audience.choices, default=Audience.ORGANIZATION
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT)
    author = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    # The author's placement when the draft was made: the scope of the manage and report rights.
    author_employee = models.ForeignKey(
        "people.Employee", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    branch = models.ForeignKey(
        "organization.Branch", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    publish_at = models.DateTimeField(null=True, blank=True)
    published_at = models.DateTimeField(null=True, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    archived_at = models.DateTimeField(null=True, blank=True)
    pinned = models.BooleanField(default=False)
    requires_acknowledgement = models.BooleanField(default=False)
    # People told when it was published (the audience can change afterwards).
    notified_count = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ("-pinned", "-published_at", "-created_at", "id")
        indexes = [
            models.Index(fields=["status", "publish_at"], name="idx_announcement_due"),
            models.Index(fields=["status", "-published_at"], name="idx_announcement_feed"),
            models.Index(fields=["author", "status"], name="idx_announcement_author"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["draft", "scheduled", "published", "archived"]),
                name="chk_announcement_status",
            ),
            models.CheckConstraint(
                condition=models.Q(audience_kind__in=["organization", "targeted"]),
                name="chk_announcement_audience",
            ),
        ]


class AnnouncementTarget(BaseModel):
    """One department (with its sub-departments), branch, access level or person of a targeted
    announcement. Identifiers only: the target may later be deactivated or deleted."""

    class Kind(models.TextChoices):
        DEPARTMENT = "department", "Department"
        BRANCH = "branch", "Branch"
        ROLE = "role", "Access level"
        USER = "user", "Person"

    announcement = models.ForeignKey(Announcement, on_delete=models.CASCADE, related_name="targets")
    kind = models.CharField(max_length=12, choices=Kind.choices)
    target_id = models.UUIDField()

    class Meta:
        ordering = ("kind", "created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["announcement", "kind", "target_id"], name="uniq_announcement_target"
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=["department", "branch", "role", "user"]),
                name="chk_announcement_target_kind",
            ),
        ]
        indexes = [models.Index(fields=["kind", "target_id"], name="idx_announcement_target")]


class AnnouncementRead(BaseModel):
    """A person opened the announcement. Append-only for the runtime role: the first time counts."""

    announcement = models.ForeignKey(Announcement, on_delete=models.PROTECT, related_name="reads")
    user = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    read_at = models.DateTimeField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["announcement", "user"], name="uniq_announcement_read")
        ]
        indexes = [models.Index(fields=["user", "announcement"], name="idx_announcement_read_user")]


class AnnouncementAcknowledgement(BaseModel):
    """A person acknowledged the announcement. Append-only for the runtime role."""

    announcement = models.ForeignKey(
        Announcement, on_delete=models.PROTECT, related_name="acknowledgements"
    )
    user = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    acknowledged_at = models.DateTimeField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["announcement", "user"], name="uniq_announcement_ack")
        ]
        indexes = [models.Index(fields=["user", "announcement"], name="idx_announcement_ack_user")]
