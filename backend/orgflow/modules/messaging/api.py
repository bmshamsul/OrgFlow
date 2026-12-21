"""HTTP API of Messaging.

Conversations are read by their members only: anybody else, the Administrator included, gets "not
found". Clients poll ``GET /messaging/conversations?since=`` for what changed and
``GET /messaging/conversations/{id}/messages?changed_since=`` for new, edited and removed messages;
a push (without text) tells a sleeping phone to look.
"""

import datetime as dt
from typing import Any

from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common import clock
from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    choice_param,
    page,
    paged,
    params,
    plain,
    query,
)
from orgflow.common.errors import InvalidFilter, ValidationFailed
from orgflow.common.inputs import fail, moment
from orgflow.common.schema import error_response
from orgflow.common.shapes import ACTION, READ, Done
from orgflow.modules.messaging import bodies, policies, schemas, services
from orgflow.modules.messaging.models import Conversation, MessageReport
from orgflow.modules.modules.interface import AUTHENTICATED, DeclaredAPIView, RequiresPermission

OVERLAP = dt.timedelta(seconds=5)
MAX_LIST = 200


class _View(DeclaredAPIView):
    module = "messaging"


def _detail(request: Request, conversation_id: Any) -> Response:
    conversation, person = services.membership(request.user, conversation_id)
    return Response(plain(bodies.conversation_detail(conversation, person, request.user)))


