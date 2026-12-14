"""In-app notifications. Private: other modules use ``orgflow.modules.notifications.interface``."""

from django.db import models

from orgflow.common.models import BaseModel


class Notification(BaseModel):
    recipient = models.ForeignKey(
        "accounts.User", on_delete=models.CASCADE, related_name="notifications"
    )
    # The consuming module the notification is about; hidden once that module is disabled.
    source_module = models.CharField(max_length=50)
    kind = models.CharField(max_length=80)
    subject_type = models.CharField(max_length=100, blank=True, default="")
    subject_id = models.CharField(max_length=100, blank=True, default="")
    title = models.CharField(max_length=200)
    body = models.CharField(max_length=500, blank=True, default="")
    # An application path such as /approvals/<id>; never an absolute URL.
    link = models.CharField(max_length=300, blank=True, default="")
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "-id")
        indexes = [
            models.Index(fields=["recipient", "-created_at"], name="idx_notification_recipient"),
            models.Index(
                fields=["recipient"],
                name="idx_notification_unread",
                condition=models.Q(read_at__isnull=True),
            ),
        ]
