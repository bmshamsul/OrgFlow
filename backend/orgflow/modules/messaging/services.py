"""Messaging services: conversations, members, messages, reading state, search and moderation.

Every change to a conversation first locks the conversation row (an ordinary, updatable table), so
message numbers and change numbers follow commit order. Participants, messages and their edit
history are never locked with ``select_for_update`` on the append-only edit table.
"""

import uuid
from collections.abc import Mapping, Sequence
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, F, OuterRef, Q, QuerySet, Subquery
from django.db.models.functions import Coalesce

from orgflow.common import clock
from orgflow.common.errors import (
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
)
from orgflow.common.inputs import block, fail, line, uuid_of
from orgflow.modules.accounts.interface import User
from orgflow.modules.audit.interface import Actor, record
from orgflow.modules.files.interface import is_attachable, links_of, retire
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.messaging import policies
from orgflow.modules.messaging.models import (
    Conversation,
    Message,
    MessageEdit,
    MessageReport,
    Participant,
)
from orgflow.modules.modules.interface import ensure_enabled, requires_module
from orgflow.modules.notifications.interface import notify

MODULE = policies.MODULE
DIRECT = policies.DIRECT
GROUPS = policies.GROUPS
MAX_BODY = 4000
PAGE_LIMIT = 100


def _actor(user: Any) -> Actor:
    return Actor(user_id=user.pk)


def _tell(recipients: Sequence[Any], **kwargs: Any) -> int:
    try:
        return notify(recipients, source_module=MODULE, **kwargs)
    except (ModuleDisabled, FeatureDisabled):
        return 0  # notifications are off; the message itself is unaffected


# --- finding ------------------------------------------------------------------------------------