class ConversationListView(_View):
    access = {"GET": RequiresPermission(policies.SEND), "POST": RequiresPermission(policies.SEND)}

    @extend_schema(
        operation_id="messagingConversationsList",
        summary="My conversations, newest first, with unread counts (poll with since)",
        parameters=params(
            ("since", str, "Only conversations with activity from this time (ISO 8601)")
        ),
        responses={200: schemas.Conversations},
    )
    def get(self, request: Request) -> Response:
        found = query(request, {"since"})
        since = moment(found.get("since"), "since")
        server_time = clock.now()
        rows = list(services.my_conversations(request.user, since=since)[:MAX_LIST])
        return Response(
            plain(
                {
                    "server_time": server_time,
                    # Ask again from a few seconds earlier, so a change that committed while this
                    # answer was being built is not missed; clients drop what they already have.
                    "next_since": server_time - OVERLAP,
                    "results": bodies.conversations(rows, request.user),
                }
            )
        )

    @extend_schema(
        operation_id="messagingConversationsCreate",
        summary="Start a direct conversation (or open the existing one) or a group",
        request=schemas.ConversationWrite,
        responses={
            201: schemas.ConversationDetail,
            200: schemas.ConversationDetail,
            400: error_response("VALIDATION_ERROR"),
        },
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        kind = data.get("kind")
        if kind == Conversation.Kind.DIRECT:
            made = services.start_direct(request.user, data.get("user_id"))
            status = 201 if getattr(made, "just_created", False) else 200
        elif kind == Conversation.Kind.GROUP:
            made = services.create_group(request.user, data)
            status = 201
        else:
            raise fail("kind", "INVALID", "Choose direct or group.")
        response = _detail(request, made.pk)
        response.status_code = status
        return response


class SummaryView(_View):
    access = RequiresPermission(policies.SEND)

    @extend_schema(
        operation_id="messagingSummary",
        summary="How many messages and conversations are unread (for the badge)",
        responses={200: schemas.Summary},
    )
    def get(self, request: Request) -> Response:
        return Response(services.summary(request.user))


class PeopleView(_View):
    access = RequiresPermission(policies.SEND)

    @extend_schema(
        operation_id="messagingPeople",
        summary="People I can start a conversation with",
        parameters=PAGE_DOC + params(("q", str, "Part of a name")),
        responses={200: paged("MessagingPeoplePage", schemas.Person)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"q"})
        from orgflow.common.shapes import person

        return page(
            request,
            self,
            services.people(request.user, found.get("q", "")),
            lambda u: plain(person(u)),
        )


class ConversationDetailView(_View):
    access = {
        "GET": RequiresPermission(policies.SEND),
        "PATCH": RequiresPermission(policies.SEND),
    }

    @extend_schema(
        operation_id="messagingConversationsGet",
        summary="One conversation with its members",
        responses={200: schemas.ConversationDetail, **READ},
    )
    def get(self, request: Request, conversation_id: str) -> Response:
        return _detail(request, conversation_id)

    @extend_schema(
        operation_id="messagingConversationsUpdate",
        summary="Rename a group (admins) or mute or unmute a conversation (members)",
        request=schemas.ConversationPatch,
        responses={200: schemas.ConversationDetail, **ACTION},
    )
    def patch(self, request: Request, conversation_id: str) -> Response:
        data = body(request)
        unknown = sorted(set(data) - {"title", "muted"})
        if unknown:
            raise ValidationFailed(
                details=[
                    {"field": n, "code": "UNKNOWN", "message": "Not allowed."} for n in unknown
                ]
            )
        if "title" in data:
            services.rename(request.user, conversation_id, data)
        if "muted" in data:
            services.set_muted(request.user, conversation_id, data["muted"])
        return _detail(request, conversation_id)


class _Action(_View):
    access = RequiresPermission(policies.SEND)


class ConversationArchiveView(_Action):
    @extend_schema(
        operation_id="messagingConversationsArchive",
        summary="Archive a group (nobody can write in it any more)",
        request=None,
        responses={200: schemas.ConversationDetail, **ACTION},
    )
    def post(self, request: Request, conversation_id: str) -> Response:
        services.archive_group(request.user, conversation_id)
        return _detail(request, conversation_id)


class ConversationLeaveView(_Action):
    @extend_schema(
        operation_id="messagingConversationsLeave",
        summary="Leave a group",
        request=None,
        responses={204: None, **ACTION},
    )
    def post(self, request: Request, conversation_id: str) -> Response:
        services.leave(request.user, conversation_id)
        return Response(status=204)


class ConversationReadView(_Action):
    @extend_schema(
        operation_id="messagingConversationsRead",
        summary="Mark the conversation as read (up to a message, or all)",
        request=schemas.ReadWrite,
        responses={200: Done, **ACTION},
    )
    def post(self, request: Request, conversation_id: str) -> Response:
        data = body(request) if request.data else {}
        services.mark_read(request.user, conversation_id, data.get("up_to_id"))
        return Response({"ok": True})


class MembersView(_Action):
    @extend_schema(
        operation_id="messagingMembersAdd",
        summary="Add a person to a group (admins)",
        request=schemas.MemberWrite,
        responses={200: schemas.ConversationDetail, **ACTION},
    )
    def post(self, request: Request, conversation_id: str) -> Response:
        services.add_member(request.user, conversation_id, body(request).get("user_id"))
        return _detail(request, conversation_id)


class MemberDetailView(_Action):
    @extend_schema(
        operation_id="messagingMembersUpdate",
        summary="Make a member an admin, or an admin a member (admins)",
        request=schemas.MemberPatch,
        responses={200: schemas.ConversationDetail, **ACTION},
    )
    def patch(self, request: Request, conversation_id: str, user_id: str) -> Response:
        services.set_role(request.user, conversation_id, user_id, body(request).get("role"))
        return _detail(request, conversation_id)

    @extend_schema(
        operation_id="messagingMembersRemove",
        summary="Remove a person from a group (admins)",
        responses={204: None, **ACTION},
    )
    def delete(self, request: Request, conversation_id: str, user_id: str) -> Response:
        services.remove_member(request.user, conversation_id, user_id)
        return Response(status=204)


class MessageListView(_Action):
    @extend_schema(
        operation_id="messagingMessagesList",
        summary="Messages of a conversation, oldest first",
        parameters=params(
            ("after", str, "Message id: only messages written after it"),
            ("before", str, "Message id: the page of messages written before it"),
            ("changed_since", int, "Cursor: messages written, edited or removed since"),
            ("limit", int, "At most this many (default 50, maximum 100)"),
        ),
        responses={200: schemas.Messages, **READ},
    )
    def get(self, request: Request, conversation_id: str) -> Response:
        found = query(request, {"after", "before", "changed_since", "limit"})
        try:
            limit = int(found["limit"]) if found.get("limit") else 50
            since = int(found["changed_since"]) if found.get("changed_since") else None
        except ValueError:
            raise InvalidFilter(
                details=[{"field": "limit", "code": "INVALID", "message": "Use whole numbers."}]
            ) from None
        modes = [n for n in ("after", "before", "changed_since") if found.get(n)]
        if len(modes) > 1:
            raise InvalidFilter(
                details=[
                    {
                        "field": modes[1],
                        "code": "INVALID",
                        "message": "Use only one of after, before and changed_since.",
                    }
                ]
            )
        rows, more, cursor = services.messages_for(
            request.user,
            conversation_id,
            after_id=found.get("after"),
            before_id=found.get("before"),
            changed_since=since,
            limit=limit,
        )
        return Response(
            plain(
                {
                    "results": bodies.messages(
                        rows,
                        request.user,
                        visible_from=services.membership(request.user, conversation_id)[
                            1
                        ].visible_from_seq,
                    ),
                    "has_more": more,
                    "cursor": cursor,
                }
            )
        )

    @extend_schema(
        operation_id="messagingMessagesSend",
        summary="Send a message (files are uploaded first, purpose messaging.attachment)",
        request=schemas.MessageWrite,
        responses={201: schemas.Message, **ACTION},
    )
    def post(self, request: Request, conversation_id: str) -> Response:
        sent = services.send(request.user, conversation_id, body(request))
        shown = services.message_in(request.user, sent.pk)[0]
        return Response(plain(bodies.messages([_fresh(shown)], request.user)[0]), status=201)


def _fresh(message: Any) -> Any:
    from orgflow.modules.messaging.models import Message

    return Message.objects.select_related(
        "sender", "sender__employee", "reply_to", "reply_to__sender", "reply_to__sender__employee"
    ).get(pk=message.pk)


class MessageDetailView(_Action):
    @extend_schema(
        operation_id="messagingMessagesEdit",
        summary="Change my message (the earlier text is kept)",
        request=schemas.MessageEditWrite,
        responses={200: schemas.Message, **ACTION},
    )
    def patch(self, request: Request, message_id: str) -> Response:
        changed = services.edit(request.user, message_id, body(request))
        return Response(plain(bodies.messages([_fresh(changed)], request.user)[0]))

    @extend_schema(
        operation_id="messagingMessagesDelete",
        summary="Delete my message (it stays in the conversation as deleted)",
        responses={200: schemas.Message, **ACTION},
    )
    def delete(self, request: Request, message_id: str) -> Response:
        gone = services.delete(request.user, message_id)
        return Response(plain(bodies.messages([_fresh(gone)], request.user)[0]))


class MessageHistoryView(_Action):
    @extend_schema(
        operation_id="messagingMessagesHistory",
        summary="The earlier texts of my message",
        responses={200: schemas.Edit.__class__(many=True), **READ},
    )
    def get(self, request: Request, message_id: str) -> Response:
        return Response(plain(bodies.history(services.edit_history(request.user, message_id))))


class MessageReportView(_Action):
    @extend_schema(
        operation_id="messagingMessagesReport",
        summary="Report a message to the moderators",
        request=schemas.ReportWrite,
        responses={201: Done, **ACTION},
    )
    def post(self, request: Request, message_id: str) -> Response:
        services.report(request.user, message_id, body(request))
        return Response({"ok": True}, status=201)


class MessageRemoveView(_View):
    access = RequiresPermission(policies.MODERATE)

    @extend_schema(
        operation_id="messagingMessagesRemove",
        summary="Remove a reported message (moderators)",
        request=schemas.RemoveWrite,
        responses={200: Done, **ACTION},
    )
    def post(self, request: Request, message_id: str) -> Response:
        services.remove_message(request.user, message_id, body(request))
        return Response({"ok": True})


class ReportListView(_View):
    access = RequiresPermission(policies.MODERATE)

    @extend_schema(
        operation_id="messagingReportsList",
        summary="Reported messages (moderators)",
        parameters=PAGE_DOC + params(("status", str, "open, removed, dismissed or all")),
        responses={200: paged("MessageReportPage", schemas.Report)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"status"})
        status = choice_param(
            found, "status", (*MessageReport.Status.values, "all"), MessageReport.Status.OPEN
        )
        rows = services.reports(request.user, "" if status == "all" else status)
        return page(request, self, rows, bodies.report_row)


class ReportDismissView(_View):
    access = RequiresPermission(policies.MODERATE)

    @extend_schema(
        operation_id="messagingReportsDismiss",
        summary="Close a report without removing the message (moderators)",
        request=None,
        responses={200: Done, **ACTION},
    )
    def post(self, request: Request, report_id: str) -> Response:
        services.dismiss_report(request.user, report_id, {})
        return Response({"ok": True})


class SearchView(_Action):
    @extend_schema(
        operation_id="messagingSearch",
        summary="Search the messages of my conversations",
        parameters=PAGE_DOC
        + params(
            ("q", str, "Words to find (two letters at least)"),
            ("conversation", str, "Only this conversation"),
        ),
        responses={200: paged("MessageHitPage", schemas.Hit)},
    )
    def get(self, request: Request) -> Response:
        found = query(request, PAGE_PARAMS | {"q", "conversation"})
        rows = services.search(request.user, found.get("q", ""), found.get("conversation"))
        return page(request, self, rows, lambda m: plain(bodies.hit(m, request.user)))


__all__ = ["AUTHENTICATED"]
