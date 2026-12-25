"""File metadata (BR-90). The bytes live behind ``FileStorage``; a row never holds content.
Private: other modules use ``orgflow.modules.files.interface``."""

from django.db import models

from orgflow.common.models import BaseModel


class FileObject(BaseModel):
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        PURGED = "purged", "Purged"

    # Server-generated key under the storage root; never derived from the client's file name.
    storage_key = models.CharField(max_length=120, unique=True)
    original_name = models.CharField(max_length=200)
    content_type = models.CharField(max_length=100)  # from the sniffed content, not the client
    size = models.PositiveBigIntegerField()
    sha256 = models.CharField(max_length=64)
    purpose = models.CharField(max_length=100)
    # None: a public upload (an applicant without an account); see ``upload_public``.
    uploaded_by = models.ForeignKey(
        "accounts.User",
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="uploaded_files",
    )
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.ACTIVE)

    class Meta:
        indexes = [models.Index(fields=["created_at"], name="idx_fileobject_created")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=["active", "purged"]), name="chk_fileobject_status"
            ),
            models.CheckConstraint(condition=models.Q(size__gte=0), name="chk_fileobject_size"),
        ]

    def __str__(self) -> str:
        return f"{self.original_name} ({self.pk})"


class FileLink(BaseModel):
    """Attaches a file to a record of the owning module. The file inherits that record's access
    rules (BR-91): the owner's FileAccessPolicy decides who may read it."""

    file = models.ForeignKey(FileObject, on_delete=models.PROTECT, related_name="links")
    owner_module = models.CharField(max_length=50)
    owner_type = models.CharField(max_length=100)
    owner_id = models.CharField(max_length=100)
    purpose = models.CharField(max_length=100)

    class Meta:
        indexes = [models.Index(fields=["owner_type", "owner_id"], name="idx_filelink_owner")]
        constraints = [
            models.UniqueConstraint(
                fields=["file", "owner_type", "owner_id"], name="uniq_filelink_file_owner"
            )
        ]
