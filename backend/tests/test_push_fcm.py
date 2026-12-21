"""Push through Firebase Cloud Messaging HTTP v1 (DR-07, decision of 2026-12-15). No network: the
FCM transport (``fcm.post``) and the Google token request are replaced by fakes."""

import datetime as dt
import importlib
import io
import json
import logging
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.core.exceptions import ImproperlyConfigured
from django.db import connection

from orgflow.common import clock
from orgflow.common.config import load_config
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.jobs import services as job_services
from orgflow.modules.jobs.models import Job
from orgflow.modules.jobs.registry import PermanentError, TransientError
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications import fcm, push
from orgflow.modules.notifications.interface import notify
from orgflow.modules.notifications.models import Notification, PushDelivery, PushDevice
from tests.leave_world import LeaveWorld, V
from tests.test_config import PRODUCTION, problems
from tests.test_push import OTHER as EXPO_OTHER
from tests.test_push import TOKEN as EXPO_TOKEN
from tests.test_push import push_jobs, register, run_jobs, send, stored

pytestmark = pytest.mark.django_db

DEVICE = "fcm-device-token-aaaaaaaaaaaa:APA91bExample_0001"  # secret-scan: allow (fake)
DEVICE_2 = "fcm-device-token-bbbbbbbbbbbb:APA91bExample_0002"  # secret-scan: allow (fake)
ACCESS = "ya29.fake-access-token-value"  # secret-scan: allow (fake)
PROJECT = "orgflow-demo"


def service_account_json() -> str:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    return json.dumps(
        {
            "type": "service_account",
            "project_id": PROJECT,
            "private_key_id": "key-id-1",
            "private_key": pem,
            "client_email": f"push@{PROJECT}.iam.gserviceaccount.com",
            "client_id": "1",
            "token_uri": "https://oauth2.googleapis.com/token",
        }
    )


@pytest.fixture(scope="module")
def key_json() -> str:
    return service_account_json()


@pytest.fixture
def key_file(tmp_path: Path, key_json: str) -> Path:
    path = tmp_path / "fcm-service-account.json"
    path.write_text(key_json)
    path.chmod(0o600)
    return path


