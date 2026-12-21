"""Push delivery through Firebase Cloud Messaging (default) or the Expo push service (DR-07,
BR-98, BR-99).

A push message carries the notification's own title and body (PO 2026-12-21 21:09, supersedes the
fixed text of BR-99) plus the notification id and the in-app link. Messaging is the exception: it
never puts message text on the lock screen. A device token addresses a device, so it is sent to the
provider and stored, and never logged, audited or placed in job arguments.

``ORGFLOW_PUSH_PROVIDER`` picks the provider (``fcm`` or ``expo``); only devices of that kind are
sent to. Sending runs in a job (``notifications.push_send``). Every message sent is remembered in
``PushDelivery``, so a retry skips messages already sent (delivery is at least once: a timeout
after the provider accepted a message can send it again). FCM answers each message at once and
needs nothing more. Expo answers with tickets; a second job checks the Expo receipts about 15
minutes later (``DeviceNotRegistered`` switches the device off).
"""

import datetime as dt
import hashlib
import json
import logging
import re
import urllib.error
import urllib.request
from collections.abc import Iterable, Iterator, Sequence
from typing import Any

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import QuerySet

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ValidationFailed
from orgflow.modules.accounts.interface import is_mobile_session, live_mobile_session_ids
from orgflow.modules.jobs.interface import PermanentError, TransientError, enqueue
from orgflow.modules.modules.interface import current
from orgflow.modules.notifications import fcm
from orgflow.modules.notifications.models import Notification, PushDelivery, PushDevice

logger = logging.getLogger("orgflow.notifications")

FEATURE = "notifications.push"
SEND_TASK = "notifications.push_send"
RECEIPT_TASK = "notifications.push_receipts"
EXPO_BATCH = 100  # the Expo push API accepts up to 100 messages per request
JOB_BATCH = 50  # ids per job (job arguments are limited to 4 KB)
TIMEOUT_SECONDS = 10
RECEIPT_DELAY = dt.timedelta(minutes=15)
TITLE_LIMIT = 100
BODY_LIMIT = 240
MESSAGING_BODY = "Open OrgFlow to read it"
EMPTY_BODY = "Tap to open in OrgFlow"
CHANNEL = "orgflow"
EXPO_TOKEN_FORMAT = re.compile(r"^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,160}\]$")
FCM_TOKEN_FORMAT = re.compile(r"^[A-Za-z0-9_:\-]{20,4096}$")
KINDS = ("fcm", "expo")
PLATFORMS = ("android", "ios")
MAX_DEVICES_PER_USER = 10  # the least recently seen active device is switched off beyond this
_TRANSIENT_STATUS = frozenset({408, 425, 429})


def provider() -> str:
    return str(settings.ORGFLOW_PUSH_PROVIDER)


def environment_ready() -> bool:
    """The environment allows push: it is not switched off and the provider can send (FCM needs
    the service-account key file)."""
    if not settings.ORGFLOW_PUSH_ENABLED:
        return False
    return fcm.configured() if provider() == "fcm" else True


def push_available() -> bool:
    """Push is on for this installation: the environment is ready and the feature is enabled."""
    return environment_ready() and current().state.is_feature_enabled(FEATURE)


# --- devices ------------------------------------------------------------------------------------


