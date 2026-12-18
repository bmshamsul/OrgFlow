"""JSON shapes of the Messaging API."""

from collections.abc import Sequence
from typing import Any

from orgflow.common.shapes import file_body, person
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.messaging import policies, services
from orgflow.modules.messaging.models import Conversation, Message, MessageReport, Participant

EXCERPT = 100


def _excerpt(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= EXCERPT else flat[: EXCERPT - 1].rstrip() + "…"


def member(row: Participant, viewer: Any = None) -> dict[str, Any]:
    """A member; whether they muted the conversation is private to them."""
    body = person(row.user) or {}
    body.update({"role": row.role, "joined_at": row.joined_at})
    if viewer is not None and row.user_id == viewer.pk:
        body["muted"] = row.muted
    return body


def _reply(reply: Message | None, visible_from: int | None) -> dict[str, Any] | None:
    if reply is None:
        return None
    if visible_from is not None and reply.seq <= visible_from:
        # Written before the reader joined: never shown, not even as a quote.
        return {"id": None, "sender": None, "excerpt": "", "deleted": False, "unavailable": True}
    return {
        "id": reply.pk,
        "sender": person(reply.sender),
        "excerpt": "" if reply.deleted_at else _excerpt(reply.body),
        "deleted": reply.deleted_at is not None,
        "unavailable": False,
    }


def messages(
    rows: Sequence[Message],
    user: Any,
    *,
    visible_from: int | None = None,
    with_files: bool = True,
) -> list[dict[str, Any]]:
    """Messages with their senders, replies and attachments (a fixed number of queries).

    ``visible_from``: the reader's join mark; a quoted message at or before it is hidden."""
    files = (
        links_of_many(policies.ATTACHMENT_OWNER, [m.pk for m in rows if not m.deleted_at])
        if with_files
        else {}
    )
    out = []
    for m in rows:
        out.append(
            {
                "id": m.pk,
                "conversation_id": m.conversation_id,
                "seq": m.seq,
                "rev": m.rev,
                "sender": person(m.sender),
                "mine": m.sender_id == user.pk,
                "body": m.body,
                "deleted": m.deleted_at is not None,
                "removed_by_moderator": bool(m.removal_reason),
                "edited_at": m.edited_at,
                "created_at": m.created_at,
                "reply_to": _reply(m.reply_to, visible_from),
                "attachments": [file_body(f) for f in files.get(str(m.pk), [])],
            }
        )
    return out


def _title(c: Conversation, peer: Any) -> str:
    if c.kind == Conversation.Kind.GROUP:
        return c.title
    return str((person(peer) or {}).get("name", ""))


def conversations(rows: Sequence[Participant], user: Any) -> list[dict[str, Any]]:
    """A page of the caller's conversations (a fixed number of queries)."""
    members = services.members_of([r.conversation_id for r in rows])
    newest_of: dict[Any, Any] = {r.pk: getattr(r, "newest_id", None) for r in rows}
    wanted: list[Any] = [i for i in newest_of.values() if i is not None]
    newest: dict[Any, Message] = {
        m.pk: m
        for m in Message.objects.filter(pk__in=wanted).select_related(
            "sender",
            "sender__employee",
            "reply_to",
            "reply_to__sender",
            "reply_to__sender__employee",
        )
    }
    out = []
    for r in rows:
        c = r.conversation
        people = members.get(c.pk, [])
        peer = next((p.user for p in people if p.user_id != user.pk), None)
        last = newest.get(newest_of[r.pk])
        shown = None
        if last is not None:
            shown = messages([last], user, with_files=False)[0]
            shown["reply_to"] = None
        out.append(
            {
                "id": c.pk,
                "kind": c.kind,
                "title": _title(c, peer),
                "peer": person(peer) if c.kind == Conversation.Kind.DIRECT else None,
                "member_count": len(people),
                "archived": c.archived,
                "muted": r.muted,
                "role": r.role,
                "unread": getattr(r, "unread", 0),
                "last_message": shown,
                "last_activity_at": c.last_activity_at,
            }
        )
    return out


def conversation_detail(c: Conversation, mine: Participant, user: Any) -> dict[str, Any]:
    people = services.members_of([c.pk]).get(c.pk, [])
    peer = next((p.user for p in people if p.user_id != user.pk), None)
    admin = mine.role == Participant.Role.ADMIN and c.kind == Conversation.Kind.GROUP
    return {
        "id": c.pk,
        "kind": c.kind,
        "title": _title(c, peer),
        "archived": c.archived,
        "muted": mine.muted,
        "role": mine.role,
        "members": [member(p, user) for p in people],
        "can_manage": admin and not c.archived,
        "can_send": not c.archived,
        "last_activity_at": c.last_activity_at,
        "created_at": c.created_at,
    }


def history(rows: Sequence[Any]) -> list[dict[str, Any]]:
    return [{"id": e.pk, "body": e.body, "edited_at": e.edited_at} for e in rows]


def report_row(r: MessageReport) -> dict[str, Any]:
    m = r.message
    return {
        "id": r.pk,
        "status": r.status,
        "reason": r.reason,
        "reporter": person(r.reporter),
        "created_at": r.created_at,
        "handled_at": r.handled_at,
        "message": {
            "id": m.pk,
            # Only an open report shows the text; once handled the moderator reads nothing.
            "body": m.body if r.status == MessageReport.Status.OPEN else "",
            "deleted": m.deleted_at is not None,
            "sender": person(m.sender),
            "written_at": m.created_at,
            "conversation": {
                "id": m.conversation_id,
                "kind": m.conversation.kind,
                "title": m.conversation.title,
            },
        },
    }


def hit(m: Message, user: Any) -> dict[str, Any]:
    c = m.conversation
    return {
        "id": m.pk,
        "conversation": {"id": c.pk, "kind": c.kind, "title": c.title},
        "sender": person(m.sender),
        "mine": m.sender_id == user.pk,
        "body": m.body,
        "created_at": m.created_at,
    }
