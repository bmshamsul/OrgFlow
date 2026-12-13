"""``AuditEntry``: append-only (BR-96). Code refuses updates and deletes; the database grants refuse
them for the runtime role (migration 0002 and deploy/db-grants.sql)."""

from typing import Any, ClassVar

from django.db import models

from orgflow.common.models import current_time
from orgflow.common.uuid7 import uuid7


class AppendOnlyError(RuntimeError):
    """Audit entries cannot be changed or deleted."""


class AuditEntryQuerySet(models.QuerySet["AuditEntry"]):
    def update(self, **kwargs: Any) -> int:
        raise AppendOnlyError("audit entries are append-only")

    def delete(self) -> tuple[int, dict[str, int]]:
        raise AppendOnlyError("audit entries are append-only")


class AuditEntry(models.Model):
    class Severity(models.TextChoices):
        INFO = "info", "Info"
        SECURITY = "security", "Security"

    class ActorType(models.TextChoices):
        USER = "user", "User"
        SYSTEM = "system", "System"

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    at = models.DateTimeField(default=current_time, editable=False)
    actor_type = models.CharField(max_length=10, choices=ActorType.choices)
    # Users arrive in P1-E; the column becomes a foreign key then (expand migration).
    actor_user_id = models.UUIDField(null=True, blank=True)
    module = models.CharField(max_length=50)
    action = models.CharField(max_length=100)
    entity_type = models.CharField(max_length=100)
    entity_id = models.CharField(max_length=100)
    changes = models.JSONField(default=dict, blank=True)
    context = models.JSONField(default=dict, blank=True)
    severity = models.CharField(max_length=10, choices=Severity.choices, default=Severity.INFO)
    # NULL means "no request context" (commands, jobs), which differs from an empty value.
    request_id = models.CharField(max_length=64, null=True, blank=True)  # noqa: DJ001
    ip = models.GenericIPAddressField(null=True, blank=True)

    objects: ClassVar[models.Manager["AuditEntry"]] = AuditEntryQuerySet.as_manager()

    class Meta:
        ordering = ("-at",)
        indexes = [
            models.Index(fields=["entity_type", "entity_id", "-at"], name="idx_audit_entity_at"),
            models.Index(fields=["actor_user_id", "-at"], name="idx_audit_actor_at"),
            models.Index(fields=["at"], name="idx_audit_at"),
            models.Index(
                fields=["-at"],
                name="idx_audit_security_at",
                condition=models.Q(severity="security"),
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(severity__in=["info", "security"]), name="chk_audit_severity"
            ),
            models.CheckConstraint(
                condition=models.Q(actor_type__in=["user", "system"]), name="chk_audit_actor_type"
            ),
            models.CheckConstraint(
                condition=models.Q(actor_type="system", actor_user_id__isnull=True)
                | models.Q(actor_type="user", actor_user_id__isnull=False),
                name="chk_audit_actor_consistent",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.at:%Y-%m-%dT%H:%M:%SZ} {self.action} {self.entity_type}:{self.entity_id}"

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not self._state.adding:
            raise AppendOnlyError("audit entries are append-only")
        kwargs["force_insert"] = True
        super().save(*args, **kwargs)

    def delete(self, *args: Any, **kwargs: Any) -> tuple[int, dict[str, int]]:
        raise AppendOnlyError("audit entries are append-only")
