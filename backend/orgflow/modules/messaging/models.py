"""Messaging. Private: other modules do not import these models.

Messages of a conversation are numbered ``seq`` (their order) and carry ``rev``: the conversation's
change counter when they were last written, bumped by an edit, a deletion or a removal. Both are
assigned while the conversation row is locked, so numbers follow commit order and a client that
asks for "everything after N" cannot miss a row that commits late.
"""

from django.db import models

from orgflow.common.models import BaseModel, current_time


class Conversation(BaseModel):
    class Kind(models.TextChoices):
        DIRECT = "direct", "Direct"
        GROUP = "group", "Group"

    kind = models.CharField(max_length=8, choices=Kind.choices)
    title = models.CharField(max_length=120, blank=True, default="")
    created_by = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    archived = models.BooleanField(default=False)
    # "<smaller user id>:<larger user id>" of a direct conversation: one per pair.
    direct_key = models.CharField(max_length=80, null=True, blank=True, unique=True)  # noqa: DJ001
    change_counter = models.BigIntegerField(default=0)
    message_counter = models.BigIntegerField(default=0)
    last_activity_at = models.DateTimeField(default=current_time)

    class Meta:
        ordering = ("-last_activity_at", "id")
        indexes = [models.Index(fields=["-last_activity_at"], name="idx_conversation_activity")]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(kind__in=["direct", "group"]), name="chk_conversation_kind"
            ),
        ]


class Participant(BaseModel):
    class Role(models.TextChoices):
        MEMBER = "member", "Member"
        ADMIN = "admin", "Group admin"

    conversation = models.ForeignKey(
        Conversation, on_delete=models.PROTECT, related_name="participants"
    )
    user = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    role = models.CharField(max_length=8, choices=Role.choices, default=Role.MEMBER)
    joined_at = models.DateTimeField(default=current_time)
    left_at = models.DateTimeField(null=True, blank=True)
    # Messages up to this number were written before the person joined: they are not shown.
    visible_from_seq = models.BigIntegerField(default=0)
    last_read_seq = models.BigIntegerField(default=0)
    muted = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["conversation", "user"], name="uniq_participant"),
            models.CheckConstraint(
                condition=models.Q(role__in=["member", "admin"]), name="chk_participant_role"
            ),
        ]
        indexes = [models.Index(fields=["user", "left_at"], name="idx_participant_user")]


class Message(BaseModel):
    conversation = models.ForeignKey(
        Conversation, on_delete=models.PROTECT, related_name="messages"
    )
    sender = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    seq = models.BigIntegerField()
    rev = models.BigIntegerField()
    body = models.TextField(max_length=4000, blank=True, default="")
    reply_to = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="replies"
    )
    edited_at = models.DateTimeField(null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    deleted_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    # Set when a moderator removed the message; a person deleting their own leaves it empty.
    removal_reason = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ("conversation_id", "seq")
        constraints = [
            models.UniqueConstraint(fields=["conversation", "seq"], name="uniq_message_seq"),
        ]
        indexes = [
            models.Index(fields=["conversation", "rev"], name="idx_message_rev"),
            models.Index(fields=["sender", "-created_at"], name="idx_message_sender"),
        ]


class MessageEdit(BaseModel):
    """What a message said before an edit. Append-only for the runtime role."""

    message = models.ForeignKey(Message, on_delete=models.PROTECT, related_name="edits")
    body = models.TextField(max_length=4000)
    edited_at = models.DateTimeField(default=current_time)

    class Meta:
        ordering = ("edited_at", "id")
        indexes = [models.Index(fields=["message", "edited_at"], name="idx_message_edit")]


class MessageReport(BaseModel):
    class Status(models.TextChoices):
        OPEN = "open", "Open"
        REMOVED = "removed", "Message removed"
        DISMISSED = "dismissed", "Dismissed"

    message = models.ForeignKey(Message, on_delete=models.PROTECT, related_name="reports")
    reporter = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    reason = models.CharField(max_length=500)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    handled_by = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    handled_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ("-created_at", "id")
        constraints = [
            models.UniqueConstraint(fields=["message", "reporter"], name="uniq_message_report"),
            models.CheckConstraint(
                condition=models.Q(status__in=["open", "removed", "dismissed"]),
                name="chk_message_report_status",
            ),
        ]
        indexes = [models.Index(fields=["status", "-created_at"], name="idx_message_report")]
