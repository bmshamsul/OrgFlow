"""Calendar. Private: other modules do not import these models. All times are stored in UTC."""

from django.db import models

from orgflow.common.models import BaseModel


class Calendar(BaseModel):
    class Kind(models.TextChoices):
        PERSONAL = "personal", "Personal"
        ORGANIZATION = "organization", "Organization"
        DEPARTMENT = "department", "Department"

    kind = models.CharField(max_length=12, choices=Kind.choices)
    owner = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    department = models.ForeignKey(
        "organization.Department", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["owner"], condition=models.Q(kind="personal"), name="uniq_calendar_personal"
            ),
            models.UniqueConstraint(
                fields=["department"],
                condition=models.Q(kind="department"),
                name="uniq_calendar_department",
            ),
            models.UniqueConstraint(
                fields=["kind"],
                condition=models.Q(kind="organization"),
                name="uniq_calendar_organization",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(kind="personal", owner__isnull=False, department__isnull=True)
                    | models.Q(kind="department", department__isnull=False, owner__isnull=True)
                    | models.Q(kind="organization", owner__isnull=True, department__isnull=True)
                ),
                name="chk_calendar_shape",
            ),
        ]


class Event(BaseModel):
    class Recurrence(models.TextChoices):
        NONE = "none", "Does not repeat"
        DAILY = "daily", "Every day"
        WEEKLY = "weekly", "Every week"
        MONTHLY = "monthly", "Every month"

    calendar = models.ForeignKey(Calendar, on_delete=models.PROTECT, related_name="events")
    title = models.CharField(max_length=200)
    description = models.TextField(max_length=4000, blank=True, default="")
    location = models.CharField(max_length=200, blank=True, default="")
    # UTC. An all-day event runs from local midnight of its first day to local midnight after its
    # last day (the end is exclusive).
    start = models.DateTimeField()
    end = models.DateTimeField()
    all_day = models.BooleanField(default=False)
    organizer = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    recurrence = models.CharField(max_length=8, choices=Recurrence.choices, default=Recurrence.NONE)
    # The last day (organization time zone) an occurrence may start on; empty: no end.
    recurrence_until = models.DateField(null=True, blank=True)
    reminder_minutes = models.PositiveIntegerField(null=True, blank=True)
    # An event another module keeps on the calendar (an interview): ``source_module`` and
    # ``source_key`` name it, ``source_link`` is the in-app path back to it. Nobody edits such an
    # event in the calendar; the owning module changes and removes it.
    source_module = models.CharField(max_length=40, blank=True, default="")
    source_key = models.CharField(max_length=100, blank=True, default="")
    source_link = models.CharField(max_length=300, blank=True, default="")

    class Meta:
        ordering = ("start", "id")
        indexes = [
            models.Index(fields=["calendar", "start"], name="idx_event_calendar"),
            models.Index(fields=["start", "end"], name="idx_event_range"),
            models.Index(fields=["organizer"], name="idx_event_organizer"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=models.Q(end__gte=models.F("start")), name="chk_event_times"
            ),
            models.CheckConstraint(
                condition=models.Q(recurrence__in=["none", "daily", "weekly", "monthly"]),
                name="chk_event_recurrence",
            ),
            models.UniqueConstraint(
                fields=["source_module", "source_key"],
                condition=~models.Q(source_module=""),
                name="uniq_event_source",
            ),
        ]


class Invitation(BaseModel):
    class Response(models.TextChoices):
        PENDING = "pending", "Waiting for an answer"
        ACCEPTED = "accepted", "Accepted"
        DECLINED = "declined", "Declined"
        TENTATIVE = "tentative", "Maybe"

    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="invitations")
    invitee = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    response = models.CharField(max_length=10, choices=Response.choices, default=Response.PENDING)
    responded_at = models.DateTimeField(null=True, blank=True)
    # Overrides the event's reminder for this person.
    reminder_minutes = models.PositiveIntegerField(null=True, blank=True)

    class Meta:
        ordering = ("created_at", "id")
        constraints = [
            models.UniqueConstraint(fields=["event", "invitee"], name="uniq_invitation"),
            models.CheckConstraint(
                condition=models.Q(response__in=["pending", "accepted", "declined", "tentative"]),
                name="chk_invitation_response",
            ),
        ]
        indexes = [models.Index(fields=["invitee", "response"], name="idx_invitation_invitee")]


class ReminderSent(BaseModel):
    """Remembers that a person was reminded of one occurrence, so a repeated run sends nothing."""

    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="reminders")
    user = models.ForeignKey("accounts.User", on_delete=models.PROTECT, related_name="+")
    occurrence_start = models.DateTimeField()

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["event", "user", "occurrence_start"], name="uniq_event_reminder"
            )
        ]
