"""Deactivation, throttling, uniform responses, resets, forced password change, version check and
logging (security-architecture.md 3a.3 to 3a.5, 3a.7, 3a.9)."""

import logging
from typing import Any

import pytest
from django.conf import settings
from django.core import mail
from django.core.management import CommandError, call_command
from rest_framework.test import APIClient

from orgflow.modules.accounts import passwords
from orgflow.modules.accounts.interface import (
    admin_reset_password,
    create_user,
    deactivate_user,
    link_employee,
    reactivate_user,
)
from orgflow.modules.accounts.models import LoginEvent, PasswordResetToken, User
from orgflow.modules.accounts.passwords import OrgFlowArgon2Hasher
from orgflow.modules.audit.interface import entries_for
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from tests.auth_helpers import (
    PASSWORD,
    bearer,
    code,
    csrf_client,
    make_user,
    mobile_login,
    web_login,
)

pytestmark = pytest.mark.django_db
EMAIL = "ana@example.invalid"


def login(email: str = EMAIL, password: str = PASSWORD, **extra: Any) -> Any:
    return APIClient().post(
        "/api/v1/auth/token", {"email": email, "password": password}, format="json", **extra
    )


# --- deactivation (3a.3) ------------------------------------------------------------------------


def test_deactivation_revokes_live_session_and_token_family_immediately() -> None:
    user = make_user()
    web, _, _ = web_login()
    phone = mobile_login()
    assert web.get("/api/v1/me").status_code == 200
    deactivate_user(user.pk)
    assert code(web.get("/api/v1/me")) == "SESSION_REVOKED"
    assert code(bearer(phone["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"
    assert (
        code(
            APIClient().post(
                "/api/v1/auth/token/refresh",
                {"refresh_token": phone["refresh_token"]},
                format="json",
            )
        )
        == "SESSION_REVOKED"
    )
    assert code(login()) == "INVALID_CREDENTIALS"
    entry = entries_for("accounts.user", user.pk).filter(action="user.deactivate").get()
    assert entry.context["revoked_sessions"] == 2


def test_reactivation_does_not_resurrect_old_tokens() -> None:
    user = make_user()
    phone = mobile_login()
    deactivate_user(user.pk)
    reactivate_user(user.pk)
    assert code(bearer(phone["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"
    assert login().status_code == 200


# --- throttling (3a.4) --------------------------------------------------------------------------


def test_pair_counter_progressive_delay_and_reset_on_success(settings: Any) -> None:
    make_user()
    for _ in range(settings.ORGFLOW_LOGIN_PAIR_LIMIT):
        assert code(login(password="wrong")) == "INVALID_CREDENTIALS"
    blocked = login()
    assert blocked.status_code == 429 and code(blocked) == "RATE_LIMITED"
    assert 0 < int(blocked["Retry-After"]) <= settings.ORGFLOW_LOGIN_DELAYS[0]
    assert LoginEvent.objects.filter(outcome="throttled").count() == 1
    # Another identifier from the same IP is not blocked by this pair.
    make_user("bo@example.invalid")
    assert login("bo@example.invalid").status_code == 200


def test_success_resets_the_pair_counter(settings: Any) -> None:
    make_user()
    for _ in range(settings.ORGFLOW_LOGIN_PAIR_LIMIT - 1):
        login(password="wrong")
    assert login().status_code == 200
    for _ in range(settings.ORGFLOW_LOGIN_PAIR_LIMIT - 1):
        assert code(login(password="wrong")) == "INVALID_CREDENTIALS"
    assert login().status_code == 200


def test_delays_grow(settings: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    import datetime as dt

    from orgflow.common import clock

    make_user()
    for _ in range(settings.ORGFLOW_LOGIN_PAIR_LIMIT):
        login(password="wrong")
    moved = clock.now() + dt.timedelta(seconds=settings.ORGFLOW_LOGIN_DELAYS[0] + 1)
    monkeypatch.setattr(clock, "now", lambda: moved)
    assert code(login(password="wrong")) == "INVALID_CREDENTIALS"  # allowed again, still wrong
    blocked = login()
    assert blocked.status_code == 429
    assert (
        settings.ORGFLOW_LOGIN_DELAYS[0]
        < int(blocked["Retry-After"])
        <= settings.ORGFLOW_LOGIN_DELAYS[1]
    )


def test_per_ip_ceiling_across_identifiers(settings: Any) -> None:
    settings.ORGFLOW_LOGIN_IP_LIMIT = 6
    make_user()
    for n in range(6):
        login(f"nobody{n}@example.invalid", "wrong")
    blocked = login()
    assert blocked.status_code == 429


def _from_many_addresses(email: str, count: int, offset: int = 0) -> None:
    for n in range(offset, offset + count):
        login(email, "wrong", REMOTE_ADDR=f"198.51.100.{n + 1}")


def test_failures_from_many_addresses_slow_the_account(settings: Any) -> None:
    settings.ORGFLOW_LOGIN_ACCOUNT_LIMIT = 8
    make_user()
    make_user("bo@example.invalid")
    _from_many_addresses(EMAIL, 8)  # one failure per address: no pair or address limit is reached
    blocked = login(REMOTE_ADDR="203.0.113.50")  # a fresh address, even the right password
    assert blocked.status_code == 429 and code(blocked) == "RATE_LIMITED"
    assert 0 < int(blocked["Retry-After"]) <= settings.ORGFLOW_LOGIN_DELAYS[0]
    # Another account from the same addresses is untouched.
    assert login("bo@example.invalid", REMOTE_ADDR="198.51.100.1").status_code == 200


def test_account_delay_grows_and_is_never_a_lockout(
    settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    import datetime as dt

    from orgflow.common import clock

    settings.ORGFLOW_LOGIN_ACCOUNT_LIMIT = 4
    make_user()
    _from_many_addresses(EMAIL, 4)
    moved = clock.now() + dt.timedelta(seconds=settings.ORGFLOW_LOGIN_DELAYS[0] + 1)
    monkeypatch.setattr(clock, "now", lambda: moved)
    # The delay has passed: an attempt is allowed again (wrong password), then the wait is longer.
    assert code(login(password="wrong", REMOTE_ADDR="203.0.113.60")) == "INVALID_CREDENTIALS"
    blocked = login(REMOTE_ADDR="203.0.113.61")
    assert blocked.status_code == 429
    assert (
        settings.ORGFLOW_LOGIN_DELAYS[0]
        < int(blocked["Retry-After"])
        <= settings.ORGFLOW_LOGIN_DELAYS[1]
    )
    later = moved + dt.timedelta(seconds=settings.ORGFLOW_LOGIN_DELAYS[1] + 1)
    monkeypatch.setattr(clock, "now", lambda: later)
    assert login(REMOTE_ADDR="203.0.113.62").status_code == 200  # right password gets in


def test_success_clears_the_account_ceiling(settings: Any) -> None:
    settings.ORGFLOW_LOGIN_ACCOUNT_LIMIT = 4
    make_user()
    _from_many_addresses(EMAIL, 3)
    assert login(REMOTE_ADDR="203.0.113.70").status_code == 200  # success after 3 failures
    _from_many_addresses(EMAIL, 3, offset=10)  # 3 more: 6 in all, but only 3 since the success
    assert login(REMOTE_ADDR="203.0.113.71").status_code == 200


@pytest.mark.usefixtures("email_on")
def test_reset_requests_share_the_account_ceiling(settings: Any) -> None:
    settings.ORGFLOW_LOGIN_ACCOUNT_LIMIT = 4
    make_user()
    _from_many_addresses(EMAIL, 4)
    response = APIClient().post(
        "/api/v1/auth/password/reset-request",
        {"email": EMAIL},
        format="json",
        REMOTE_ADDR="203.0.113.80",
    )
    assert response.status_code == 429


def test_spoofed_forwarded_for_from_an_untrusted_source_is_ignored(settings: Any) -> None:
    make_user()
    for n in range(settings.ORGFLOW_LOGIN_PAIR_LIMIT):
        login(password="wrong", REMOTE_ADDR="198.51.100.7", HTTP_X_FORWARDED_FOR=f"10.0.0.{n}")
    assert login(REMOTE_ADDR="198.51.100.7", HTTP_X_FORWARDED_FOR="10.0.0.99").status_code == 429
    settings.ORGFLOW_BEHIND_PROXY = True  # still untrusted: the request does not come from loopback
    assert login(REMOTE_ADDR="198.51.100.7", HTTP_X_FORWARDED_FOR="10.0.0.100").status_code == 429
    # From the local proxy the forwarded address is the client: a different client is not blocked.
    assert login(REMOTE_ADDR="127.0.0.1", HTTP_X_FORWARDED_FOR="203.0.113.5").status_code == 200


def test_identical_responses_and_work_for_unknown_wrong_password_and_deactivated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user = make_user("off@example.invalid")
    deactivate_user(user.pk)
    make_user()
    calls: list[int] = []
    real = passwords.check_password  # type: ignore[attr-defined]

    def counting(*args: Any, **kwargs: Any) -> bool:
        calls.append(1)
        return bool(real(*args, **kwargs))

    monkeypatch.setattr(passwords, "check_password", counting)
    bodies = []
    for email, password in (
        (EMAIL, "wrong"),
        ("nobody@example.invalid", PASSWORD),
        ("off@example.invalid", PASSWORD),
    ):
        before = len(calls)
        response = login(email, password)
        assert response.status_code == 401
        assert len(calls) - before == 1  # one Argon2 verification in every case
        error = response.json()["error"]
        error.pop("request_id")
        bodies.append(error)
    assert bodies[0] == bodies[1] == bodies[2]
    reasons = set(LoginEvent.objects.filter(outcome="failure").values_list("reason", flat=True))
    assert reasons == {"wrong_password", "unknown_account", "inactive_account"}


# --- forced password change and admin reset (3a.5) ----------------------------------------------


def test_new_user_must_change_the_temporary_password(settings: Any) -> None:
    settings.ROOT_URLCONF = "tests.urls_with_gates"
    created = create_user({"email": "new@example.invalid", "display_name": "New"})
    body = mobile_login("new@example.invalid", created.temporary_password)
    client = bearer(body["access_token"])
    assert body["user"]["must_change_password"] is True
    assert client.get("/api/v1/me").status_code == 200  # allowed
    blocked = client.get("/t/system/authenticated")
    assert blocked.status_code == 403 and code(blocked) == "PASSWORD_CHANGE_REQUIRED"
    change = client.post(
        "/api/v1/auth/password/change",
        {"current_password": created.temporary_password, "new_password": "my own long passphrase"},
        format="json",
    )
    assert change.status_code == 200 and change.json()["must_change_password"] is False
    assert client.get("/t/system/authenticated").status_code == 200


def test_admin_reset_revokes_sessions_and_forces_a_change() -> None:
    user = make_user()
    phone = mobile_login()
    reset = admin_reset_password(user.pk)
    assert code(bearer(phone["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"
    assert code(login()) == "INVALID_CREDENTIALS"
    body = mobile_login(EMAIL, reset.temporary_password)
    assert body["user"]["must_change_password"] is True
    entry = entries_for("accounts.user", user.pk).filter(action="user.reset_password").get()
    assert entry.severity == "security" and reset.temporary_password not in str(entry.changes)
    assert entry.changes["must_change_password"] == {"old": False, "new": True}


# --- self-service reset (DR-18, only with SMTP) -------------------------------------------------


def test_self_service_reset_is_absent_without_email(settings: Any) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = False
    for path in ("/api/v1/auth/password/reset-request", "/api/v1/auth/password/reset-confirm"):
        response = APIClient().post(path, {"email": EMAIL}, format="json")
        assert response.status_code == 404 and code(response) == "NOT_FOUND"


@pytest.fixture
def email_on(settings: Any) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = True


def _request(email: str, capture: Any) -> Any:
    with capture(execute=True):
        return APIClient().post(
            "/api/v1/auth/password/reset-request", {"email": email}, format="json"
        )


def _token_from_mail(index: int = -1) -> str:
    return mail.outbox[index].body.split("#token=")[1].split()[0]


def test_reset_request_does_not_reveal_whether_the_account_exists(
    email_on: None, django_capture_on_commit_callbacks: Any
) -> None:
    make_user()
    known = _request(EMAIL, django_capture_on_commit_callbacks)
    unknown = _request("nobody@example.invalid", django_capture_on_commit_callbacks)
    assert known.status_code == unknown.status_code == 202
    assert known.content == unknown.content == b""
    assert len(mail.outbox) == 1 and mail.outbox[0].to == [EMAIL]
    assert settings.ORGFLOW_PUBLIC_URL + "/reset-password#token=" in mail.outbox[0].body


def test_reset_token_single_use_expiry_and_newest_only(
    email_on: None, django_capture_on_commit_callbacks: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    user = make_user()
    phone = mobile_login()
    _request(EMAIL, django_capture_on_commit_callbacks)
    first = _token_from_mail()
    _request(EMAIL, django_capture_on_commit_callbacks)
    second = _token_from_mail()

    def confirm(token: str, password: str = "a fresh long passphrase") -> Any:  # noqa: S107
        return APIClient().post(
            "/api/v1/auth/password/reset-confirm",
            {"token": token, "new_password": password},
            format="json",
        )

    assert confirm(first).status_code == 400  # invalidated by the newer request
    assert confirm(second).status_code == 204
    assert confirm(second, "another long passphrase").status_code == 400  # single use
    assert code(bearer(phone["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"
    assert mobile_login(EMAIL, "a fresh long passphrase")["user"]["must_change_password"] is False
    assert LoginEvent.objects.filter(user=user, outcome="password_reset").count() == 1
    assert not PasswordResetToken.objects.filter(user=user, used_at__isnull=True).exists()
    _request(EMAIL, django_capture_on_commit_callbacks)
    third = _token_from_mail()
    import datetime as dt

    from orgflow.common import clock

    moved = clock.now() + dt.timedelta(seconds=settings.ORGFLOW_RESET_TOKEN_SECONDS + 1)
    monkeypatch.setattr(clock, "now", lambda: moved)
    assert confirm(third).status_code == 400  # expired


# --- users and employees -----------------------------------------------------------------------


def test_create_user_rules_and_employee_link() -> None:
    created = create_user({"email": " Ana@Example.Invalid "})
    assert created.user.email == EMAIL and created.user.must_change_password
    assert created.temporary_password not in created.user.password
    for data, field in (
        ({"email": "ANA@example.invalid"}, "email"),
        ({"email": "not-an-email"}, "email"),
        ({"email": "x@example.invalid", "is_active": False}, "is_active"),
    ):
        from orgflow.common.errors import ValidationFailed

        with pytest.raises(ValidationFailed) as exc:
            create_user(data)
        assert field in {d["field"] for d in exc.value.details}
    department = org.create_department({"name": "D"})
    branch = org.create_branch({"name": "B"})
    employee = people.create_employee(
        {
            "employee_code": "E1",
            "first_name": "Ana",
            "department_id": department.pk,
            "branch_id": branch.pk,
        }
    )
    link_employee(created.user.pk, employee.pk)
    other = create_user({"email": "bo@example.invalid"})
    with pytest.raises(ValidationFailed):
        link_employee(other.user.pk, employee.pk)  # one user per employee
    User.objects.filter(pk=created.user.pk).update(must_change_password=False)
    body = mobile_login(EMAIL, created.temporary_password)
    me = bearer(body["access_token"]).get("/api/v1/me").json()
    assert me["employee"] == {
        "id": str(employee.pk),
        "employee_code": "E1",
        "full_name": "Ana",
        "job_title": "",
    }


def test_create_dev_user_command(settings: Any, capsys: pytest.CaptureFixture[str]) -> None:
    call_command("create_dev_user", "--email", "dev@example.invalid")
    assert "temporary password" in capsys.readouterr().out
    settings.ORGFLOW_ENV = "production"
    with pytest.raises(CommandError, match="development or test"):
        call_command("create_dev_user", "--email", "x@example.invalid")


# --- hashing ------------------------------------------------------------------------------------


def test_production_hasher_parameters_are_above_library_defaults() -> None:
    from django.contrib.auth.hashers import Argon2PasswordHasher

    assert OrgFlowArgon2Hasher.time_cost > Argon2PasswordHasher.time_cost
    assert OrgFlowArgon2Hasher.memory_cost >= Argon2PasswordHasher.memory_cost
    assert (
        "orgflow.modules.accounts.passwords.OrgFlowArgon2Hasher"
        in __import__("orgflow.settings", fromlist=["PASSWORD_HASHERS"]).PASSWORD_HASHERS
    )


def test_password_is_rehashed_when_parameters_change(settings: Any) -> None:
    user = make_user()
    old = user.password
    settings.PASSWORD_HASHERS = ["tests.hashers.FastArgon2HasherV2"]
    assert login().status_code == 200
    user.refresh_from_db()
    assert user.password != old and "t=2" in user.password


# --- version compatibility and logging ----------------------------------------------------------


def test_old_app_versions_get_426(settings: Any) -> None:
    settings.ORGFLOW_MIN_APP_VERSION = "1.2.0"
    old = APIClient().get("/api/v1/me", HTTP_X_APP_VERSION="1.1.9", HTTP_X_APP_PLATFORM="android")
    assert old.status_code == 426 and code(old) == "APP_UPDATE_REQUIRED"
    assert APIClient().get("/api/v1/me", HTTP_X_APP_VERSION="garbage").status_code == 426
    assert (
        APIClient().get("/api/v1/me", HTTP_X_APP_VERSION="1.2.0").status_code == 401
    )  # passes the check
    assert APIClient().get("/api/v1/system/info", HTTP_X_APP_VERSION="0.0.1").status_code == 200


def test_no_secrets_in_logs(caplog: pytest.LogCaptureFixture) -> None:
    make_user()
    with caplog.at_level(logging.DEBUG):
        client, token, _ = web_login()
        body = mobile_login()
        login(password="a wrong secret value")
        client.post(
            "/api/v1/auth/password/change",
            {"current_password": PASSWORD, "new_password": "secret new passphrase value"},
            format="json",
            HTTP_X_CSRFTOKEN=token,
        )
    text = "\n".join(f"{r.getMessage()} {vars(r)}" for r in caplog.records)
    for secret in (
        PASSWORD,
        "a wrong secret value",
        "secret new passphrase value",
        body["access_token"],
        body["refresh_token"],
    ):
        assert secret not in text


def test_web_login_after_csrf_still_works_for_must_change_user() -> None:
    created = create_user({"email": "new@example.invalid"})
    client, token = csrf_client()
    response = client.post(
        "/api/v1/auth/login",
        {"email": "new@example.invalid", "password": created.temporary_password},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 200 and response.json()["must_change_password"] is True
