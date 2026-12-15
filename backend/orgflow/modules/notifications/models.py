"""In-app notifications. Private: other modules use ``orgflow.modules.notifications.interface``."""

from django.db import models

from orgflow.common.models import BaseModel, current_time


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


class PushDevice(BaseModel):
    """One app installation that may receive push messages for ``user`` (DR-07).

    ``token`` is the native FCM registration token or an Expo push token (``kind``). It addresses
    the device, so it is never written to the audit log, application logs or job arguments, and
    never returned by the API. ``token_hash`` (SHA-256) carries the uniqueness, because FCM tokens
    can be longer than a btree index entry allows. A device is tied to the mobile session it
    registered from: once that session is revoked (sign-out, deactivation, password reset) the
    device stops receiving pushes."""

    user = models.ForeignKey("accounts.User", on_delete=models.CASCADE, related_name="push_devices")
    session = models.ForeignKey(
        "accounts.AuthSession", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # The column keeps its first name (expo_token): renaming it would break a code rollback.
    token = models.TextField(db_column="expo_token")
    # Nullable so that rows written by the previous release (which knows no hash) are accepted
    # after a code rollback; the current code always sets it (PostgreSQL treats NULLs as distinct).
    token_hash = models.CharField(max_length=64, unique=True, null=True, blank=True)
    kind = models.CharField(max_length=10, db_default="expo")  # fcm | expo
    platform = models.CharField(max_length=20, default="android")
    app_version = models.CharField(max_length=32, blank=True, default="")
    last_seen_at = models.DateTimeField(default=current_time)
    is_active = models.BooleanField(default=True)

    class Meta:
        indexes = [models.Index(fields=["user", "is_active"], name="idx_pushdevice_user")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(platform__in=["android", "ios"]), name="chk_pushdevice_platform"
            ),
            models.CheckConstraint(
                condition=models.Q(kind__in=["fcm", "expo"]), name="chk_pushdevice_kind"
            ),
        ]

    def __str__(self) -> str:
        return f"push device {self.pk} of {self.user_id}"


class PushDelivery(BaseModel):
    """One push message sent for one notification to one device. It remembers what was sent, so a
    retried job never sends twice, and holds the Expo ticket until its receipt is checked (FCM
    answers at once, so it has no ticket)."""

    notification = models.ForeignKey(Notification, on_delete=models.CASCADE, related_name="+")
    device = models.ForeignKey(PushDevice, on_delete=models.CASCADE, related_name="deliveries")
    ticket_id = models.CharField(max_length=100, blank=True, default="")
    status = models.CharField(max_length=10, default="sent")  # sent | rejected
    receipt_checked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["notification", "device"], name="uniq_pushdelivery_notification_device"
            )
        ]
        indexes = [
            models.Index(
                fields=["created_at"],
                name="idx_pushdelivery_unchecked",
                condition=models.Q(ticket_id__gt="", receipt_checked_at__isnull=True),
            )
        ]
