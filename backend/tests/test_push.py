"""Push notifications through the Expo push service (DR-07, BR-98, BR-99). No network: the HTTP
transport (``push.post_json``) is replaced by a fake."""

import datetime as dt
import logging
from typing import Any

import pytest

from orgflow.common import clock
from orgflow.modules.accounts import services as account_services
from orgflow.modules.accounts import sessions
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

pytestmark = pytest.mark.django_db

TOKEN = "ExponentPushToken[abcdefghijklmnopqrstuv]"  # secret-scan: allow (fake)
OTHER = "ExponentPushToken[zyxwvutsrqponmlkjihgfe]"


class FakeExpo:
    """Records every request; answers with ok tickets unless told otherwise."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, Any]] = []
        self.errors: dict[str, str] = {}
        self.fail: Exception | None = None
        self.receipts: dict[str, dict[str, Any]] = {}

    def __call__(self, url: str, body: Any) -> Any:
        if self.fail:
            raise self.fail
        self.calls.append((url, body))
        if url.endswith("/getReceipts"):
            return {"data": {i: self.receipts.get(i, {"status": "ok"}) for i in body["ids"]}}
        data = []
        for index, message in enumerate(body):
            error = self.errors.get(message["to"])
            data.append(
                {"status": "error", "message": "x", "details": {"error": error}}
                if error
                else {"status": "ok", "id": f"ticket-{len(self.calls)}-{index}"}
            )
        return {"data": data}

    @property
    def messages(self) -> list[dict[str, Any]]:
        return [m for url, body in self.calls if url.endswith("/send") for m in body]


@pytest.fixture(autouse=True)
def _expo_provider(settings: Any) -> None:
    """These tests cover the Expo provider; test_push_fcm.py covers FCM."""
    settings.ORGFLOW_PUSH_PROVIDER = "expo"


@pytest.fixture
def expo(monkeypatch: pytest.MonkeyPatch) -> FakeExpo:
    fake = FakeExpo()
    monkeypatch.setattr(push, "post_json", fake)
    return fake


def stored(token: str, kind: str = "expo") -> dict[str, str]:
    """Model fields of a device that is created directly."""
    return {"token": token, "token_hash": push.token_hash(token), "kind": kind}


def register(lw: LeaveWorld, who: str = "dina", token: str = TOKEN, kind: str = "expo") -> Any:
    return lw.client(who).post(
        f"{V}notifications/devices",
        {"token": token, "kind": kind, "platform": "android", "app_version": "0.1.0"},
        format="json",
    )


def send(lw: LeaveWorld, who: str = "dina", title: str = "Leave approved") -> int:
    return notify(
        [lw.w.users[who]],
        source_module="leave",
        kind="leave.test",
        title=title,
        link="/leave/applications/1",
    )


def run_jobs(*tasks: str) -> None:
    while job_services.run_next():
        pass


def push_jobs(task: str = push.SEND_TASK) -> list[Job]:
    return list(Job.objects.filter(task=task))


# --- registering --------------------------------------------------------------------------------


def test_register_refresh_and_remove_a_device(lw: LeaveWorld) -> None:
    first = register(lw)
    assert first.status_code == 200
    body = first.json()
    assert set(body) == {"id", "kind", "platform", "app_version", "last_seen_at", "is_active"}
    assert TOKEN not in str(body)  # the token is never returned
    assert register(lw).json()["id"] == body["id"]  # refresh, not a second row
    assert PushDevice.objects.count() == 1
    assert lw.client("carol").delete(f"{V}notifications/devices/{body['id']}").status_code == 404
    assert lw.client("dina").delete(f"{V}notifications/devices/{body['id']}").status_code == 204
    assert lw.client("dina").delete(f"{V}notifications/devices/{body['id']}").status_code == 404
    assert lw.client("dina").delete(f"{V}notifications/devices/not-a-uuid").status_code == 404
    assert not PushDevice.objects.exists()


def test_register_validates_input(lw: LeaveWorld) -> None:
    client = lw.client("dina")
    bad = client.post(f"{V}notifications/devices", {"token": "nope", "kind": "expo"}, format="json")
    assert bad.status_code == 400
    assert bad.json()["error"]["details"][0]["field"] == "token"
    assert (
        client.post(
            f"{V}notifications/devices",
            {"token": TOKEN, "kind": "expo", "platform": "web"},
            format="json",
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"{V}notifications/devices", {"token": TOKEN, "kind": "expo", "extra": 1}, format="json"
        ).status_code
        == 400
    )
    assert not PushDevice.objects.exists()


def test_a_token_that_moves_to_another_person_follows_the_signed_in_user(lw: LeaveWorld) -> None:
    register(lw, "dina")
    register(lw, "carol")
    device = PushDevice.objects.get()
    assert device.user_id == lw.w.users["carol"].pk


def test_registering_needs_the_push_feature_but_removing_does_not(lw: LeaveWorld) -> None:
    device_id = register(lw).json()["id"]
    module_services.set_feature("notifications.push", False, actor=SYSTEM_ACTOR)
    refused = register(lw, token=OTHER)
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "FEATURE_DISABLED"
    assert lw.client("dina").delete(f"{V}notifications/devices/{device_id}").status_code == 204


def test_registering_needs_a_signed_in_user(lw: LeaveWorld) -> None:
    from rest_framework.test import APIClient

    response = APIClient().post(f"{V}notifications/devices", {"token": TOKEN}, format="json")
    assert response.status_code == 401


# --- sending ------------------------------------------------------------------------------------


def test_a_notification_queues_one_job_and_the_message_carries_its_text(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    register(lw)
    notify(
        [lw.w.users["dina"]],
        source_module="leave",
        kind="leave.test",
        title="Leave request needs approval",
        body="Maria Khan, 3 days",
        link="/leave/applications/1",
    )
    jobs = push_jobs()
    assert len(jobs) == 1 and jobs[0].module == "notifications"
    assert TOKEN not in str(jobs[0].args)  # job arguments hold IDs only
    assert "Maria" not in str(jobs[0].args)
    run_jobs()
    (message,) = expo.messages
    notification = Notification.objects.get()
    assert message["to"] == TOKEN
    assert message["title"] == "Leave request needs approval"
    assert message["body"] == "Maria Khan, 3 days"
    assert message["data"] == {
        "notification_id": str(notification.pk),
        "link": "/leave/applications/1",
    }
    assert PushDelivery.objects.get().status == "sent"


def test_expo_text_is_trimmed_and_messaging_keeps_a_content_free_body(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    register(lw)
    notify([lw.w.users["dina"]], source_module="leave", kind="k", title="T" * 150, body="B" * 400)
    notify(
        [lw.w.users["dina"]],
        source_module="leave",  # messaging is not enabled in this world; the kind decides
        kind="messaging.message",
        title="New message in Sales",
        body="secret message text",
    )
    send(lw, title="No body here")
    run_jobs()
    by_title = {m["title"][:3]: m for m in expo.messages}
    assert len(by_title["TTT"]["title"]) == push.TITLE_LIMIT
    assert len(by_title["TTT"]["body"]) == push.BODY_LIMIT
    assert by_title["New"]["body"] == push.MESSAGING_BODY
    assert by_title["No "]["body"] == push.EMPTY_BODY
    assert "secret" not in str(expo.messages)


def test_the_setting_for_titles_is_gone(lw: LeaveWorld, expo: FakeExpo) -> None:
    admin = lw.client("alice")
    lw.grant(
        "alice",
        ("organization.profile.view", "organization"),
        ("organization.profile.update", "organization"),
        ("organization.settings.manage", "organization"),
    )
    assert "push_preview" not in admin.get(f"{V}organization").json()
    # The removed setting is not accepted any more.
    sent = admin.patch(f"{V}organization", {"push_preview": "title"}, format="json")
    assert sent.status_code == 400


def test_no_device_means_no_job(lw: LeaveWorld, expo: FakeExpo) -> None:
    send(lw)
    assert push_jobs() == [] and expo.calls == []


def test_feature_off_or_environment_off_sends_nothing(
    lw: LeaveWorld, expo: FakeExpo, settings: Any
) -> None:
    register(lw)
    module_services.set_feature("notifications.push", False, actor=SYSTEM_ACTOR)
    send(lw)
    assert push_jobs() == []
    module_services.set_feature("notifications.push", True, actor=SYSTEM_ACTOR)
    settings.ORGFLOW_PUSH_ENABLED = False
    send(lw)
    assert push_jobs() == [] and expo.calls == []
    assert Notification.objects.count() == 2  # in-app notifications are unaffected


def test_a_job_queued_before_the_feature_was_switched_off_is_skipped(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    register(lw)
    send(lw)
    module_services.set_feature("notifications.push", False, actor=SYSTEM_ACTOR)
    run_jobs()
    job = push_jobs()[0]
    assert job.status == "skipped" and job.last_error == "FEATURE_DISABLED"
    assert expo.calls == []


def test_a_disabled_source_module_is_not_pushed(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    send(lw)
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    run_jobs()
    assert expo.messages == []


def test_a_read_notification_is_not_pushed(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    send(lw)
    lw.client("dina").post(f"{V}notifications/read-all")
    run_jobs()
    assert expo.messages == []


def test_only_the_recipients_devices_receive_it(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw, "dina")
    register(lw, "carol", OTHER)
    send(lw, "dina")
    run_jobs()
    assert [m["to"] for m in expo.messages] == [TOKEN]


def test_a_retried_job_never_sends_the_same_message_twice(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    send(lw)
    ids = [str(Notification.objects.get().pk)]
    push.send(ids)
    push.send(ids)
    assert len(expo.messages) == 1


def test_large_sets_go_out_in_batches_of_100(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    device = PushDevice.objects.get()
    for _ in range(2):
        PushDevice.objects.create(
            user=device.user,
            session=device.session,
            **stored(f"ExponentPushToken[bulk{len(expo.calls)}{_}abcdefgh]"),
        )
    for i in range(40):
        notify([lw.w.users["dina"]], source_module="leave", kind="k", title=f"n{i}")
    Job.objects.all().delete()
    push.send([str(n.pk) for n in Notification.objects.all()])
    sizes = [len(b) for u, b in expo.calls if u.endswith("/send")]
    assert sum(sizes) == 40 * 3 and sizes == [100, 20]


# --- failures -----------------------------------------------------------------------------------


def test_device_not_registered_switches_the_device_off(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    expo.errors[TOKEN] = "DeviceNotRegistered"
    send(lw)
    run_jobs()
    assert PushDevice.objects.get().is_active is False
    assert PushDelivery.objects.get().status == "rejected"
    send(lw, title="second")
    assert len(push_jobs()) == 1  # no active device: no new job


def test_other_ticket_errors_are_kept_without_switching_the_device_off(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    register(lw)
    expo.errors[TOKEN] = "MessageRateExceeded"
    send(lw)
    run_jobs()
    assert PushDevice.objects.get().is_active is True


def test_receipts_are_checked_later_and_can_switch_a_device_off(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    register(lw)
    send(lw)
    run_jobs()
    receipt_jobs = push_jobs(push.RECEIPT_TASK)
    assert len(receipt_jobs) == 1
    assert receipt_jobs[0].run_at - clock.now() >= dt.timedelta(minutes=14)
    ticket = PushDelivery.objects.get().ticket_id
    expo.receipts[ticket] = {"status": "error", "details": {"error": "DeviceNotRegistered"}}
    assert push.check_receipts([str(PushDelivery.objects.get().pk)]) == 1
    assert PushDevice.objects.get().is_active is False
    assert PushDelivery.objects.get().receipt_checked_at is not None
    assert expo.calls[-1][0].endswith("/getReceipts")


def test_transient_errors_retry_and_permanent_errors_fail(
    lw: LeaveWorld, expo: FakeExpo, monkeypatch: pytest.MonkeyPatch
) -> None:
    register(lw)
    send(lw)
    expo.fail = TransientError("The Expo push service answered 503.")
    job_services.run_next(now=clock.now() + dt.timedelta(seconds=1))
    job = push_jobs()[0]
    assert job.status == "queued" and job.attempts == 1 and "503" in job.last_error
    assert PushDelivery.objects.count() == 0
    expo.fail = None
    job_services.run_next(now=job.run_at + dt.timedelta(seconds=1))
    job.refresh_from_db()
    assert job.status == "succeeded" and len(expo.messages) == 1


def test_a_refused_request_is_a_permanent_failure(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    send(lw)
    expo.fail = PermanentError("The Expo push service refused the request (401).")
    job_services.run_next()
    assert push_jobs()[0].status == "failed"


# --- sessions end push --------------------------------------------------------------------------


def test_signing_out_ends_push_for_that_device(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    sessions.revoke_all(lw.w.users["dina"], reason="logout")
    send(lw)
    run_jobs()
    assert expo.messages == [] and PushDevice.objects.get().is_active is False


def test_deactivating_the_account_ends_push(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    account_services.deactivate_user(lw.w.users["dina"].pk, actor=SYSTEM_ACTOR)
    send(lw)  # inactive users get no notification at all
    run_jobs()
    assert expo.messages == []
    assert Notification.objects.count() == 0
    # Nothing was sent to the device, so the daily cleanup switches it off.
    assert PushDevice.objects.filter(is_active=True).count() == 1
    push.prune()
    assert PushDevice.objects.filter(is_active=True).count() == 0


# --- secrets ------------------------------------------------------------------------------------


def test_the_token_never_reaches_the_audit_log_or_the_logs(
    lw: LeaveWorld, expo: FakeExpo, caplog: pytest.LogCaptureFixture, settings: Any
) -> None:
    settings.ORGFLOW_EXPO_ACCESS_TOKEN = "secret-access-token-value"  # secret-scan: allow (fake)
    caplog.set_level(logging.DEBUG)
    register(lw)
    expo.errors[TOKEN] = "DeviceNotRegistered"
    send(lw)
    run_jobs()
    blob = " ".join(str(e.__dict__) for e in AuditEntry.objects.all())
    blob += " ".join(str(j.args) + j.last_error for j in Job.objects.all())
    blob += caplog.text
    assert TOKEN not in blob and "secret-access-token-value" not in blob


def test_the_access_token_is_sent_as_a_bearer_header_and_not_in_errors(
    monkeypatch: pytest.MonkeyPatch, settings: Any
) -> None:
    import io
    import urllib.error
    import urllib.request

    settings.ORGFLOW_EXPO_ACCESS_TOKEN = "tok-123"
    seen: dict[str, Any] = {}

    class Reply:
        def __enter__(self) -> "Reply":
            return self

        def __exit__(self, *a: Any) -> None:
            return None

        def read(self, n: int = -1) -> bytes:
            return b'{"data": []}'

    def fake_open(request: Any, timeout: float) -> Reply:
        seen["auth"] = request.get_header("Authorization")
        seen["timeout"] = timeout
        return Reply()

    monkeypatch.setattr(fcm, "urlopen_no_redirect", fake_open)
    assert push.post_json("https://exp.host/--/api/v2/push/send", []) == {"data": []}
    assert seen == {"auth": "Bearer tok-123", "timeout": 10}

    def boom(request: Any, timeout: float) -> Reply:
        raise urllib.error.HTTPError(request.full_url, 503, "bad", {}, io.BytesIO(b"tok-123"))  # type: ignore[arg-type]

    monkeypatch.setattr(fcm, "urlopen_no_redirect", boom)
    with pytest.raises(TransientError) as caught:
        push.post_json("https://exp.host/--/api/v2/push/send", [])
    assert "tok-123" not in str(caught.value)

    def refused(request: Any, timeout: float) -> Reply:
        raise urllib.error.HTTPError(request.full_url, 401, "no", {}, io.BytesIO(b""))  # type: ignore[arg-type]

    monkeypatch.setattr(fcm, "urlopen_no_redirect", refused)
    with pytest.raises(PermanentError):
        push.post_json("https://exp.host/--/api/v2/push/send", [])

    def down(request: Any, timeout: float) -> Reply:
        raise urllib.error.URLError("no route")

    monkeypatch.setattr(fcm, "urlopen_no_redirect", down)
    with pytest.raises(TransientError):
        push.post_json("https://exp.host/--/api/v2/push/send", [])


def test_cleanup_forgets_old_rows(lw: LeaveWorld, expo: FakeExpo) -> None:
    register(lw)
    send(lw)
    run_jobs()
    PushDevice.objects.update(is_active=False)
    old = clock.now() - dt.timedelta(days=9)
    PushDelivery.objects.update(created_at=old)
    PushDevice.objects.update(updated_at=old)
    assert push.prune() == 2


# --- review fixes -------------------------------------------------------------------------------


def test_environment_off_refuses_registration_hides_the_feature_and_skips_queued_jobs(
    lw: LeaveWorld, expo: FakeExpo, settings: Any
) -> None:
    register(lw)
    send(lw)
    settings.ORGFLOW_PUSH_ENABLED = False
    run_jobs()
    assert expo.calls == []  # the job queued earlier sends nothing
    refused = register(lw, token=OTHER)
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "FEATURE_DISABLED"
    me = lw.client("dina").get(f"{V}me").json()
    notifications = next(m for m in me["modules"] if m["key"] == "notifications")
    assert "notifications.push" not in notifications["features"]
    assert push.check_receipts([]) == 0


def test_an_expired_mobile_session_ends_push_without_a_sign_out(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    from orgflow.modules.accounts.models import AuthSession

    register(lw)
    AuthSession.objects.filter(user=lw.w.users["dina"]).update(
        absolute_expires_at=clock.now() - dt.timedelta(minutes=1)
    )
    send(lw)
    run_jobs()
    assert expo.messages == [] and PushDevice.objects.get().is_active is False


def test_a_session_without_a_current_refresh_token_ends_push(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    from orgflow.modules.accounts.models import AuthToken

    register(lw)
    AuthToken.objects.filter(session__user=lw.w.users["dina"], kind="refresh").update(
        expires_at=clock.now() - dt.timedelta(minutes=1)
    )
    send(lw)
    run_jobs()
    assert expo.messages == [] and PushDevice.objects.get().is_active is False


def test_only_a_phone_session_can_register(lw: LeaveWorld) -> None:
    from rest_framework.test import APIClient

    login = sessions.start_web_session(lw.w.users["dina"])
    from django.conf import settings as dj

    web = APIClient(enforce_csrf_checks=True)
    web.cookies[dj.ORGFLOW_SESSION_COOKIE] = login.cookie_value
    token = web.get(f"{V}auth/csrf").json()["csrf_token"]
    response = web.post(
        f"{V}notifications/devices", {"token": TOKEN}, format="json", HTTP_X_CSRFTOKEN=token
    )
    assert response.status_code == 400
    assert response.json()["error"]["details"][0]["field"] == "session"
    assert not PushDevice.objects.exists()


def test_a_person_keeps_at_most_ten_active_devices(lw: LeaveWorld) -> None:
    for i in range(12):
        token = f"ExponentPushToken[device{i:02d}abcdefghijkl]"
        assert register(lw, token=token).status_code == 200
        PushDevice.objects.filter(token_hash=push.token_hash(token)).update(
            last_seen_at=clock.now() + dt.timedelta(seconds=i)
        )
    active = PushDevice.objects.filter(is_active=True)
    assert active.count() <= push.MAX_DEVICES_PER_USER
    # Rows beyond the cap are deleted, so repeated registrations cannot pile up tokens.
    assert PushDevice.objects.count() == push.MAX_DEVICES_PER_USER
    assert not PushDevice.objects.filter(
        **stored("ExponentPushToken[device00abcdefghijkl]")  # secret-scan: allow (fake)
    ).exists()


def test_receipt_jobs_are_queued_per_batch_so_a_retry_does_not_lose_them(
    lw: LeaveWorld, expo: FakeExpo, monkeypatch: pytest.MonkeyPatch
) -> None:
    register(lw)
    device = PushDevice.objects.get()
    for i in range(100):  # 101 devices: two Expo batches
        PushDevice.objects.create(
            user=device.user,
            session=device.session,
            **stored(f"ExponentPushToken[retry{i:04d}abcdefghij]"),
        )
    send(lw)
    Job.objects.all().delete()
    ids = [str(Notification.objects.get().pk)]
    calls = {"n": 0}
    real = expo.__call__

    def flaky(url: str, body: Any) -> Any:
        if url.endswith("/send"):
            calls["n"] += 1
            if calls["n"] == 2:
                raise TransientError("boom")
        return real(url, body)

    monkeypatch.setattr(push, "post_json", flaky)
    with pytest.raises(TransientError):
        push.send(ids)
    first_batch = PushDelivery.objects.count()
    assert first_batch == 100
    queued = list(Job.objects.filter(task=push.RECEIPT_TASK))
    assert sum(len(j.args["delivery_ids"]) for j in queued) == 100


def test_deactivating_the_account_switches_the_device_off_when_a_notification_is_pending(
    lw: LeaveWorld, expo: FakeExpo
) -> None:
    register(lw)
    send(lw)  # queued while the account is active
    account_services.deactivate_user(lw.w.users["dina"].pk, actor=SYSTEM_ACTOR)
    run_jobs()
    assert expo.messages == [] and PushDevice.objects.get().is_active is False


def test_push_text_for_messaging_source_is_content_free() -> None:
    note = Notification(
        source_module="messaging", kind="other", title="New message in Sales", body="secret"
    )
    assert push.push_text(note) == ("New message in Sales", push.MESSAGING_BODY)
