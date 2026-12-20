"""Documents. Private: other modules do not import these models."""

from django.db import models
from django.db.models.functions import Lower

from orgflow.common.models import BaseModel


class Folder(BaseModel):
    class Mode(models.TextChoices):
        INHERIT = "inherit", "Same access as the folder above"
        OWN = "own", "Its own access"

    parent = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="children"
    )
    name = models.CharField(max_length=150)
    owner = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    # A folder tied to a department is open for viewing to that department's members (and those of
    # its sub-departments) by default.
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # A top-level folder always has its own access; a subfolder follows the folder above until it
    # sets its own.
    access_mode = models.CharField(max_length=8, choices=Mode.choices, default=Mode.INHERIT)
    # Downloads from a confidential folder (and the folders below it) are recorded in the audit log.
    is_confidential = models.BooleanField(default=False)

    class Meta:
        ordering = (Lower("name"), "id")
        constraints = [
            models.UniqueConstraint(
                Lower("name"),
                "parent",
                condition=models.Q(parent__isnull=False),
                name="uniq_folder_name_in_parent",
            ),
            models.UniqueConstraint(
                Lower("name"),
                condition=models.Q(parent__isnull=True),
                name="uniq_folder_name_at_top",
            ),
            models.CheckConstraint(
                condition=models.Q(access_mode__in=["inherit", "own"]),
                name="chk_folder_access_mode",
            ),
        ]


class FolderAccess(BaseModel):
    class Kind(models.TextChoices):
        USER = "user", "Person"
        DEPARTMENT = "department", "Department"
        BRANCH = "branch", "Branch"
        ROLE = "role", "Access level"
        EVERYONE = "everyone", "Everyone"

    class Level(models.TextChoices):
        VIEW_ONLY = "view_only", "Open only"
        VIEW = "view", "View"
        EDIT = "edit", "Edit"
        MANAGE = "manage", "Manage"

    folder = models.ForeignKey(Folder, on_delete=models.CASCADE, related_name="access")
    subject_kind = models.CharField(max_length=12, choices=Kind.choices)
    subject_id = models.UUIDField(null=True, blank=True)
    level = models.CharField(max_length=9, choices=Level.choices)

    class Meta:
        ordering = ("subject_kind", "created_at", "id")
        constraints = [
            models.UniqueConstraint(
                fields=["folder", "subject_kind", "subject_id"],
                condition=models.Q(subject_id__isnull=False),
                name="uniq_folder_access_subject",
            ),
            models.UniqueConstraint(
                fields=["folder"],
                condition=models.Q(subject_kind="everyone"),
                name="uniq_folder_access_everyone",
            ),
            models.CheckConstraint(
                condition=models.Q(
                    subject_kind__in=["user", "department", "branch", "role", "everyone"]
                )
                & models.Q(level__in=["view_only", "view", "edit", "manage"])
                & (
                    (models.Q(subject_kind="everyone") & models.Q(subject_id__isnull=True))
                    | (~models.Q(subject_kind="everyone") & models.Q(subject_id__isnull=False))
                ),
                name="chk_folder_access",
            ),
        ]


class Document(BaseModel):
    folder = models.ForeignKey(Folder, on_delete=models.PROTECT, related_name="documents")
    title = models.CharField(max_length=200)
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    current_number = models.PositiveIntegerField(default=1)
    deleted_at = models.DateTimeField(null=True, blank=True)
    deleted_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = (Lower("title"), "id")
        indexes = [models.Index(fields=["folder", "deleted_at"], name="idx_document_folder")]


class DocumentVersion(BaseModel):
    """One uploaded version. Append-only for the runtime role: a version is never changed. Name,
    type and size are read from the stored file."""

    document = models.ForeignKey(Document, on_delete=models.PROTECT, related_name="versions")
    number = models.PositiveIntegerField()
    file_id = models.UUIDField()
    note = models.CharField(max_length=300, blank=True, default="")
    uploaded_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")

    class Meta:
        ordering = ("document_id", "-number")
        constraints = [
            models.UniqueConstraint(fields=["document", "number"], name="uniq_document_version")
        ]
