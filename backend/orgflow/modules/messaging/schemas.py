"""OpenAPI shapes of the Messaging API."""

from drf_spectacular.utils import inline_serializer
from rest_framework import serializers as s

from orgflow.common.shapes import AttachedFile, Obj, OptObj

Person = inline_serializer(
    "MessagingPerson",
    {
        "id": s.UUIDField(),
        "name": s.CharField(),
        "employee_id": s.UUIDField(allow_null=True),
        "job_title": s.CharField(),
    },
)
Message = inline_serializer(
    "Message",
    {
        "id": s.UUIDField(),
        "conversation_id": s.UUIDField(),
        "seq": s.IntegerField(),
        "rev": s.IntegerField(),
        "sender": Person,
        "mine": s.BooleanField(),
        "body": s.CharField(allow_blank=True),
        "deleted": s.BooleanField(),
        "removed_by_moderator": s.BooleanField(),
        "edited_at": s.DateTimeField(allow_null=True),
        "created_at": s.DateTimeField(),
        "reply_to": OptObj,
        "attachments": AttachedFile.__class__(many=True),
    },
)
Messages = inline_serializer(
    "MessagePage",
    {
        "results": Message.__class__(many=True),
        "has_more": s.BooleanField(),
        "cursor": s.IntegerField(),
    },
)
MessageWrite = inline_serializer(
    "MessageWrite",
    {
        "body": s.CharField(required=False, allow_blank=True),
        "reply_to_id": s.UUIDField(required=False, allow_null=True),
        "file_ids": s.ListField(child=s.UUIDField(), required=False),
    },
)
MessageEditWrite = inline_serializer("MessageEditWrite", {"body": s.CharField()})
Conversation = inline_serializer(
    "ConversationRow",
    {
        "id": s.UUIDField(),
        "kind": s.CharField(),
        "title": s.CharField(allow_blank=True),
        "peer": OptObj,
        "member_count": s.IntegerField(),
        "archived": s.BooleanField(),
        "muted": s.BooleanField(),
        "role": s.CharField(),
        "unread": s.IntegerField(),
        "last_message": OptObj,
        "last_activity_at": s.DateTimeField(),
    },
)
Conversations = inline_serializer(
    "ConversationList",
    {
        "server_time": s.DateTimeField(),
        "next_since": s.DateTimeField(),
        "results": Conversation.__class__(many=True),
    },
)
ConversationDetail = inline_serializer(
    "Conversation",
    {
        "id": s.UUIDField(),
        "kind": s.CharField(),
        "title": s.CharField(allow_blank=True),
        "archived": s.BooleanField(),
        "muted": s.BooleanField(),
        "role": s.CharField(),
        "members": s.ListField(child=s.DictField()),
        "can_manage": s.BooleanField(),
        "can_send": s.BooleanField(),
        "last_activity_at": s.DateTimeField(),
        "created_at": s.DateTimeField(),
    },
)
ConversationWrite = inline_serializer(
    "ConversationWrite",
    {
        "kind": s.ChoiceField(choices=["direct", "group"]),
        "user_id": s.UUIDField(required=False),
        "title": s.CharField(required=False),
        "member_ids": s.ListField(child=s.UUIDField(), required=False),
    },
)
ConversationPatch = inline_serializer(
    "ConversationPatch",
    {"title": s.CharField(required=False), "muted": s.BooleanField(required=False)},
)
MemberWrite = inline_serializer("ConversationMemberWrite", {"user_id": s.UUIDField()})
MemberPatch = inline_serializer(
    "ConversationMemberPatch", {"role": s.ChoiceField(choices=["member", "admin"])}
)
ReadWrite = inline_serializer("ConversationReadWrite", {"up_to_id": s.UUIDField(required=False)})
Summary = inline_serializer(
    "MessagingSummary",
    {"unread_messages": s.IntegerField(), "unread_conversations": s.IntegerField()},
)
Report = inline_serializer(
    "MessageReportRow",
    {
        "id": s.UUIDField(),
        "status": s.CharField(),
        "reason": s.CharField(),
        "reporter": Person,
        "created_at": s.DateTimeField(),
        "handled_at": s.DateTimeField(allow_null=True),
        "message": Obj,
    },
)
ReportWrite = inline_serializer("MessageReportWrite", {"reason": s.CharField()})
RemoveWrite = inline_serializer("MessageRemoveWrite", {"reason": s.CharField()})
Edit = inline_serializer(
    "MessageEditRow", {"id": s.UUIDField(), "body": s.CharField(), "edited_at": s.DateTimeField()}
)
Hit = inline_serializer(
    "MessageHit",
    {
        "id": s.UUIDField(),
        "conversation": Obj,
        "sender": Person,
        "body": s.CharField(),
        "created_at": s.DateTimeField(),
    },
)
