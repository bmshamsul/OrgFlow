"""Firebase Cloud Messaging (HTTP v1) transport for push (DR-07, decision of 2026-12-15).

The server sends each message itself, authorised by a Google service-account key kept in a file
outside the repository (``ORGFLOW_FCM_CREDENTIALS_FILE``, mode 600). This module is the only place
that reads the key and the only network code for FCM; tests replace ``post``.

Secrets: the key, the OAuth2 access token and the device token never reach logs, audit entries,
job arguments or error text. Errors name the HTTP status and the FCM error code only.

HTTP v1 has no multi-device batch, so ``send`` delivers one message to one device. The OAuth2
access token (one hour) is cached in the process and refreshed when it expires, or once when FCM
answers 401.
"""

import email.utils
import json
import logging
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from django.conf import settings
from google.auth import exceptions as google_exceptions
from google.auth import transport
from google.oauth2 import service_account

from orgflow.modules.jobs.interface import PermanentError, TransientError

logger = logging.getLogger("orgflow.notifications")

SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
SEND_URL = "https://fcm.googleapis.com/v1/projects/{project}/messages:send"
TIMEOUT_SECONDS = 10
MAX_ANSWER_BYTES = 1_000_000
MAX_RETRY_AFTER = 3600.0
_TOKEN_ERRORS = frozenset({"UNREGISTERED", "SENDER_ID_MISMATCH"})


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect: the bearer token must only ever go to the address we chose."""

    def redirect_request(self, *args: Any, **kwargs: Any) -> urllib.request.Request | None:
        return None


_OPENER = urllib.request.build_opener(_NoRedirect)


def urlopen_no_redirect(request: urllib.request.Request, timeout: float) -> Any:
    """``urlopen`` without redirects (a 3xx answer surfaces as an HTTPError). Tests replace it."""
    return _OPENER.open(request, timeout=timeout)  # noqa: S310  # nosec B310


_lock = threading.Lock()
_cache: dict[str, Any] = {"path": None, "credentials": None}


@dataclass(frozen=True)
class Answer:
    """What FCM said: status code, decoded JSON body ({} when there is none), Retry-After."""

    status: int
    body: dict[str, Any]
    retry_after: float | None = None


def configured() -> bool:
    """A usable key file was found at start (config checked it); the project ID comes from it."""
    return bool(settings.ORGFLOW_FCM_CREDENTIALS_FILE and settings.ORGFLOW_FCM_PROJECT_ID)


def reset_cache() -> None:
    with _lock:
        _cache.update(path=None, credentials=None)


# --- OAuth2 access token ------------------------------------------------------------------------


class _Reply(transport.Response):
    def __init__(self, status: int, headers: dict[str, str], data: bytes) -> None:
        self._status, self._headers, self._data = status, headers, data

    @property
    def status(self) -> int:
        return self._status

    @property
    def headers(self) -> dict[str, str]:
        return self._headers

    @property
    def data(self) -> bytes:
        return self._data


def _transport_error(message: str) -> Exception:
    return google_exceptions.TransportError(message)  # type: ignore[no-untyped-call]


class UrllibRequest(transport.Request):
    """google-auth's HTTP adapter on urllib (no ``requests`` dependency). Used only to fetch the
    access token from oauth2.googleapis.com."""

    def __call__(
        self,
        url: str,
        method: str = "GET",
        body: bytes | None = None,
        headers: Mapping[str, str] | None = None,
        timeout: float | None = TIMEOUT_SECONDS,
        **kwargs: Any,
    ) -> _Reply:
        if not str(url).startswith("https://"):
            raise _transport_error("The token address must be https.")
        request = urllib.request.Request(  # noqa: S310
            url, data=body, headers=dict(headers or {}), method=method
        )
        try:
            with urlopen_no_redirect(request, timeout or TIMEOUT_SECONDS) as reply:
                return _Reply(reply.status, dict(reply.headers), reply.read(MAX_ANSWER_BYTES))
        except urllib.error.HTTPError as exc:
            return _Reply(exc.code, dict(exc.headers or {}), exc.read(MAX_ANSWER_BYTES))
        except (urllib.error.URLError, TimeoutError, OSError):
            raise _transport_error("The token service could not be reached.") from None


def _load_credentials(path: str) -> Any:
    try:
        return service_account.Credentials.from_service_account_file(  # type: ignore[no-untyped-call]
            path, scopes=[SCOPE]
        )
    except (OSError, ValueError):
        raise PermanentError("The FCM credentials file cannot be read.") from None


def access_token(*, force: bool = False) -> str:
    """The cached OAuth2 access token; refreshed when expired (or when ``force`` is set)."""
    path = str(settings.ORGFLOW_FCM_CREDENTIALS_FILE)
    if not path:
        raise PermanentError("FCM credentials are not configured.")
    with _lock:
        if _cache["path"] != path or _cache["credentials"] is None:
            _cache.update(path=path, credentials=_load_credentials(path))
        credentials = _cache["credentials"]
        if force or not credentials.valid:
            try:
                credentials.refresh(UrllibRequest())
            except google_exceptions.TransportError:
                raise TransientError("The Google token service could not be reached.") from None
            except google_exceptions.RefreshError as exc:
                if getattr(exc, "retryable", False):
                    # Google's token service is briefly unavailable (5xx, 429, timeout).
                    raise TransientError("The Google token service is unavailable.") from None
                # The key was revoked or is not accepted; nothing the job can fix by retrying.
                raise PermanentError("Google refused the FCM service-account key.") from None
        return str(credentials.token)


# --- sending ------------------------------------------------------------------------------------


def post(url: str, body: dict[str, Any], token: str) -> Answer:
    """POST one message to FCM. The only network call of this module (tests replace it)."""
    if not url.startswith("https://fcm.googleapis.com/"):
        raise PermanentError("The FCM address is not allowed.")
    request = urllib.request.Request(  # noqa: S310
        url,
        data=json.dumps(body).encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json; charset=UTF-8",
            "Accept": "application/json",
            "User-Agent": "orgflow-push/1",
        },
        method="POST",
    )
    try:
        with urlopen_no_redirect(request, TIMEOUT_SECONDS) as reply:
            return Answer(reply.status, _json(reply.read(MAX_ANSWER_BYTES)))
    except urllib.error.HTTPError as exc:
        return Answer(
            exc.code,
            _json(exc.read(MAX_ANSWER_BYTES)),
            _retry_after(exc.headers.get("Retry-After") if exc.headers else None),
        )
    except (urllib.error.URLError, TimeoutError, OSError):
        raise TransientError("FCM could not be reached.") from None


def _json(raw: bytes) -> dict[str, Any]:
    try:
        data = json.loads(raw)
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _retry_after(value: str | None) -> float | None:
    """Retry-After in seconds, from either a number or an HTTP date; capped at an hour."""
    if not value:
        return None
    try:
        seconds = float(value)
    except ValueError:
        parsed = (
            email.utils.parsedate_to_datetime(value) if email.utils.parsedate_tz(value) else None
        )
        if parsed is None:
            return None
        seconds = parsed.timestamp() - time.time()
    return min(max(seconds, 0.0), MAX_RETRY_AFTER)


def message(
    token: str, *, notification_id: str, link: str, title: str, body: str
) -> dict[str, Any]:
    """The FCM message. It holds only the fixed text, the notification id and the in-app link
    (BR-99): the app reads the real item after the person is signed in."""
    return {
        "message": {
            "token": token,
            "notification": {"title": title, "body": body},
            "data": {"notification_id": notification_id, "link": link},
            "android": {"priority": "HIGH", "notification": {"channel_id": "orgflow"}},
        }
    }


def _error_code(body: dict[str, Any]) -> str:
    """The FCM error code (such as UNREGISTERED) or the status word of the error."""
    error = body.get("error")
    if not isinstance(error, dict):
        return ""
    for detail in error.get("details") or []:
        if isinstance(detail, dict) and detail.get("errorCode"):
            return str(detail["errorCode"])[:60]
    return str(error.get("status") or "")[:60]


def _about_token(body: dict[str, Any]) -> bool:
    """A 400 that complains about the registration token (not about our message)."""
    error = body.get("error")
    if not isinstance(error, dict):
        return False
    for detail in error.get("details") or []:
        for violation in (detail.get("fieldViolations") or []) if isinstance(detail, dict) else []:
            if isinstance(violation, dict) and str(violation.get("field", "")).endswith("token"):
                return True
    return "registration token" in str(error.get("message", "")).lower()


@dataclass(frozen=True)
class Outcome:
    """What happened to one message: ``sent``, ``unregistered`` (the device token is gone; the
    caller switches the device off) or ``rejected`` (FCM refused this one message)."""

    result: str
    status: int
    code: str


def send(payload: dict[str, Any]) -> Outcome:
    """Deliver one message. Raises ``TransientError`` (network, 429, 5xx, with the ``Retry-After``
    the service gave) or ``PermanentError`` when the whole setup is wrong (credentials refused, a
    404 that is not about the device token such as a wrong project, a disabled API)."""
    url = SEND_URL.format(project=settings.ORGFLOW_FCM_PROJECT_ID)
    answer = post(url, payload, access_token())
    if answer.status == 401:
        # An access token can be revoked before it expires: renew it once, then give up.
        answer = post(url, payload, access_token(force=True))
    status, code = answer.status, _error_code(answer.body)
    if 200 <= status < 300:
        return Outcome("sent", status, code)
    if code in _TOKEN_ERRORS or (status == 400 and _about_token(answer.body)):
        return Outcome("unregistered", status, code)
    logger.warning("fcm refused a message", extra={"fcm_status": status, "fcm_error": code})
    what = f"{status} {code}".strip()
    if status in (408, 425, 429) or status >= 500:
        raise TransientError(f"FCM answered {what}.", retry_after=answer.retry_after)
    if status == 401:
        raise PermanentError("FCM refused the service-account credentials (401).")
    if status in (403, 404):
        # Not about this device: a wrong project, a disabled API or missing rights. Every later
        # message would fail the same way, so the job fails and shows up under failed jobs.
        raise PermanentError(f"FCM refused the request ({what}); check the server key and project.")
    return Outcome("rejected", status, code)
