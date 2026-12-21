"""OpenAPI shapes of the Announcements API."""

from drf_spectacular.utils import inline_serializer
from rest_framework import serializers as s

from orgflow.common.shapes import Obj

_Target = inline_serializer(
    "AnnouncementTargetWrite",
    {
        "kind": s.ChoiceField(choices=["department", "branch", "role", "user"]),
        "id": s.UUIDField(),
    },
)
Row = inline_serializer(
    "AnnouncementRow",
    {
        "id": s.UUIDField(),
        "title": s.CharField(),
        "excerpt": s.CharField(),
        "status": s.CharField(),
        "audience": s.CharField(),
        "pinned": s.BooleanField(),
        "requires_acknowledgement": s.BooleanField(),
        "publish_at": s.DateTimeField(allow_null=True),
        "published_at": s.DateTimeField(allow_null=True),
        "expires_at": s.DateTimeField(allow_null=True),
        "is_expired": s.BooleanField(),
        "author": Obj,
        "read": s.BooleanField(),
        "acknowledged": s.BooleanField(),
        "created_at": s.DateTimeField(),
    },
)
Detail = inline_serializer(
    "Announcement",
    {
        "id": s.UUIDField(),
        "title": s.CharField(),
        "body": s.CharField(),
        "status": s.CharField(),
        "audience": s.CharField(),
        "targets": s.ListField(child=s.DictField()),
        "pinned": s.BooleanField(),
        "requires_acknowledgement": s.BooleanField(),
        "publish_at": s.DateTimeField(allow_null=True),
        "published_at": s.DateTimeField(allow_null=True),
        "expires_at": s.DateTimeField(allow_null=True),
        "is_expired": s.BooleanField(),
        "author": Obj,
        "attachments": s.ListField(child=s.DictField()),
        "read": s.BooleanField(),
        "read_at": s.DateTimeField(allow_null=True),
        "acknowledged": s.BooleanField(),
        "acknowledged_at": s.DateTimeField(allow_null=True),
        "notified": s.IntegerField(),
        "can_edit": s.BooleanField(),
        "can_publish": s.BooleanField(),
        "can_unschedule": s.BooleanField(),
        "can_archive": s.BooleanField(),
        "can_delete": s.BooleanField(),
        "can_see_report": s.BooleanField(),
        "created_at": s.DateTimeField(),
    },
)
Write = inline_serializer(
    "AnnouncementWrite",
    {
        "title": s.CharField(required=False),
        "body": s.CharField(required=False),
        "audience": s.ChoiceField(choices=["organization", "targeted"], required=False),
        "targets": s.ListField(child=_Target, required=False),
        "pinned": s.BooleanField(required=False),
        "requires_acknowledgement": s.BooleanField(required=False),
        "expires_at": s.DateTimeField(required=False, allow_null=True),
    },
)
PublishWrite = inline_serializer(
    "AnnouncementPublishWrite", {"publish_at": s.DateTimeField(required=False, allow_null=True)}
)
Summary = inline_serializer(
    "AnnouncementSummary", {"unread": s.IntegerField(), "to_acknowledge": s.IntegerField()}
)
MyState = inline_serializer(
    "AnnouncementMyState",
    {
        "read_at": s.DateTimeField(allow_null=True),
        "acknowledged_at": s.DateTimeField(allow_null=True),
    },
)
Report = inline_serializer(
    "AnnouncementReport",
    {
        "audience": s.IntegerField(),
        "read": s.IntegerField(),
        "acknowledged": s.IntegerField(),
        "requires_acknowledgement": s.BooleanField(),
        "notified": s.IntegerField(),
        "departments": s.ListField(child=s.DictField()),
    },
)
Reader = inline_serializer(
    "AnnouncementReader",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "employee_id": s.UUIDField(allow_null=True),
        "job_title": s.CharField(),
        "department": s.CharField(allow_null=True),
        "branch": s.CharField(allow_null=True),
        "read_at": s.DateTimeField(allow_null=True),
        "acknowledged_at": s.DateTimeField(allow_null=True),
    },
)