class FakeFcm:
    """Stands in for ``fcm.post`` and ``fcm.access_token``. Answers come from a queue; when it is
    empty every message is accepted."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any], str]] = []
        self.queue: list[fcm.Answer | Exception] = []
        self.token_requests: list[bool] = []

    def access_token(self, *, force: bool = False) -> str:
        self.token_requests.append(force)
        return f"{ACCESS}-{len(self.token_requests)}"

    def post(self, url: str, body: dict[str, Any], token: str) -> fcm.Answer:
        self.calls.append((url, body, token))
        if self.queue:
            answer = self.queue.pop(0)
            if isinstance(answer, Exception):
                raise answer
            return answer
        return fcm.Answer(200, {"name": f"projects/{PROJECT}/messages/0:1"})

    @property
    def messages(self) -> list[dict[str, Any]]:
        return [body["message"] for _, body, _ in self.calls]


def error(status: int, code: str = "", message: str = "", **extra: Any) -> fcm.Answer:
    details = [{"@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError", "errorCode": code}]
    body = {"error": {"code": status, "status": "X", "message": message, "details": details}}
    return fcm.Answer(status, body, extra.get("retry_after"))


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch, settings: Any, key_file: Path) -> FakeFcm:
    settings.ORGFLOW_PUSH_PROVIDER = "fcm"
    settings.ORGFLOW_FCM_CREDENTIALS_FILE = str(key_file)
    settings.ORGFLOW_FCM_PROJECT_ID = PROJECT
    fcm.reset_cache()
    stub = FakeFcm()
    monkeypatch.setattr(fcm, "post", stub.post)
    monkeypatch.setattr(fcm, "access_token", stub.access_token)
    return stub


def register_fcm(lw: LeaveWorld, who: str = "dina", token: str = DEVICE) -> Any:
    return register(lw, who, token, kind="fcm")


# --- registering --------------------------------------------------------------------------------


def test_fcm_is_the_default_kind_and_the_token_is_never_returned(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    response = lw.client("dina").post(
        f"{V}notifications/devices", {"token": DEVICE, "platform": "android"}, format="json"
    )
    assert response.status_code == 200 and response.json()["kind"] == "fcm"
    assert DEVICE not in str(response.json())
    device = PushDevice.objects.get()
    assert device.kind == "fcm" and device.token == DEVICE
    assert device.token_hash == push.token_hash(DEVICE)
    register_fcm(lw)  # a refresh is not a second row
    assert PushDevice.objects.count() == 1


def test_the_token_format_is_checked_per_kind(lw: LeaveWorld, fake: FakeFcm) -> None:
    client = lw.client("dina")

    def post(token: str, kind: str) -> Any:
        return client.post(
            f"{V}notifications/devices", {"token": token, "kind": kind}, format="json"
        )

    assert post("a" * 4096, "fcm").status_code == 200  # the longest accepted
    assert post("a" * 4097, "fcm").status_code == 400
    assert post("two words", "fcm").status_code == 400
    assert post("", "fcm").status_code == 400
    assert post(DEVICE, "apns").status_code == 400
    assert post("not-an-expo-token", "expo").status_code == 400
    assert post(EXPO_TOKEN, "expo").status_code == 200
    assert PushDevice.objects.count() == 2


def test_an_unusable_fcm_setup_means_push_is_off(
    lw: LeaveWorld, fake: FakeFcm, settings: Any
) -> None:
    settings.ORGFLOW_FCM_CREDENTIALS_FILE = ""
    settings.ORGFLOW_FCM_PROJECT_ID = ""
    refused = register_fcm(lw)
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "FEATURE_DISABLED"
    me = lw.client("dina").get(f"{V}me").json()
    notifications = next(m for m in me["modules"] if m["key"] == "notifications")
    assert "notifications.push" not in notifications["features"]
    send(lw)
    assert push_jobs() == [] and fake.calls == []  # a no-op, and in-app items still arrive
    assert Notification.objects.count() == 1


def test_with_the_key_the_feature_shows_in_me(lw: LeaveWorld, fake: FakeFcm) -> None:
    me = lw.client("dina").get(f"{V}me").json()
    notifications = next(m for m in me["modules"] if m["key"] == "notifications")
    assert "notifications.push" in notifications["features"]


# --- sending ------------------------------------------------------------------------------------


def test_a_message_carries_the_notification_text_and_the_bearer_token(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    register_fcm(lw)
    notify(
        [lw.w.users["dina"]],
        source_module="leave",
        kind="leave.test",
        title="Leave request needs approval",
        body="Maria Khan, 3 days",
        link="/leave/applications/1",
    )
    run_jobs()
    (url, body, token) = fake.calls[0]
    notification = Notification.objects.get()
    assert url == f"https://fcm.googleapis.com/v1/projects/{PROJECT}/messages:send"
    assert token.startswith(ACCESS)
    assert body == {
        "message": {
            "token": DEVICE,
            "notification": {"title": "Leave request needs approval", "body": "Maria Khan, 3 days"},
            "data": {"notification_id": str(notification.pk), "link": "/leave/applications/1"},
            "android": {"priority": "HIGH", "notification": {"channel_id": "orgflow"}},
        }
    }
    assert all(isinstance(v, str) for v in body["message"]["data"].values())
    delivery = PushDelivery.objects.get()
    assert delivery.status == "sent" and delivery.ticket_id == ""
    assert push_jobs(push.RECEIPT_TASK) == []  # FCM answers at once: no receipt job
    assert push_jobs()[0].status == "succeeded"


def test_a_retried_job_never_resends_an_accepted_message(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    ids = [str(Notification.objects.get().pk)]
    push.send(ids)
    push.send(ids)
    assert len(fake.calls) == 1


def test_unregistered_switches_the_device_off_without_failing_the_job(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(404, "UNREGISTERED", "Requested entity was not found."))
    run_jobs()
    assert not PushDevice.objects.get().is_active
    assert PushDelivery.objects.get().status == "rejected"
    assert push_jobs()[0].status == "succeeded"
    send(lw)
    run_jobs()
    assert len(fake.calls) == 1  # nothing more is sent to a device that is gone


def test_an_invalid_token_switches_the_device_off(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(
        error(
            400, "INVALID_ARGUMENT", "The registration token is not a valid FCM registration token"
        )
    )
    run_jobs()
    assert not PushDevice.objects.get().is_active
    assert push_jobs()[0].status == "succeeded"


def test_sender_mismatch_switches_the_device_off(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(403, "SENDER_ID_MISMATCH", "SenderId mismatch"))
    run_jobs()
    assert not PushDevice.objects.get().is_active


def test_a_refused_message_is_recorded_and_the_next_device_still_gets_its_message(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    register_fcm(lw)
    register_fcm(lw, "dina", DEVICE_2)
    send(lw)
    fake.queue.append(error(400, "INVALID_ARGUMENT", "Invalid value at 'message.data'"))
    run_jobs()
    assert len(fake.calls) == 2  # the second device was not held up by the first
    assert PushDevice.objects.filter(is_active=True).count() == 2  # nobody is switched off
    assert sorted(PushDelivery.objects.values_list("status", flat=True)) == ["rejected", "sent"]
    assert push_jobs()[0].status == "succeeded"


def test_a_404_that_is_not_about_the_token_fails_the_job_and_keeps_every_device(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(404, "", "Requested entity was not found."))  # wrong project or path
    run_jobs()
    assert PushDevice.objects.get().is_active
    assert PushDelivery.objects.count() == 0
    job = push_jobs()[0]
    assert job.status == "failed" and "404" in job.last_error


def test_403_other_than_a_token_error_fails_the_job(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(403, "PERMISSION_DENIED", "API disabled"))
    run_jobs()
    assert PushDevice.objects.get().is_active
    assert push_jobs()[0].status == "failed"


def test_switching_a_device_off_is_logged_and_counted(
    lw: LeaveWorld, fake: FakeFcm, caplog: pytest.LogCaptureFixture
) -> None:
    register_fcm(lw)
    register_fcm(lw, "dina", DEVICE_2)
    send(lw)
    ids = [str(Notification.objects.get().pk)]
    fake.queue.extend([error(403, "SENDER_ID_MISMATCH", "SenderId mismatch"), fcm.Answer(200, {})])
    caplog.set_level(logging.WARNING, logger="orgflow.notifications")
    result = push.send(ids)
    assert result == {"sent": 1, "rejected": 1, "switched_off": 1}
    switched = [r for r in caplog.records if r.getMessage() == "push device switched off"]
    assert len(switched) == 1
    assert (switched[0].fcm_status, switched[0].fcm_error) == (403, "SENDER_ID_MISMATCH")  # type: ignore[attr-defined]
    assert DEVICE not in caplog.text and DEVICE_2 not in caplog.text


def test_401_refreshes_the_access_token_once_and_then_succeeds(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(401, "UNAUTHENTICATED", "expired"))
    run_jobs()
    assert fake.token_requests == [False, True]
    assert fake.calls[0][2] != fake.calls[1][2]  # the second request used the new token
    assert push_jobs()[0].status == "succeeded"


def test_a_second_401_is_a_permanent_failure(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.extend([error(401, "UNAUTHENTICATED"), error(401, "UNAUTHENTICATED")])
    run_jobs()
    assert fake.token_requests == [False, True]  # refreshed once, not in a loop
    job = push_jobs()[0]
    assert job.status == "failed" and "401" in job.last_error
    assert PushDelivery.objects.count() == 0 and PushDevice.objects.get().is_active


def test_429_waits_for_retry_after(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(429, "QUOTA_EXCEEDED", retry_after=900.0))
    now = clock.now()
    job_services.run_next(now=now)
    job = push_jobs()[0]
    assert job.status == "queued" and job.attempts == 1
    assert job.run_at >= now + dt.timedelta(seconds=899)  # longer than the 30 s backoff
    job_services.run_next(now=job.run_at + dt.timedelta(seconds=1))
    job.refresh_from_db()
    assert job.status == "succeeded" and PushDelivery.objects.get().status == "sent"


def test_5xx_and_network_errors_retry_with_backoff(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(503, "UNAVAILABLE"))
    job_services.run_next(now=clock.now())
    job = push_jobs()[0]
    assert job.status == "queued" and job.attempts == 1 and "503" in job.last_error
    fake.queue.append(TransientError("FCM could not be reached."))
    job_services.run_next(now=job.run_at + dt.timedelta(seconds=1))
    job.refresh_from_db()
    assert job.status == "queued" and job.attempts == 2
    job_services.run_next(now=job.run_at + dt.timedelta(seconds=1))
    job.refresh_from_db()
    assert job.status == "succeeded"
    assert len(PushDelivery.objects.all()) == 1


def test_a_retry_continues_with_the_devices_that_are_left(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw, token=DEVICE)
    register_fcm(lw, token=DEVICE_2)
    send(lw)
    fake.queue.append(fcm.Answer(200, {}))
    fake.queue.append(error(500, "INTERNAL"))
    job_services.run_next(now=clock.now())
    job = push_jobs()[0]
    assert job.status == "queued" and PushDelivery.objects.count() == 1
    job_services.run_next(now=job.run_at + dt.timedelta(seconds=1))
    assert PushDelivery.objects.count() == 2
    assert len(fake.calls) == 3  # two first time (one failed), one on the retry
    sent_to = [m["token"] for m in fake.messages]
    assert sorted(set(sent_to)) == sorted([DEVICE, DEVICE_2])


# --- provider and kinds -------------------------------------------------------------------------


def test_only_devices_of_the_configured_provider_receive_the_message(
    lw: LeaveWorld, fake: FakeFcm, monkeypatch: pytest.MonkeyPatch, settings: Any
) -> None:
    register_fcm(lw)
    register(lw, token=EXPO_TOKEN, kind="expo")
    expo_calls: list[Any] = []

    def expo_post(url: str, body: Any) -> Any:
        expo_calls.append(body)
        return {"data": [{"status": "ok", "id": f"t{i}"} for i, _ in enumerate(body)]}

    monkeypatch.setattr(push, "post_json", expo_post)
    send(lw)
    run_jobs()
    assert [m["token"] for m in fake.messages] == [DEVICE] and expo_calls == []
    settings.ORGFLOW_PUSH_PROVIDER = "expo"
    send(lw)
    run_jobs()
    assert [m["to"] for body in expo_calls for m in body] == [EXPO_TOKEN]
    assert len(fake.calls) == 1


def test_no_device_of_the_provider_means_no_job(lw: LeaveWorld, fake: FakeFcm) -> None:
    register(lw, token=EXPO_TOKEN, kind="expo")  # the server sends through FCM
    send(lw)
    assert push_jobs() == [] and fake.calls == []


def test_feature_and_environment_switches_still_apply(
    lw: LeaveWorld, fake: FakeFcm, settings: Any
) -> None:
    register_fcm(lw)
    module_services.set_feature("notifications.push", False, actor=SYSTEM_ACTOR)
    send(lw)
    module_services.set_feature("notifications.push", True, actor=SYSTEM_ACTOR)
    settings.ORGFLOW_PUSH_ENABLED = False
    send(lw)
    assert push_jobs() == [] and fake.calls == []


def test_a_job_queued_before_the_key_went_away_sends_nothing(
    lw: LeaveWorld, fake: FakeFcm, settings: Any
) -> None:
    register_fcm(lw)
    send(lw)
    settings.ORGFLOW_FCM_PROJECT_ID = ""
    run_jobs()
    assert fake.calls == []


# --- access token -------------------------------------------------------------------------------


class FakeTokenRequest(fcm.UrllibRequest):
    """Answers the Google token request; counts how often it is asked."""

    calls: list[dict[str, Any]] = []
    expires_in = 3600

    def __call__(
        self,
        url: str,
        method: str = "GET",
        body: Any = None,
        headers: Any = None,
        timeout: Any = None,
        **kw: Any,
    ) -> fcm._Reply:
        FakeTokenRequest.calls.append({"url": url, "method": method})
        payload = {
            "access_token": f"{ACCESS}-{len(FakeTokenRequest.calls)}",
            "expires_in": self.expires_in,
        }
        return fcm._Reply(200, {}, json.dumps(payload).encode())


@pytest.fixture
def real_credentials(
    settings: Any, key_file: Path, monkeypatch: pytest.MonkeyPatch
) -> type[FakeTokenRequest]:
    settings.ORGFLOW_FCM_CREDENTIALS_FILE = str(key_file)
    settings.ORGFLOW_FCM_PROJECT_ID = PROJECT
    fcm.reset_cache()
    FakeTokenRequest.calls = []
    FakeTokenRequest.expires_in = 3600
    monkeypatch.setattr(fcm, "UrllibRequest", FakeTokenRequest)
    return FakeTokenRequest


def test_the_access_token_is_cached_until_it_expires(real_credentials: Any) -> None:
    first = fcm.access_token()
    assert fcm.access_token() == first and len(real_credentials.calls) == 1
    assert real_credentials.calls[0]["url"] == "https://oauth2.googleapis.com/token"
    renewed = fcm.access_token(force=True)
    assert renewed != first and len(real_credentials.calls) == 2
    assert fcm.access_token() == renewed and len(real_credentials.calls) == 2
    with fcm._lock:
        fcm._cache["credentials"].expiry = clock.now().replace(tzinfo=None) - dt.timedelta(
            minutes=1
        )
    assert fcm.access_token() != renewed and len(real_credentials.calls) == 3


def test_the_scope_is_firebase_messaging(real_credentials: Any) -> None:
    fcm.access_token()
    assert fcm._cache["credentials"].scopes == [
        "https://www.googleapis.com/auth/firebase.messaging"
    ]


def test_token_errors_are_classified_and_never_quote_the_key(
    settings: Any, key_file: Path, monkeypatch: pytest.MonkeyPatch, key_json: str
) -> None:
    from google.auth import exceptions as google_exceptions

    settings.ORGFLOW_FCM_CREDENTIALS_FILE = str(key_file)
    fcm.reset_cache()

    class Down(fcm.UrllibRequest):
        def __call__(
            self,
            url: str,
            method: str = "GET",
            body: Any = None,
            headers: Any = None,
            timeout: Any = None,
            **kw: Any,
        ) -> fcm._Reply:
            raise google_exceptions.TransportError("no route")  # type: ignore[no-untyped-call]

    monkeypatch.setattr(fcm, "UrllibRequest", Down)
    with pytest.raises(TransientError):
        fcm.access_token()

    class Refused(fcm.UrllibRequest):
        def __call__(
            self,
            url: str,
            method: str = "GET",
            body: Any = None,
            headers: Any = None,
            timeout: Any = None,
            **kw: Any,
        ) -> fcm._Reply:
            return fcm._Reply(400, {}, b'{"error": "invalid_grant", "error_description": "bad"}')

    monkeypatch.setattr(fcm, "UrllibRequest", Refused)
    with pytest.raises(PermanentError) as caught:
        fcm.access_token()
    assert "BEGIN" not in str(caught.value) and PROJECT not in str(caught.value)
    settings.ORGFLOW_FCM_CREDENTIALS_FILE = str(key_file) + ".gone"
    with pytest.raises(PermanentError):
        fcm.access_token()


def test_the_token_request_uses_https_only() -> None:
    from google.auth import exceptions as google_exceptions

    with pytest.raises(google_exceptions.TransportError):
        fcm.UrllibRequest()("http://oauth2.googleapis.com/token")  # noqa


# --- real transport (urllib faked) --------------------------------------------------------------


class Reply:
    status = 200

    def __init__(self, body: bytes = b'{"name": "projects/p/messages/1"}') -> None:
        self._body = body

    def __enter__(self) -> "Reply":
        return self

    def __exit__(self, *a: Any) -> None:
        return None

    def read(self, n: int = -1) -> bytes:
        return self._body


def test_post_sends_json_with_a_bearer_header_and_a_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: dict[str, Any] = {}

    def fake_open(request: Any, timeout: float) -> Reply:
        seen.update(auth=request.get_header("Authorization"), timeout=timeout, url=request.full_url)
        seen["body"] = json.loads(request.data)
        return Reply()

    monkeypatch.setattr(fcm, "urlopen_no_redirect", fake_open)
    answer = fcm.post("https://fcm.googleapis.com/v1/projects/p/messages:send", {"a": 1}, "tok")
    assert answer.status == 200 and seen["auth"] == "Bearer tok" and seen["timeout"] == 10
    assert seen["body"] == {"a": 1}
    with pytest.raises(PermanentError):
        fcm.post("https://evil.example.org/v1/projects/p/messages:send", {}, "tok")
    with pytest.raises(PermanentError):
        fcm.post("http://fcm.googleapis.com/v1/projects/p/messages:send", {}, "tok")


def test_post_reads_http_errors_and_retry_after(monkeypatch: pytest.MonkeyPatch) -> None:
    def refused(request: Any, timeout: float) -> Reply:
        raise urllib.error.HTTPError(
            request.full_url,
            429,
            "slow down",
            {"Retry-After": "120"},  # type: ignore[arg-type]
            io.BytesIO(b'{"error": {"status": "RESOURCE_EXHAUSTED"}}'),
        )

    monkeypatch.setattr(fcm, "urlopen_no_redirect", refused)
    answer = fcm.post("https://fcm.googleapis.com/v1/projects/p/messages:send", {}, ACCESS)
    assert answer.status == 429 and answer.retry_after == 120.0
    assert answer.body["error"]["status"] == "RESOURCE_EXHAUSTED"

    def down(request: Any, timeout: float) -> Reply:
        raise urllib.error.URLError(f"no route with {ACCESS}")

    monkeypatch.setattr(fcm, "urlopen_no_redirect", down)
    with pytest.raises(TransientError) as caught:
        fcm.post("https://fcm.googleapis.com/v1/projects/p/messages:send", {}, ACCESS)
    assert ACCESS not in str(caught.value)


def test_retry_after_accepts_seconds_dates_and_is_capped() -> None:
    assert fcm._retry_after("30") == 30.0
    assert fcm._retry_after("999999") == 3600.0
    assert fcm._retry_after("-5") == 0.0
    assert fcm._retry_after("garbage") is None and fcm._retry_after(None) is None
    in_a_minute = (clock.now() + dt.timedelta(seconds=90)).strftime("%a, %d %b %Y %H:%M:%S GMT")
    assert 60 <= (fcm._retry_after(in_a_minute) or 0) <= 91


def test_a_garbled_answer_is_not_mistaken_for_success(lw: LeaveWorld, fake: FakeFcm) -> None:
    register_fcm(lw)
    send(lw)
    fake.queue.append(fcm.Answer(502, {}))
    job_services.run_next(now=clock.now())
    assert push_jobs()[0].status == "queued" and PushDelivery.objects.count() == 0


# --- secrets ------------------------------------------------------------------------------------


def test_no_secret_reaches_logs_audit_or_job_data(
    lw: LeaveWorld, fake: FakeFcm, caplog: pytest.LogCaptureFixture, key_json: str
) -> None:
    caplog.set_level(logging.DEBUG)
    register_fcm(lw)
    send(lw)
    fake.queue.append(error(401, "UNAUTHENTICATED"))
    fake.queue.append(error(401, "UNAUTHENTICATED"))
    run_jobs()
    register_fcm(lw, token=DEVICE_2)
    send(lw)
    fake.queue.append(error(404, "UNREGISTERED"))
    run_jobs()
    blob = " ".join(str(e.__dict__) for e in AuditEntry.objects.all())
    blob += " ".join(str(j.args) + j.last_error for j in Job.objects.all())
    blob += caplog.text
    key = json.loads(key_json)
    for secret in (DEVICE, DEVICE_2, ACCESS, key["private_key"], key["private_key_id"]):
        assert secret not in blob
    assert "BEGIN PRIVATE KEY" not in blob


def test_the_credentials_object_never_prints_the_key(real_credentials: Any, key_json: str) -> None:
    fcm.access_token()
    shown = repr(fcm._cache) + str(fcm._cache["credentials"].__dict__.get("_project_id"))
    assert json.loads(key_json)["private_key"][:40] not in shown


# --- configuration ------------------------------------------------------------------------------


def env(path: Path | str, **extra: str) -> dict[str, str]:
    return {**PRODUCTION, "ORGFLOW_FCM_CREDENTIALS_FILE": str(path), **extra}


def test_defaults_provider_fcm_without_a_key() -> None:
    config = load_config(PRODUCTION)
    assert config.push_provider == "fcm" and config.fcm_credentials_file == ""
    assert config.fcm_project_id == ""  # push is simply unavailable


def test_the_provider_must_be_fcm_or_expo() -> None:
    assert load_config({**PRODUCTION, "ORGFLOW_PUSH_PROVIDER": "Expo"}).push_provider == "expo"
    assert "ORGFLOW_PUSH_PROVIDER" in problems({**PRODUCTION, "ORGFLOW_PUSH_PROVIDER": "apns"})


def test_a_good_key_file_gives_the_project_id(key_file: Path) -> None:
    config = load_config(env(key_file))
    assert config.fcm_project_id == PROJECT and config.fcm_credentials_file == str(key_file)
    assert "private_key" not in repr(config)


def test_production_refuses_a_key_file_others_can_read(key_file: Path) -> None:
    for mode in (0o640, 0o604, 0o644, 0o660):
        key_file.chmod(mode)
        text = problems(env(key_file))
        assert "ORGFLOW_FCM_CREDENTIALS_FILE" in text and "readable only" in text
        assert "private_key" not in text and PROJECT not in text
    key_file.chmod(0o400)
    assert load_config(env(key_file)).fcm_project_id == PROJECT


def test_development_only_warns_and_push_stays_unavailable(
    key_file: Path, caplog: pytest.LogCaptureFixture
) -> None:
    key_file.chmod(0o644)
    config = load_config(
        {
            "ORGFLOW_ENV": "development",
            "ORGFLOW_SECRET_KEY": "x" * 60,
            "ORGFLOW_FCM_CREDENTIALS_FILE": str(key_file),
        }
    )
    assert config.fcm_project_id == ""
    assert "readable only" in caplog.text and "private_key" not in caplog.text


def test_missing_relative_or_invalid_key_files_are_refused(tmp_path: Path, key_file: Path) -> None:
    assert "ORGFLOW_FCM_CREDENTIALS_FILE" in problems(env(tmp_path / "missing.json"))
    assert "absolute" in problems(env("relative/key.json"))
    assert "regular file" in problems(env(tmp_path))
    for content in (
        "not json",
        "[]",
        json.dumps({"type": "authorized_user"}),
        json.dumps({"type": "service_account", "project_id": "p"}),
    ):
        bad = tmp_path / "bad.json"
        bad.write_text(content)
        bad.chmod(0o600)
        text = problems(env(bad))
        assert "ORGFLOW_FCM_CREDENTIALS_FILE" in text and "service_account" not in text


def test_a_settings_error_is_raised_as_improperly_configured(tmp_path: Path) -> None:
    with pytest.raises(ImproperlyConfigured):
        load_config(env(tmp_path / "nope.json"))


# --- migration ----------------------------------------------------------------------------------


def test_existing_devices_become_expo_devices(lw: LeaveWorld) -> None:
    user = lw.w.users["dina"]
    with connection.cursor() as cursor:
        # A row written by the previous release (a code rollback): no kind and no hash.
        cursor.execute(
            "INSERT INTO notifications_pushdevice (id, created_at, updated_at, user_id,"
            " expo_token, platform, app_version, last_seen_at, is_active)"
            " VALUES (gen_random_uuid(), now(), now(), %s, %s, 'android', '', now(), true)",
            [user.pk, EXPO_OTHER],
        )
    device = PushDevice.objects.get()
    assert device.kind == "expo" and device.token_hash is None
    assert device.token == EXPO_OTHER  # the old column name still holds it


def test_a_device_the_previous_release_wrote_is_adopted_not_duplicated(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    user = lw.w.users["dina"]
    with connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO notifications_pushdevice (id, created_at, updated_at, user_id,"
            " expo_token, platform, app_version, last_seen_at, is_active)"
            " VALUES (gen_random_uuid(), now(), now(), %s, %s, 'android', '', now(), true)",
            [user.pk, EXPO_OTHER],
        )
    response = register(lw, "dina", EXPO_OTHER, kind="expo")
    assert response.status_code == 200
    device = PushDevice.objects.get()
    assert device.token_hash == push.token_hash(EXPO_OTHER)


def test_two_rows_without_a_hash_do_not_collide(lw: LeaveWorld) -> None:
    user = lw.w.users["dina"]
    with connection.cursor() as cursor:
        for token in (EXPO_OTHER, EXPO_TOKEN):
            cursor.execute(
                "INSERT INTO notifications_pushdevice (id, created_at, updated_at, user_id,"
                " expo_token, platform, app_version, last_seen_at, is_active)"
                " VALUES (gen_random_uuid(), now(), now(), %s, %s, 'android', '', now(), true)",
                [user.pk, token],
            )
    assert PushDevice.objects.count() == 2


def test_the_http_clients_do_not_follow_redirects() -> None:
    handler = fcm._NoRedirect()
    request = urllib.request.Request("https://fcm.googleapis.com/v1/x", headers={"X": "y"})
    target = "https://evil.example/"
    assert handler.redirect_request(request, None, 302, "Found", {}, target) is None


def test_the_migration_fills_the_hash_of_existing_rows(lw: LeaveWorld) -> None:
    from django.apps import apps

    migration = importlib.import_module(
        "orgflow.modules.notifications.migrations.0003_push_device_kind"
    )
    device = PushDevice.objects.create(user=lw.w.users["dina"], **stored(EXPO_OTHER))
    PushDevice.objects.filter(pk=device.pk).update(token_hash="x" * 64)
    migration.fill_hashes(apps, None)
    assert PushDevice.objects.get(pk=device.pk).token_hash == push.token_hash(EXPO_OTHER)


def test_a_busy_google_token_service_is_retried_not_blamed_on_the_key(
    settings: Any, key_file: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.ORGFLOW_FCM_CREDENTIALS_FILE = str(key_file)
    fcm.reset_cache()

    class Busy(fcm.UrllibRequest):
        def __call__(
            self,
            url: str,
            method: str = "GET",
            body: Any = None,
            headers: Any = None,
            timeout: Any = None,
            **kw: Any,
        ) -> fcm._Reply:
            return fcm._Reply(503, {}, b'{"error": "temporarily_unavailable"}')

    monkeypatch.setattr(fcm, "UrllibRequest", Busy)
    with pytest.raises(TransientError):
        fcm.access_token()


def test_fcm_text_is_trimmed_and_messaging_keeps_a_content_free_body(
    lw: LeaveWorld, fake: FakeFcm
) -> None:
    register_fcm(lw)
    notify(
        [lw.w.users["dina"]],
        source_module="leave",
        kind="leave.test",
        title="T" * 150,
        body="B" * 400,
        link="/x",
    )
    notify(
        [lw.w.users["dina"]],
        source_module="leave",  # messaging is not enabled in this world; the kind decides
        kind="messaging.message",
        title="New message from Maria Khan",
        body="secret message text",
        link="/messaging/1",
    )
    run_jobs()
    shown = [m["notification"] for m in fake.messages]
    long = next(n for n in shown if n["title"].startswith("T"))
    assert len(long["title"]) == push.TITLE_LIMIT and long["title"].endswith("\u2026")
    assert len(long["body"]) == push.BODY_LIMIT and long["body"].endswith("\u2026")
    chat = next(n for n in shown if n["title"].startswith("New message"))
    assert chat == {"title": "New message from Maria Khan", "body": push.MESSAGING_BODY}
    assert "secret" not in str(fake.messages)
