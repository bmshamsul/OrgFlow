"""Who may message whom, and who may read what in Messaging.

A person with ``messaging.message.send`` may start a direct conversation with another active
person who also holds the right and who is either visible to them in the directory
(``people.employee.view`` reaches that person's employee record) or in a group with them. Groups
are made with ``messaging.group.create``; the group's admins add and remove members, and the
people they add must be messageable by the admin by the same rule.

Only the people in a conversation read it, and only from the moment they joined. The
Administrator and anybody else outside it get "not found". ``messaging.admin.moderate`` reaches
one thing outside conversations: a message that someone reported (its text, sender and where it
was written), so it can be removed with a reason.
"""

import uuid
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.messaging.models import Conversation, Message, MessageReport, Participant

MODULE = "messaging"
DIRECT = "messaging.direct"
GROUPS = "messaging.groups"
SEND = "messaging.message.send"
GROUP_CREATE = "messaging.group.create"
MODERATE = "messaging.admin.moderate"
VIEW_DIRECTORY = "people.employee.view"
DIRECTORY_FINDER = "people.directory.view"  # the narrow right every employee holds
ATTACHMENT_PURPOSE = "messaging.attachment"
ATTACHMENT_OWNER = "messaging.message"
MAX_MEMBERS = 200
MAX_ATTACHMENTS = 5


def directory_scope(user: Any) -> Any:
    """Whom ``user`` may find to message or invite: the employee directory, or the narrow
    finder right every employee holds."""
    return resolve(user, VIEW_DIRECTORY).union(resolve(user, DIRECTORY_FINDER))


def holds(user: Any, code: str) -> bool:
    return not resolve(user, code).empty


def feature_of(kind: str) -> str:
    return DIRECT if kind == Conversation.Kind.DIRECT else GROUPS


def active_participant(user: Any, conversation_id: Any) -> Participant | None:
    try:
        return Participant.objects.filter(
            conversation_id=conversation_id, user_id=user.pk, left_at__isnull=True
        ).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def shares_group(user_id: uuid.UUID, other_id: uuid.UUID) -> bool:
    mine = Participant.objects.filter(
        user_id=user_id, left_at__isnull=True, conversation__kind=Conversation.Kind.GROUP
    ).values("conversation_id")
    return Participant.objects.filter(
        user_id=other_id, left_at__isnull=True, conversation_id__in=mine
    ).exists()


def can_message(user: Any, target: Any) -> bool:
    """Whether ``user`` may start or add ``target`` (the rule of the module docstring)."""
    if target is None or target.pk == user.pk or not target.is_active:
        return False
    if not holds(user, SEND) or not holds(target, SEND):
        return False
    employee = getattr(target, "employee", None)
    if employee is not None and directory_scope(user).contains_employee(employee):
        return True
    return shares_group(user.pk, target.pk)


def _message(owner_id: str) -> Message | None:
    try:
        return Message.objects.select_related("conversation").filter(pk=owner_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def can_read_message(user: Any, message: Message) -> bool:
    person = active_participant(user, message.conversation_id)
    if person is not None:
        return message.seq > person.visible_from_seq
    return reported_for_moderator(user, message)


def reported_for_moderator(user: Any, message: Message) -> bool:
    return (
        holds(user, MODERATE)
        and MessageReport.objects.filter(message=message, status=MessageReport.Status.OPEN).exists()
    )


def can_read_file(user: Any, owner_type: str, owner_id: str) -> bool:
    if owner_type != ATTACHMENT_OWNER:
        return False
    found = _message(owner_id)
    return found is not None and found.deleted_at is None and can_read_message(user, found)


def can_attach_to(user: Any, owner_type: str, owner_id: str) -> bool:
    if owner_type != ATTACHMENT_OWNER:
        return False
    found = _message(owner_id)
    return found is not None and found.sender_id == user.pk and found.deleted_at is None