def _lock(conversation_id: Any) -> Conversation:
    try:
        found = Conversation.objects.select_for_update().filter(pk=conversation_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise NotFound()
    return found


def membership(user: Any, conversation_id: Any) -> tuple[Conversation, Participant]:
    """The conversation and the caller's membership, or "not found" for anyone outside it."""
    person = policies.active_participant(user, conversation_id)
    if person is None:
        raise NotFound()
    conversation = Conversation.objects.get(pk=conversation_id)
    ensure_enabled(MODULE, policies.feature_of(conversation.kind))
    return conversation, person


def _locked_membership(user: Any, conversation_id: Any) -> tuple[Conversation, Participant]:
    conversation = _lock(conversation_id)
    person = Participant.objects.filter(
        conversation=conversation, user_id=user.pk, left_at__isnull=True
    ).first()
    if person is None:
        raise NotFound()
    ensure_enabled(MODULE, policies.feature_of(conversation.kind))
    return conversation, person


def _require_admin(conversation: Conversation, person: Participant) -> None:
    if conversation.kind != Conversation.Kind.GROUP:
        raise StateInvalid("This is not a group.")
    if person.role != Participant.Role.ADMIN:
        raise PermissionDenied("Only a group admin can do this.")


def _target(user: Any, user_id: Any, field_name: str = "user_id") -> Any:
    target = (
        User.objects.select_related("employee")
        .filter(pk=uuid_of(user_id, field_name), is_active=True)
        .first()
    )
    if target is None or not policies.can_message(user, target):
        raise fail(field_name, "NOT_AVAILABLE", "This person is not available for messages.")
    return target


def _touch(conversation: Conversation) -> None:
    """Save the conversation (the caller holds its lock) and mark it as active now."""
    conversation.last_activity_at = clock.now()
    conversation.save()


# --- conversations ------------------------------------------------------------------------------


@requires_module(MODULE, DIRECT)
@transaction.atomic
def start_direct(user: Any, user_id: Any) -> Conversation:
    """The direct conversation with ``user_id`` (made when it does not exist yet)."""
    target = _target(user, user_id)
    key = ":".join(sorted((str(user.pk), str(target.pk))))
    conversation, created = Conversation.objects.get_or_create(
        direct_key=key,
        defaults={"kind": Conversation.Kind.DIRECT, "created_by": user},
    )
    if created:
        Participant.objects.bulk_create(
            [Participant(conversation=conversation, user=u) for u in (user, target)]
        )
    conversation.just_created = created  # type: ignore[attr-defined]
    return conversation


@requires_module(MODULE, GROUPS)
@transaction.atomic
def create_group(user: Any, data: Mapping[str, Any]) -> Conversation:
    if not policies.holds(user, policies.GROUP_CREATE):
        raise PermissionDenied()
    title = line(data, "title", limit=120, required=True, label="A name")
    raw = data.get("member_ids", [])
    if not isinstance(raw, list):
        raise fail("member_ids", "INVALID", "Members must be a list.")
    wanted = list(dict.fromkeys(uuid_of(i, "member_ids") for i in raw))
    if len(wanted) + 1 > policies.MAX_MEMBERS:
        raise fail("member_ids", "TOO_MANY", f"A group has at most {policies.MAX_MEMBERS} people.")
    members = [_target(user, i, "member_ids") for i in wanted]
    conversation = Conversation.objects.create(
        kind=Conversation.Kind.GROUP, title=title, created_by=user
    )
    Participant.objects.create(conversation=conversation, user=user, role=Participant.Role.ADMIN)
    Participant.objects.bulk_create(
        [Participant(conversation=conversation, user=m) for m in members]
    )
    record(
        module=MODULE,
        action="conversation.create",
        entity_type="conversation",
        entity_id=conversation.pk,
        actor=_actor(user),
        after={"title": title, "members": len(members) + 1},
    )
    _tell(
        members,
        kind="messaging.added",
        title="You were added to a group",
        body=title[:300],
        link=f"/messaging/{conversation.pk}",
        subject_type="conversation",
        subject_id=conversation.pk,
    )
    return conversation


@transaction.atomic
def rename(user: Any, conversation_id: Any, data: Mapping[str, Any]) -> Conversation:
    conversation, person = _locked_membership(user, conversation_id)
    _require_admin(conversation, person)
    title = line(data, "title", limit=120, required=True, label="A name")
    before = conversation.title
    conversation.title = title
    _touch(conversation)
    record(
        module=MODULE,
        action="conversation.update",
        entity_type="conversation",
        entity_id=conversation.pk,
        actor=_actor(user),
        before={"title": before},
        after={"title": title},
    )
    return conversation


@transaction.atomic
def archive_group(user: Any, conversation_id: Any) -> Conversation:
    conversation, person = _locked_membership(user, conversation_id)
    _require_admin(conversation, person)
    if conversation.archived:
        raise StateInvalid("This group is already archived.")
    conversation.archived = True
    _touch(conversation)
    record(
        module=MODULE,
        action="conversation.archive",
        entity_type="conversation",
        entity_id=conversation.pk,
        actor=_actor(user),
    )
    return conversation


@transaction.atomic
def add_member(user: Any, conversation_id: Any, user_id: Any) -> Participant:
    conversation, person = _locked_membership(user, conversation_id)
    _require_admin(conversation, person)
    if conversation.archived:
        raise StateInvalid("This group is archived.")
    target = _target(user, user_id)
    active = Participant.objects.filter(conversation=conversation, left_at__isnull=True).count()
    if active >= policies.MAX_MEMBERS:
        raise fail("user_id", "TOO_MANY", f"A group has at most {policies.MAX_MEMBERS} people.")
    # Someone added (again) sees only what is written from now on.
    mark = conversation.message_counter
    existing = Participant.objects.filter(conversation=conversation, user=target).first()
    if existing is not None and existing.left_at is None:
        raise StateInvalid("This person is already in the group.")
    if existing is None:
        added = Participant.objects.create(
            conversation=conversation, user=target, visible_from_seq=mark, last_read_seq=mark
        )
    else:
        existing.left_at = None
        existing.role = Participant.Role.MEMBER
        existing.visible_from_seq = mark
        existing.last_read_seq = mark
        existing.joined_at = clock.now()
        existing.save()
        added = existing
    _touch(conversation)
    record(
        module=MODULE,
        action="conversation.add_member",
        entity_type="conversation",
        entity_id=conversation.pk,
        actor=_actor(user),
        context={"user_id": str(target.pk)},
    )
    _tell(
        [target],
        kind="messaging.added",
        title="You were added to a group",
        body=conversation.title[:300],
        link=f"/messaging/{conversation.pk}",
        subject_type="conversation",
        subject_id=conversation.pk,
    )
    return added


def _drop(conversation: Conversation, person: Participant) -> None:
    person.left_at = clock.now()
    person.save(update_fields=["left_at", "updated_at"])
    remaining = list(
        Participant.objects.filter(conversation=conversation, left_at__isnull=True).order_by(
            "joined_at", "id"
        )
    )
    if not remaining:
        conversation.archived = True
    elif not any(p.role == Participant.Role.ADMIN for p in remaining):
        # A group never stays without an admin: the longest-standing member takes over.
        remaining[0].role = Participant.Role.ADMIN
        remaining[0].save(update_fields=["role", "updated_at"])
    _touch(conversation)


@transaction.atomic
def remove_member(user: Any, conversation_id: Any, user_id: Any) -> None:
    conversation, person = _locked_membership(user, conversation_id)
    _require_admin(conversation, person)
    target_id = uuid_of(user_id, "user_id")
    if target_id == user.pk:
        raise StateInvalid("Use leave to leave a group yourself.")
    other = Participant.objects.filter(
        conversation=conversation, user_id=target_id, left_at__isnull=True
    ).first()
    if other is None:
        raise NotFound()
    _drop(conversation, other)
    record(
        module=MODULE,
        action="conversation.remove_member",
        entity_type="conversation",
        entity_id=conversation.pk,
        actor=_actor(user),
        context={"user_id": str(target_id)},
    )


@transaction.atomic
def leave(user: Any, conversation_id: Any) -> None:
    conversation, person = _locked_membership(user, conversation_id)
    if conversation.kind != Conversation.Kind.GROUP:
        raise StateInvalid("A direct conversation cannot be left.")
    _drop(conversation, person)
    record(
        module=MODULE,
        action="conversation.leave",
        entity_type="conversation",
        entity_id=conversation.pk,
        actor=_actor(user),
    )


@transaction.atomic
def set_role(user: Any, conversation_id: Any, user_id: Any, role: Any) -> Participant:
    conversation, person = _locked_membership(user, conversation_id)
    _require_admin(conversation, person)
    if role not in Participant.Role.values:
        raise fail("role", "INVALID", "Choose member or admin.")
    other = Participant.objects.filter(
        conversation=conversation, user_id=uuid_of(user_id, "user_id"), left_at__isnull=True
    ).first()
    if other is None:
        raise NotFound()
    if other.role == Participant.Role.ADMIN and role == Participant.Role.MEMBER:
        admins = Participant.objects.filter(
            conversation=conversation, left_at__isnull=True, role=Participant.Role.ADMIN
        ).count()
        if admins <= 1:
            raise StateInvalid("A group needs at least one admin.")
    other.role = role
    other.save(update_fields=["role", "updated_at"])
    _touch(conversation)
    record(
        module=MODULE,
        action="conversation.set_role",
        entity_type="conversation",
        entity_id=conversation.pk,
        actor=_actor(user),
        context={"user_id": str(other.user_id), "role": role},
    )
    return other


def set_muted(user: Any, conversation_id: Any, muted: Any) -> Participant:
    if not isinstance(muted, bool):
        raise fail("muted", "INVALID", "Must be true or false.")
    _, person = membership(user, conversation_id)
    person.muted = muted
    person.save(update_fields=["muted", "updated_at"])
    return person


# --- reading what exists ------------------------------------------------------------------------


def _unread_sq() -> Any:
    return Subquery(
        Message.objects.filter(
            conversation_id=OuterRef("conversation_id"),
            seq__gt=OuterRef("last_read_seq"),
            deleted_at__isnull=True,
        )
        .exclude(sender_id=OuterRef("user_id"))
        .order_by()
        .values("conversation_id")
        .annotate(n=Count("pk"))
        .values("n")
    )


def enabled_kinds() -> list[str]:
    """The conversation kinds whose feature is on (direct, group)."""
    kinds = []
    for kind in Conversation.Kind.values:
        try:
            ensure_enabled(MODULE, policies.feature_of(kind))
        except (ModuleDisabled, FeatureDisabled):
            continue
        kinds.append(kind)
    return kinds


def my_conversations(user: Any, *, since: Any = None) -> QuerySet[Participant]:
    """The caller's memberships with unread counts and the id of the newest message."""
    found = (
        Participant.objects.filter(
            user_id=user.pk, left_at__isnull=True, conversation__kind__in=enabled_kinds()
        )
        .select_related("conversation")
        .annotate(
            unread=Coalesce(_unread_sq(), 0),
            newest_id=Subquery(
                Message.objects.filter(
                    conversation_id=OuterRef("conversation_id"),
                    seq__gt=OuterRef("visible_from_seq"),
                )
                .order_by("-seq")
                .values("pk")[:1]
            ),
        )
        .order_by("-conversation__last_activity_at", "id")
    )
    if since is not None:
        found = found.filter(conversation__last_activity_at__gte=since)
    return found


def members_of(conversation_ids: Sequence[Any]) -> dict[Any, list[Participant]]:
    rows = (
        Participant.objects.filter(conversation_id__in=list(conversation_ids), left_at__isnull=True)
        .select_related("user", "user__employee")
        .order_by("joined_at", "id")
    )
    found: dict[Any, list[Participant]] = {}
    for row in rows:
        found.setdefault(row.conversation_id, []).append(row)
    return found


def summary(user: Any) -> dict[str, int]:
    rows = list(
        my_conversations(user).values_list("unread", flat=True)  # type: ignore[misc]
    )
    return {"unread_messages": sum(rows), "unread_conversations": sum(1 for n in rows if n)}


def people(user: Any, q: str = "") -> QuerySet[Any]:
    """Accounts the caller may start a conversation with: visible in the directory (or sharing a
    group) and holding the messaging right."""
    holders = User.objects.filter(
        is_active=True,
        role_assignments__role__is_active=True,
        role_assignments__role__grants__permission__code=policies.SEND,
    ).values("pk")
    scope = policies.directory_scope(user)
    mine = Participant.objects.filter(
        user_id=user.pk, left_at__isnull=True, conversation__kind=Conversation.Kind.GROUP
    ).values("conversation_id")
    group_mates = Participant.objects.filter(conversation_id__in=mine, left_at__isnull=True).values(
        "user_id"
    )
    reach = Q(pk__in=group_mates)
    if not scope.empty:
        reach |= Q(employee__isnull=False, employee__status="active") & scope.employee_q(
            "employee__"
        )
    found = (
        User.objects.filter(is_active=True, pk__in=holders)
        .filter(reach)
        .exclude(pk=user.pk)
        .select_related("employee", "employee__department")
    )
    for word in q.split()[:5]:
        found = found.filter(
            Q(employee__first_name__icontains=word)
            | Q(employee__last_name__icontains=word)
            | Q(display_name__icontains=word)
            | Q(email__icontains=word)
        )
    return found.order_by("employee__first_name", "employee__last_name", "email")


# --- messages -----------------------------------------------------------------------------------


def _clean_files(data: Mapping[str, Any], user: Any) -> list[uuid.UUID]:
    raw = data.get("file_ids", [])
    if not isinstance(raw, list):
        raise fail("file_ids", "INVALID", "Files must be a list.")
    if len(raw) > policies.MAX_ATTACHMENTS:
        raise fail("file_ids", "TOO_MANY", f"Attach at most {policies.MAX_ATTACHMENTS} files.")
    ids = list(dict.fromkeys(uuid_of(i, "file_ids") for i in raw))
    for file_id in ids:
        if not is_attachable(file_id, user=user, purpose=policies.ATTACHMENT_PURPOSE):
            raise fail("file_ids", "NOT_FOUND", "A file was not found.")
    return ids


def _bump(conversation: Conversation) -> int:
    conversation.change_counter += 1
    return conversation.change_counter


@requires_module(MODULE)
@transaction.atomic
def send(user: Any, conversation_id: Any, data: Mapping[str, Any]) -> Message:
    conversation, person = _locked_membership(user, conversation_id)
    if not policies.holds(user, policies.SEND):
        raise PermissionDenied()
    if conversation.archived:
        raise StateInvalid("This conversation is archived.")
    others = list(
        Participant.objects.filter(conversation=conversation, left_at__isnull=True)
        .exclude(user_id=user.pk)
        .select_related("user", "user__employee")
    )
    if conversation.kind == Conversation.Kind.DIRECT and not any(o.user.is_active for o in others):
        raise StateInvalid("This person is no longer available.")
    text = block(data, "body", limit=MAX_BODY)
    files = _clean_files(data, user)
    if not text and not files:
        raise fail("body", "REQUIRED", "Write a message or attach a file.")
    reply_to = None
    if data.get("reply_to_id") not in (None, ""):
        reply_to = Message.objects.filter(
            conversation=conversation,
            pk=uuid_of(data.get("reply_to_id"), "reply_to_id"),
            seq__gt=person.visible_from_seq,
        ).first()
        if reply_to is None:
            raise fail("reply_to_id", "NOT_FOUND", "The message you reply to was not found.")
    previous = conversation.message_counter
    conversation.message_counter += 1
    seq = conversation.message_counter
    rev = _bump(conversation)
    message = Message.objects.create(
        conversation=conversation,
        sender=user,
        seq=seq,
        rev=rev,
        body=text,
        reply_to=reply_to,
    )
    conversation.last_activity_at = message.created_at
    conversation.save(
        update_fields=["message_counter", "change_counter", "last_activity_at", "updated_at"]
    )
    # Everything the sender has seen so far is read, including their own message.
    Participant.objects.filter(pk=person.pk).update(last_read_seq=seq, updated_at=clock.now())
    for file_id in files:
        link_file(
            file_id,
            user=user,
            owner_module=MODULE,
            owner_type=policies.ATTACHMENT_OWNER,
            owner_id=message.pk,
            purpose=policies.ATTACHMENT_PURPOSE,
        )
    # One notification (and so one push) per run of unread messages: people who are up to date are
    # told, people who already have unread messages are not told again. Muted people are never told.
    waking = [
        o.user for o in others if not o.muted and o.user.is_active and o.last_read_seq >= previous
    ]
    if waking:
        name = (
            user.employee.full_name
            if getattr(user, "employee", None) is not None
            else (user.display_name or user.email)
        )
        title = (
            f"New message from {name}"
            if conversation.kind == Conversation.Kind.DIRECT
            else f"New message in {conversation.title}"
        )
        _tell(
            waking,
            kind="messaging.message",
            title=title[:200],
            link=f"/messaging/{conversation.pk}",
            subject_type="conversation",
            subject_id=conversation.pk,
        )
    return message


def message_in(user: Any, message_id: Any) -> tuple[Message, Participant]:
    try:
        found = Message.objects.select_related("conversation").filter(pk=message_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise NotFound()
    person = policies.active_participant(user, found.conversation_id)
    if person is None or found.seq <= person.visible_from_seq:
        raise NotFound()
    return found, person


@requires_module(MODULE)
@transaction.atomic
def edit(user: Any, message_id: Any, data: Mapping[str, Any]) -> Message:
    found, _ = message_in(user, message_id)
    conversation, _ = _locked_membership(user, found.conversation_id)
    message = Message.objects.get(pk=found.pk)
    if message.sender_id != user.pk:
        raise PermissionDenied("You can edit only your own messages.")
    if message.deleted_at is not None:
        raise StateInvalid("A deleted message cannot be edited.")
    if conversation.archived:
        raise StateInvalid("This conversation is archived.")
    text = block(data, "body", limit=MAX_BODY, required=True, label="The message")
    if text == message.body:
        return message
    MessageEdit.objects.create(message=message, body=message.body)
    message.body = text
    message.edited_at = clock.now()
    message.rev = _bump(conversation)
    message.save(update_fields=["body", "edited_at", "rev", "updated_at"])
    _touch(conversation)
    return message


def _remove_content(
    message: Message, conversation: Conversation, *, by: Any, reason: str = ""
) -> None:
    for file in links_of(policies.ATTACHMENT_OWNER, message.pk):
        retire(file.pk, owner_type=policies.ATTACHMENT_OWNER, owner_id=message.pk, actor=_actor(by))
    message.body = ""
    message.deleted_at = clock.now()
    message.deleted_by = by
    message.removal_reason = reason
    message.rev = _bump(conversation)
    message.save(
        update_fields=["body", "deleted_at", "deleted_by", "removal_reason", "rev", "updated_at"]
    )
    _touch(conversation)


@requires_module(MODULE)
@transaction.atomic
def delete(user: Any, message_id: Any) -> Message:
    found, _ = message_in(user, message_id)
    conversation, _ = _locked_membership(user, found.conversation_id)
    message = Message.objects.get(pk=found.pk)
    if message.sender_id != user.pk:
        raise PermissionDenied("You can delete only your own messages.")
    if message.deleted_at is not None:
        raise StateInvalid("This message is already deleted.")
    _remove_content(message, conversation, by=user)
    return message


def edit_history(user: Any, message_id: Any) -> list[MessageEdit]:
    """The earlier texts of a message, for its sender only (and never once it is deleted)."""
    found, _ = message_in(user, message_id)
    if found.sender_id != user.pk or found.deleted_at is not None:
        raise NotFound()
    return list(found.edits.all())


def mark_read(user: Any, conversation_id: Any, up_to_id: Any = None) -> Participant:
    conversation, person = membership(user, conversation_id)
    if up_to_id in (None, ""):
        target = conversation.message_counter
    else:
        up_to = Message.objects.filter(
            conversation=conversation, pk=uuid_of(up_to_id, "up_to_id")
        ).first()
        if up_to is None:
            raise fail("up_to_id", "NOT_FOUND", "That message was not found.")
        target = up_to.seq
    Participant.objects.filter(pk=person.pk, last_read_seq__lt=target).update(
        last_read_seq=target, updated_at=clock.now()
    )
    person.refresh_from_db()
    return person


def messages_for(
    user: Any,
    conversation_id: Any,
    *,
    after_id: Any = None,
    before_id: Any = None,
    changed_since: int | None = None,
    limit: int = 50,
) -> tuple[list[Message], bool, int]:
    """Messages the caller may read, oldest first, with whether more exist and the change cursor.

    Without parameters: the newest ``limit``. ``before_id``: the ``limit`` before that message.
    ``after_id``: new messages after that one. ``changed_since``: every message written, edited or
    removed after that cursor (what a polling client asks for); the cursor it returns is to be
    sent back next time."""
    conversation, person = membership(user, conversation_id)
    limit = max(1, min(limit, PAGE_LIMIT))
    base = Message.objects.filter(conversation=conversation, seq__gt=person.visible_from_seq)
    base = base.select_related(
        "sender", "sender__employee", "reply_to", "reply_to__sender", "reply_to__sender__employee"
    )
    if changed_since is not None:
        rows = list(base.filter(rev__gt=changed_since).order_by("rev")[: limit + 1])
        more = len(rows) > limit
        rows = rows[:limit]
        cursor = rows[-1].rev if rows else changed_since
        return rows, more, cursor
    if after_id not in (None, ""):
        anchor = Message.objects.filter(
            conversation=conversation, pk=uuid_of(after_id, "after")
        ).first()
        if anchor is None:
            raise fail("after", "NOT_FOUND", "That message was not found.")
        rows = list(base.filter(seq__gt=anchor.seq).order_by("seq")[: limit + 1])
        more = len(rows) > limit
        rows = rows[:limit]
    else:
        if before_id not in (None, ""):
            anchor = Message.objects.filter(
                conversation=conversation, pk=uuid_of(before_id, "before")
            ).first()
            if anchor is None:
                raise fail("before", "NOT_FOUND", "That message was not found.")
            base = base.filter(seq__lt=anchor.seq)
        newest_first = list(base.order_by("-seq")[: limit + 1])
        more = len(newest_first) > limit
        rows = list(reversed(newest_first[:limit]))
    cursor = max((m.rev for m in rows), default=0)
    return rows, more, cursor


def search(user: Any, q: str, conversation_id: Any = None) -> QuerySet[Message]:
    """Messages containing ``q`` in the caller's own conversations (from when they joined)."""
    if len(q.strip()) < 2:
        raise fail("q", "TOO_SHORT", "Type at least two characters.")
    found = Message.objects.filter(
        conversation__participants__user_id=user.pk,
        conversation__participants__left_at__isnull=True,
        conversation__kind__in=enabled_kinds(),
        seq__gt=F("conversation__participants__visible_from_seq"),
        deleted_at__isnull=True,
        body__icontains=q.strip(),
    )
    if conversation_id not in (None, ""):
        found = found.filter(conversation_id=uuid_of(conversation_id, "conversation"))
    return found.select_related("conversation", "sender", "sender__employee").order_by(
        "-created_at", "-id"
    )


# --- reports and moderation ---------------------------------------------------------------------


@requires_module(MODULE)
@transaction.atomic
def report(user: Any, message_id: Any, data: Mapping[str, Any]) -> MessageReport:
    message, _ = message_in(user, message_id)
    if message.sender_id == user.pk:
        raise StateInvalid("You cannot report your own message.")
    if message.deleted_at is not None:
        raise StateInvalid("This message is already removed.")
    reason = line(data, "reason", limit=500, required=True, label="A reason")
    made, created = MessageReport.objects.get_or_create(
        message=message, reporter=user, defaults={"reason": reason}
    )
    if created:
        record(
            module=MODULE,
            action="message.report",
            entity_type="message",
            entity_id=message.pk,
            actor=_actor(user),
            context={"conversation_id": str(message.conversation_id)},
        )
    return made


def _require_moderator(user: Any) -> None:
    if not policies.holds(user, policies.MODERATE):
        raise PermissionDenied()


def reports(user: Any, status: str = "open") -> QuerySet[MessageReport]:
    _require_moderator(user)
    # A moderator reads the text of messages that nobody else in the conversation chose to share
    # with them: every look is a security audit entry (F10).
    record(
        module=MODULE,
        action="message.moderator_read",
        entity_type="message",
        entity_id="reports",
        actor=_actor(user),
        context={"status": status or "all"},
        security=True,
    )
    found = MessageReport.objects.select_related(
        "message",
        "message__sender",
        "message__sender__employee",
        "message__conversation",
        "reporter",
        "reporter__employee",
    )
    return found.filter(status=status) if status else found


@requires_module(MODULE)
@transaction.atomic
def remove_message(user: Any, message_id: Any, data: Mapping[str, Any]) -> Message:
    """A moderator removes a message that was reported (never one nobody reported)."""
    _require_moderator(user)
    try:
        found = Message.objects.filter(pk=message_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if (
        found is None
        or not MessageReport.objects.filter(
            message=found, status=MessageReport.Status.OPEN
        ).exists()
    ):
        raise NotFound()
    reason = line(data, "reason", limit=300, required=True, label="A reason")
    conversation = _lock(found.conversation_id)
    message = Message.objects.get(pk=found.pk)
    if message.deleted_at is not None:
        raise StateInvalid("This message is already removed.")
    _remove_content(message, conversation, by=user, reason=reason)
    MessageReport.objects.filter(message=message, status=MessageReport.Status.OPEN).update(
        status=MessageReport.Status.REMOVED,
        handled_by=user,
        handled_at=clock.now(),
        updated_at=clock.now(),
    )
    record(
        module=MODULE,
        action="message.remove",
        entity_type="message",
        entity_id=message.pk,
        actor=_actor(user),
        context={"reason": reason, "conversation_id": str(message.conversation_id)},
        security=True,
    )
    _tell(
        [message.sender],
        kind="messaging.removed",
        title="A moderator removed one of your messages",
        body=reason[:300],
        link=f"/messaging/{message.conversation_id}",
        subject_type="conversation",
        subject_id=message.conversation_id,
    )
    return message


@requires_module(MODULE)
@transaction.atomic
def dismiss_report(user: Any, report_id: Any, data: Mapping[str, Any]) -> MessageReport:
    _require_moderator(user)
    try:
        found = MessageReport.objects.filter(pk=report_id, status=MessageReport.Status.OPEN).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise NotFound()
    found.status = MessageReport.Status.DISMISSED
    found.handled_by = user
    found.handled_at = clock.now()
    found.save(update_fields=["status", "handled_by", "handled_at", "updated_at"])
    record(
        module=MODULE,
        action="message.report_dismiss",
        entity_type="message",
        entity_id=found.message_id,
        actor=_actor(user),
    )
    return found