def register_device(
    user: Any, *, session: Any, token: Any, kind: Any = "fcm", platform: Any, app_version: Any
) -> PushDevice:
    """Register or refresh a device. A token that moves to another person (shared phone) is
    reassigned to the signed-in user."""
    if not push_available():
        raise FeatureDisabled("Push notifications are not enabled for this installation.")
    if not is_mobile_session(session):
        raise ValidationFailed(
            details=[_error("session", "INVALID", "Only the phone app can register for push.")]
        )
    errors: list[dict[str, str]] = []
    token = str(token or "").strip()
    kind = str(kind or "fcm").strip().lower()
    if kind not in KINDS:
        errors.append(_error("kind", "INVALID", "Use fcm or expo."))
    elif kind == "fcm" and not FCM_TOKEN_FORMAT.fullmatch(token):
        errors.append(_error("token", "INVALID", "This is not an FCM registration token."))
    elif kind == "expo" and not EXPO_TOKEN_FORMAT.fullmatch(token):
        errors.append(_error("token", "INVALID", "This is not an Expo push token."))
    platform = str(platform or "android").strip().lower()
    if platform not in PLATFORMS:
        errors.append(_error("platform", "INVALID", "Use android or ios."))
    version = str(app_version or "").strip()
    if len(version) > 32:
        errors.append(_error("app_version", "INVALID", "At most 32 characters."))
    if errors:
        raise ValidationFailed(details=errors)
    for attempt in (1, 2):
        try:
            with transaction.atomic():
                return _save_device(user, session, token, kind, platform, version)
        except IntegrityError:
            # Two registrations of a new token raced; the second finds the first one's row.
            if attempt == 2:
                raise
    raise AssertionError("unreachable")  # pragma: no cover


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _save_device(
    user: Any, session: Any, token: str, kind: str, platform: str, version: str
) -> PushDevice:
    now = clock.now()
    digest = token_hash(token)
    device = PushDevice.objects.select_for_update().filter(token_hash=digest).first()
    if device is None:
        # A row written by a previous release has no hash yet: adopt it instead of duplicating.
        device = (
            PushDevice.objects.select_for_update()
            .filter(token_hash__isnull=True, token=token)
            .first()
        )
    if device is None:
        device = PushDevice(token=token)
    device.token_hash = digest
    device.kind = kind
    device.user = user
    device.session = session
    device.platform = platform
    device.app_version = version
    device.last_seen_at = now
    device.is_active = True
    device.save()
    # Keep a bounded number of active devices per person: the oldest by last_seen_at go off.
    keep = list(
        PushDevice.objects.filter(user_id=user.pk, is_active=True)
        .order_by("-last_seen_at", "-created_at")
        .values_list("pk", flat=True)[:MAX_DEVICES_PER_USER]
    )
    # Beyond the cap the rows are deleted, not switched off, so repeated registrations cannot
    # pile up stored tokens.
    PushDevice.objects.filter(user_id=user.pk, is_active=True).exclude(pk__in=keep).delete()
    return device


def unregister_device(user: Any, device_id: Any) -> None:
    """Remove one of the user's own devices. Idempotent for a device that is already gone."""
    from django.core.exceptions import ValidationError as DjangoValidationError

    from orgflow.common.errors import NotFound

    try:
        deleted, _ = PushDevice.objects.filter(pk=device_id, user_id=user.pk).delete()
    except (ValueError, TypeError, DjangoValidationError):
        raise NotFound("Device not found.") from None
    if not deleted:
        raise NotFound("Device not found.")


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


# --- queueing -----------------------------------------------------------------------------------


def queue(notifications: Sequence[Notification]) -> int:
    """Queue push jobs for new notifications whose recipients have a device. A cheap no-op when
    push is off or nobody has a device. Returns the number of jobs queued."""
    if not notifications or not push_available():
        return 0
    recipients = {n.recipient_id for n in notifications}
    with_device = set(
        PushDevice.objects.filter(
            user_id__in=recipients, is_active=True, kind=provider()
        ).values_list("user_id", flat=True)
    )
    ids = [str(n.pk) for n in notifications if n.recipient_id in with_device]
    jobs = 0
    for chunk in _chunks(ids, JOB_BATCH):
        enqueue(SEND_TASK, {"notification_ids": chunk}, module="notifications")
        jobs += 1
    return jobs


def _chunks(items: Sequence[Any], size: int) -> Iterator[list[Any]]:
    for start in range(0, len(items), size):
        yield list(items[start : start + size])


# --- sending ------------------------------------------------------------------------------------


def _live_devices(user_ids: Iterable[Any]) -> QuerySet[PushDevice]:
    """Active devices whose mobile session is still usable (not revoked, not expired, user active,
    current refresh token). Other devices are switched off here, so signing out, session expiry,
    a password reset or deactivating an account ends push for the phone."""
    ids = list(user_ids)
    active = list(PushDevice.objects.filter(user_id__in=ids, is_active=True))
    live = live_mobile_session_ids({d.session_id for d in active if d.session_id})
    dead = [d.pk for d in active if d.session_id not in live]
    if dead:
        PushDevice.objects.filter(pk__in=dead).update(is_active=False, updated_at=clock.now())
    return PushDevice.objects.filter(user_id__in=ids, is_active=True, kind=provider())


