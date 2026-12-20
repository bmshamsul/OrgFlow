"""Create and read in-app notifications.

``notify`` is the consumer gate for notifications (BR-98): a module that is disabled, or that does
not declare it consumes ``notifications``, cannot create one. Reads hide the notifications of
modules that were disabled after they were created. Callers write text the recipient may read
(BR-99): titles name the action, never data the recipient cannot see.
"""

import uuid
from collections.abc import Iterable
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import QuerySet

from orgflow.common import clock
from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.modules.modules.interface import Consumer, check_consumer, current, ensure_enabled
from orgflow.modules.notifications import push
from orgflow.modules.notifications.models import Notification


def notify(
    recipients: Iterable[Any],
    *,
    source_module: str,
    kind: str,
    title: str,
    body: str = "",
    link: str = "",
    subject_type: str = "",
    subject_id: Any = "",
) -> int:
    """Create one notification per distinct active recipient (users or user IDs)."""
    check_consumer("notifications", Consumer(source_module))
    ensure_enabled("notifications", "notifications.in-app")
    if not title.strip():
        raise ValidationFailed("A notification needs a title.")
    if link and not (link.startswith("/") and not link.startswith("//")):
        raise ValidationFailed("A notification link must be an application path.")
    ids = {getattr(r, "pk", r) for r in recipients}
    if not ids:
        return 0
    from orgflow.modules.accounts.interface import active_user_ids

    active = active_user_ids(ids)
    rows = [
        Notification(
            recipient_id=user_id,
            source_module=source_module,
            kind=kind[:80],
            subject_type=subject_type[:100],
            subject_id=str(subject_id)[:100],
            title=title[:200],
            body=body[:500],
            link=link[:300],
        )
        for user_id in sorted(active, key=str)
    ]
    Notification.objects.bulk_create(rows)
    # Push follows the in-app item (BR-98): a job, queued in this transaction, only when the
    # feature is on and a recipient has a device.
    push.queue(rows)
    return len(rows)


def _visible_modules() -> list[str]:
    runtime = current()
    return [m.key for m in runtime.registry if runtime.state.is_module_enabled(m.key)]


def visible(user: Any) -> QuerySet[Notification]:
    """The user's notifications of enabled modules, newest first."""
    return Notification.objects.filter(recipient_id=user.pk, source_module__in=_visible_modules())


def unread_count(user: Any) -> int:
    return visible(user).filter(read_at__isnull=True).count()


@transaction.atomic
def mark_read(user: Any, notification_id: uuid.UUID | str) -> Notification:
    try:
        row = visible(user).select_for_update().get(pk=notification_id)
    except (Notification.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Notification not found.") from None
    if row.read_at is None:
        row.read_at = clock.now()
        row.save(update_fields=["read_at"])
    return row


@transaction.atomic
def mark_all_read(user: Any) -> int:
    now = clock.now()
    return visible(user).filter(read_at__isnull=True).update(read_at=now, updated_at=now)


def already_notified(recipient_id: Any, subject_type: str, subject_id: Any) -> bool:
    """True when the person already has a notification about this subject (any state)."""
    from orgflow.modules.notifications.models import Notification

    return Notification.objects.filter(
        recipient_id=recipient_id, subject_type=subject_type, subject_id=str(subject_id)
    ).exists()
