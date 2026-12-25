"""OpenAPI shapes of the Calendar API."""

from drf_spectacular.utils import inline_serializer
from rest_framework import serializers as s

from orgflow.common.shapes import Obj, OptObj

Occurrence = inline_serializer(
    "CalendarOccurrence",
    {
        "id": s.UUIDField(),
        "title": s.CharField(),
        "location": s.CharField(allow_blank=True),
        "all_day": s.BooleanField(),
        "start": s.DateTimeField(),
        "end": s.DateTimeField(),
        "start_date": s.DateField(required=False),
        "end_date": s.DateField(required=False),
        "calendar": Obj,
        "recurrence": s.CharField(),
        "organizer": OptObj,
        "my_response": s.CharField(allow_null=True),
        "source": OptObj,
    },
)
Feed = inline_serializer(
    "CalendarFeed",
    {
        "time_zone": s.CharField(),
        "from": s.DateField(),
        "to": s.DateField(),
        "events": Occurrence.__class__(many=True),
        "holidays": s.ListField(child=s.DictField()),
        "leave": s.ListField(child=s.DictField()),
        "tasks": s.ListField(child=s.DictField()),
    },
)
Event = inline_serializer(
    "CalendarEvent",
    {
        "id": s.UUIDField(),
        "title": s.CharField(),
        "description": s.CharField(allow_blank=True),
        "location": s.CharField(allow_blank=True),
        "all_day": s.BooleanField(),
        "start": s.DateTimeField(),
        "end": s.DateTimeField(),
        "start_date": s.DateField(required=False),
        "end_date": s.DateField(required=False),
        "calendar": Obj,
        "recurrence": s.CharField(),
        "recurrence_until": s.DateField(allow_null=True),
        "reminder_minutes": s.IntegerField(allow_null=True),
        "time_zone": s.CharField(),
        "my_response": s.CharField(allow_null=True),
        "my_reminder_minutes": s.IntegerField(allow_null=True),
        "source": OptObj,
        "organizer": OptObj,
        "can_edit": s.BooleanField(),
        "can_invite": s.BooleanField(),
        "invitees": s.ListField(child=s.DictField()),
        "created_at": s.DateTimeField(),
    },
)
_Recurrence = inline_serializer(
    "CalendarRecurrenceWrite",
    {
        "kind": s.ChoiceField(choices=["none", "daily", "weekly", "monthly"]),
        "until": s.DateField(required=False, allow_null=True),
    },
)
EventWrite = inline_serializer(
    "CalendarEventWrite",
    {
        "title": s.CharField(required=False),
        "description": s.CharField(required=False, allow_blank=True),
        "location": s.CharField(required=False, allow_blank=True),
        "calendar": s.ChoiceField(
            choices=["personal", "organization", "department"], required=False
        ),
        "department_id": s.UUIDField(required=False),
        "all_day": s.BooleanField(required=False),
        "start": s.DateTimeField(required=False),
        "end": s.DateTimeField(required=False),
        "start_date": s.DateField(required=False),
        "end_date": s.DateField(required=False),
        "recurrence": _Recurrence,
        "reminder_minutes": s.IntegerField(required=False, allow_null=True),
        "invitee_ids": s.ListField(child=s.UUIDField(), required=False),
    },
)
InviteWrite = inline_serializer(
    "CalendarInviteWrite", {"user_ids": s.ListField(child=s.UUIDField())}
)
RespondWrite = inline_serializer(
    "CalendarRespondWrite",
    {
        "response": s.ChoiceField(choices=["accepted", "declined", "tentative"], required=False),
        "reminder_minutes": s.IntegerField(required=False, allow_null=True),
    },
)
Invitation = inline_serializer(
    "CalendarInvitation",
    {
        "id": s.UUIDField(),
        "title": s.CharField(),
        "start": s.DateTimeField(),
        "end": s.DateTimeField(),
        "all_day": s.BooleanField(),
        "calendar": Obj,
        "organizer": OptObj,
        "response": s.CharField(),
    },
)