def _trim(text: str, limit: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "\u2026"


def push_text(notification: Notification) -> tuple[str, str]:
    """Title and body shown on the phone: the notification's own text (PO 2026-12-21 21:09,
    supersedes the fixed text of BR-99), trimmed to platform limits. Messaging never puts
    message text on the lock screen: its title (sender or conversation) stays, the body is fixed."""
    title = _trim(notification.title, TITLE_LIMIT) or "OrgFlow"
    if notification.source_module == "messaging" or notification.kind.startswith("messaging."):
        return title, MESSAGING_BODY
    return title, _trim(notification.body, BODY_LIMIT) or EMPTY_BODY


def _message(notification: Notification, device: PushDevice) -> dict[str, Any]:
    title, body = push_text(notification)
    return {
        "to": device.token,
        "title": title,
        "body": body,
        "data": {"notification_id": str(notification.pk), "link": notification.link},
        "channelId": CHANNEL,
        "priority": "high",
        "sound": "default",
    }


def send(notification_ids: Sequence[str]) -> dict[str, int]:
    """Push the given notifications to their recipients' devices (the body of the send job)."""
    if not settings.ORGFLOW_PUSH_ENABLED:
        return {"sent": 0, "rejected": 0}
    runtime = current()
    visible = [m.key for m in runtime.registry if runtime.state.is_module_enabled(m.key)]
    notifications = list(
        Notification.objects.filter(
            pk__in=list(notification_ids), read_at__isnull=True, source_module__in=visible
        )
    )
    if not notifications:
        return {"sent": 0, "rejected": 0}
    devices_of: dict[Any, list[PushDevice]] = {}
    for device in _live_devices({n.recipient_id for n in notifications}):
        devices_of.setdefault(device.user_id, []).append(device)
    done = set(
        PushDelivery.objects.filter(notification__in=notifications).values_list(
            "notification_id", "device_id"
        )
    )
    pending = [
        (n, d)
        for n in notifications
        for d in devices_of.get(n.recipient_id, [])
        if (n.pk, d.pk) not in done
    ]
    if provider() == "fcm":
        return _send_fcm(pending)
    sent = rejected = 0
    for chunk in _chunks(pending, EXPO_BATCH):
        to_check: list[str] = []
        tickets = _tickets(
            post_json(settings.ORGFLOW_EXPO_PUSH_URL, [_message(n, d) for n, d in chunk]),
            len(chunk),
        )
        for (notification, device), ticket in zip(chunk, tickets, strict=True):
            delivery = _record(notification, device, ticket)
            if delivery.status == "rejected":
                rejected += 1
            else:
                sent += 1
                if delivery.ticket_id:
                    to_check.append(str(delivery.pk))
        # Queued per batch, right after the batch is recorded: if a later batch fails and the job
        # retries, this batch's receipts are still checked.
        for ids in _chunks(to_check, JOB_BATCH):
            enqueue(
                RECEIPT_TASK,
                {"delivery_ids": ids},
                module="notifications",
                run_at=clock.now() + RECEIPT_DELAY,
            )
    return {"sent": sent, "rejected": rejected}


def _send_fcm(pending: Sequence[tuple[Notification, PushDevice]]) -> dict[str, int]:
    """One FCM request per device, each recorded as soon as FCM answered, so a retry after a
    transient failure carries on with the devices that are left."""
    if not fcm.configured():
        return {"sent": 0, "rejected": 0}
    sent = rejected = switched_off = 0
    for notification, device in pending:
        title, body = push_text(notification)
        payload = fcm.message(
            device.token,
            notification_id=str(notification.pk),
            link=notification.link,
            title=title,
            body=body,
        )
        outcome = fcm.send(payload)
        if outcome.result == "unregistered":
            _deactivate(device)
            switched_off += 1
            # Status and error code only (never the token). Many of these at once usually mean
            # the server key belongs to another Firebase project than the app's build.
            logger.warning(
                "push device switched off",
                extra={"fcm_status": outcome.status, "fcm_error": outcome.code},
            )
        status = "sent" if outcome.result == "sent" else "rejected"
        PushDelivery.objects.get_or_create(
            notification=notification, device=device, defaults={"status": status}
        )
        if status == "sent":
            sent += 1
        else:
            rejected += 1
    return {"sent": sent, "rejected": rejected, "switched_off": switched_off}


def _tickets(response: Any, expected: int) -> list[dict[str, Any]]:
    data = response.get("data") if isinstance(response, dict) else None
    if not isinstance(data, list) or len(data) != expected:
        # The messages were accepted or not; resending could duplicate them. Record them as sent
        # without a ticket and report the problem.
        logger.warning("push response could not be matched to the messages")
        return [{} for _ in range(expected)]
    return [t if isinstance(t, dict) else {} for t in data]


def _record(notification: Notification, device: PushDevice, ticket: dict[str, Any]) -> PushDelivery:
    rejected = ticket.get("status") == "error"
    if rejected and _error_name(ticket) == "DeviceNotRegistered":
        _deactivate(device)
    elif rejected:
        logger.warning("push message rejected", extra={"push_error": _error_name(ticket)})
    delivery, _ = PushDelivery.objects.get_or_create(
        notification=notification,
        device=device,
        defaults={
            "ticket_id": "" if rejected else str(ticket.get("id") or "")[:100],
            "status": "rejected" if rejected else "sent",
        },
    )
    return delivery


def _error_name(entry: dict[str, Any]) -> str:
    details = entry.get("details")
    name = details.get("error") if isinstance(details, dict) else None
    return str(name or "")[:60]


def _deactivate(device: PushDevice) -> None:
    PushDevice.objects.filter(pk=device.pk).update(is_active=False, updated_at=clock.now())


# --- receipts -----------------------------------------------------------------------------------


def check_receipts(delivery_ids: Sequence[str]) -> int:
    """Read the Expo receipts of earlier messages; switch off devices Expo reports as gone."""
    if not settings.ORGFLOW_PUSH_ENABLED:
        return 0
    deliveries = list(
        PushDelivery.objects.select_related("device").filter(
            pk__in=list(delivery_ids), receipt_checked_at__isnull=True
        )
    )
    deliveries = [d for d in deliveries if d.ticket_id]
    if not deliveries:
        return 0
    response = post_json(_receipts_url(), {"ids": [d.ticket_id for d in deliveries]})
    receipts = response.get("data") if isinstance(response, dict) else None
    if not isinstance(receipts, dict):
        raise TransientError("The Expo push service sent an unexpected receipt answer.")
    now = clock.now()
    gone = 0
    for delivery in deliveries:
        receipt = receipts.get(delivery.ticket_id)
        if isinstance(receipt, dict) and receipt.get("status") == "error":
            if _error_name(receipt) == "DeviceNotRegistered":
                _deactivate(delivery.device)
                gone += 1
            else:
                logger.warning("push receipt error", extra={"push_error": _error_name(receipt)})
        # A receipt Expo does not have (expired or not ready) is not retried; the next message to
        # an unreachable device is rejected by the ticket instead.
        PushDelivery.objects.filter(pk=delivery.pk).update(receipt_checked_at=now, updated_at=now)
    return gone


def prune(*, days: int = 7) -> int:
    """Forget old deliveries and devices that were switched off a while ago."""
    cutoff = clock.now() - dt.timedelta(days=days)
    # Devices of sessions that ended (expiry, deactivation, a failed sign-out call) are switched
    # off even when nobody sends them anything, so their tokens do not stay around.
    users = PushDevice.objects.filter(is_active=True).values_list("user_id", flat=True).distinct()
    batch: list[Any] = []
    for user_id in users.iterator():
        batch.append(user_id)
        if len(batch) == 200:
            _live_devices(batch)
            batch = []
    if batch:
        _live_devices(batch)
    deleted, _ = PushDelivery.objects.filter(created_at__lt=cutoff).delete()
    inactive, _ = PushDevice.objects.filter(is_active=False, updated_at__lt=cutoff).delete()
    return int(deleted + inactive)


# --- transport ----------------------------------------------------------------------------------


def _receipts_url() -> str:
    base = str(settings.ORGFLOW_EXPO_PUSH_URL)
    return base[: -len("/send")] + "/getReceipts"


def post_json(url: str, body: Any) -> Any:
    """POST JSON to the Expo push service and return the decoded answer. The only network call of
    this module (tests replace it). The optional access token goes in the Authorization header and
    is never logged; errors name only the HTTP status."""
    if not url.startswith(("https://", "http://")):
        raise PermanentError("The push service address must be an http(s) URL.")
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "User-Agent": "orgflow-push/1",
    }
    token = settings.ORGFLOW_EXPO_ACCESS_TOKEN
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(  # noqa: S310
        url, data=json.dumps(body).encode(), headers=headers, method="POST"
    )
    try:
        # The URL comes from the installation's configuration (validated at start), not from users.
        with fcm.urlopen_no_redirect(request, TIMEOUT_SECONDS) as response:
            raw = response.read(2_000_000)
    except urllib.error.HTTPError as exc:
        if exc.code in _TRANSIENT_STATUS or exc.code >= 500:
            raise TransientError(f"The Expo push service answered {exc.code}.") from None
        raise PermanentError(f"The Expo push service refused the request ({exc.code}).") from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise TransientError("The Expo push service could not be reached.") from None
    try:
        return json.loads(raw)
    except ValueError:
        raise TransientError("The Expo push service sent an answer that is not JSON.") from None
