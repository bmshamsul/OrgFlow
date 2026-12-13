"""Web session authentication and CSRF (security-architecture.md 3a.1, 3a.9 "Web")."""

import datetime as dt
from typing import Any

import pytest
from django.conf import settings
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.modules.accounts.models import AuthSession, LoginEvent
from tests.auth_helpers import (
    PASSWORD,
    bearer,
    code,
    csrf_client,
    make_user,
    mobile_login,
    session_cookie,
    web_login,
)

pytestmark = pytest.mark.django_db


def later(monkeypatch: pytest.MonkeyPatch, **delta: float) -> None:
    moved = clock.now() + dt.timedelta(**delta)
    monkeypatch.setattr(clock, "now", lambda: moved)


def test_login_success_sets_a_session_cookie_with_the_right_flags() -> None:
    user = make_user()
    client, _, response = web_login()
    assert response.status_code == 200
    assert response.json() == {
        "id": str(user.pk),
        "email": user.email,
        "display_name": "",
        "must_change_password": False,
    }
    assert response["Cache-Control"] == "no-store"
    cookie = response.cookies[settings.ORGFLOW_SESSION_COOKIE]
    assert cookie["httponly"] and cookie["samesite"] == "Lax" and cookie["path"] == "/"
    assert not cookie["domain"]
    assert client.get("/api/v1/me").json()["user"]["email"] == user.email
    assert LoginEvent.objects.filter(user=user, outcome="success", channel="web").count() == 1


def test_production_cookie_uses_host_prefix_and_secure(settings: Any) -> None:
    settings.ORGFLOW_SESSION_COOKIE = "__Host-orgflow_session"
    settings.ORGFLOW_SESSION_COOKIE_SECURE = True
    make_user()
    _, _, response = web_login()
    cookie = response.cookies["__Host-orgflow_session"]
    assert (
        cookie["secure"] and cookie["httponly"] and cookie["path"] == "/" and not cookie["domain"]
    )


def test_login_failure() -> None:
    make_user()
    _, _, response = web_login(password="wrong password here")
    assert response.status_code == 401 and code(response) == "INVALID_CREDENTIALS"
    assert settings.ORGFLOW_SESSION_COOKIE not in response.cookies


def test_session_key_changes_at_login_and_the_old_session_is_revoked() -> None:
    make_user()
    client, token, _ = web_login()
    first = session_cookie(client)
    response = client.post(
        "/api/v1/auth/login",
        {"email": "ana@example.invalid", "password": PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    second = session_cookie(client)
    assert response.status_code == 200 and first != second
    stale = APIClient()
    stale.cookies[settings.ORGFLOW_SESSION_COOKIE] = first
    assert code(stale.get("/api/v1/me")) == "SESSION_REVOKED"


@pytest.mark.parametrize("token", [None, "wrong-token-value-1234567890123456"])
def test_login_requires_csrf(token: str | None) -> None:
    make_user()
    client, _ = csrf_client()
    headers: dict[str, Any] = {"HTTP_X_CSRFTOKEN": token} if token else {}
    response = client.post(
        "/api/v1/auth/login",
        {"email": "ana@example.invalid", "password": PASSWORD},
        format="json",
        **headers,
    )
    assert response.status_code == 403 and code(response) == "CSRF_FAILED"


def test_every_unsafe_route_requires_csrf_with_a_session() -> None:
    make_user()
    client, token, _ = web_login()
    for path in ("/api/v1/auth/logout", "/api/v1/auth/logout-all", "/api/v1/auth/password/change"):
        response = client.post(path, {}, format="json")
        assert response.status_code == 403 and code(response) == "CSRF_FAILED", path
    assert client.post("/api/v1/auth/logout", HTTP_X_CSRFTOKEN=token).status_code == 204


def test_origin_mismatch_is_rejected() -> None:
    make_user()
    client, token = csrf_client()
    response = client.post(
        "/api/v1/auth/login",
        {"email": "ana@example.invalid", "password": PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=token,
        HTTP_ORIGIN="https://evil.example",
    )
    assert response.status_code == 403 and code(response) == "CSRF_FAILED"
    ok = client.post(
        "/api/v1/auth/login",
        {"email": "ana@example.invalid", "password": PASSWORD},
        format="json",
        HTTP_X_CSRFTOKEN=token,
        HTTP_ORIGIN=settings.ORGFLOW_PUBLIC_URL,
    )
    assert ok.status_code == 200


def test_idle_expiry(monkeypatch: pytest.MonkeyPatch) -> None:
    make_user()
    client, _, _ = web_login()
    later(monkeypatch, seconds=settings.ORGFLOW_WEB_IDLE_SECONDS + 1)
    response = client.get("/api/v1/me")
    assert response.status_code == 401 and code(response) == "NOT_AUTHENTICATED"


def test_activity_extends_idle_but_not_the_absolute_lifetime(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    make_user()
    client, _, _ = web_login()
    start = clock.now()
    step = dt.timedelta(seconds=settings.ORGFLOW_WEB_IDLE_SECONDS - 60)
    elapsed = dt.timedelta()
    while elapsed + step < dt.timedelta(seconds=settings.ORGFLOW_WEB_ABSOLUTE_SECONDS):
        elapsed += step
        moment = start + elapsed
        monkeypatch.setattr(clock, "now", lambda moment=moment: moment)
        assert client.get("/api/v1/me").status_code == 200
    final = start + dt.timedelta(seconds=settings.ORGFLOW_WEB_ABSOLUTE_SECONDS + 1)
    monkeypatch.setattr(clock, "now", lambda: final)
    assert code(client.get("/api/v1/me")) == "NOT_AUTHENTICATED"


def test_logout_invalidates_the_server_session() -> None:
    make_user()
    client, token, _ = web_login()
    old = session_cookie(client)
    response = client.post("/api/v1/auth/logout", HTTP_X_CSRFTOKEN=token)
    assert response.status_code == 204
    replay = APIClient()
    replay.cookies[settings.ORGFLOW_SESSION_COOKIE] = old
    assert code(replay.get("/api/v1/me")) == "SESSION_REVOKED"
    assert LoginEvent.objects.filter(outcome="logout").count() == 1


def test_password_change_revokes_other_sessions_and_rotates_this_one() -> None:
    user = make_user()
    client, token, _ = web_login()
    other, _, _ = web_login()
    phone = mobile_login()
    before = session_cookie(client)
    response = client.post(
        "/api/v1/auth/password/change",
        {"current_password": PASSWORD, "new_password": "a brand new long passphrase"},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 200, response.content
    assert session_cookie(client) != before
    assert client.get("/api/v1/me").status_code == 200
    assert code(other.get("/api/v1/me")) == "SESSION_REVOKED"
    assert code(bearer(phone["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"
    assert AuthSession.objects.filter(user=user, revoked_at__isnull=True).count() == 1


@pytest.mark.parametrize(
    ("current", "new", "field", "error"),
    [
        ("wrong", "a brand new long passphrase", "current_password", "INVALID"),
        (PASSWORD, "short", "new_password", "PASSWORD_TOO_SHORT"),
        (PASSWORD, "password1234", "new_password", "PASSWORD_TOO_COMMON"),
        (PASSWORD, PASSWORD, "new_password", "SAME_AS_CURRENT"),
    ],
)
def test_password_change_validation(current: str, new: str, field: str, error: str) -> None:
    make_user()
    client, token, _ = web_login()
    response = client.post(
        "/api/v1/auth/password/change",
        {"current_password": current, "new_password": new},
        format="json",
        HTTP_X_CSRFTOKEN=token,
    )
    assert response.status_code == 400
    assert (field, error) in {(d["field"], d["code"]) for d in response.json()["error"]["details"]}


def test_cookie_plus_bearer_is_treated_as_session_so_csrf_applies() -> None:
    make_user()
    client, _, _ = web_login()
    phone = mobile_login()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {phone['access_token']}")
    response = client.post("/api/v1/auth/logout")
    assert response.status_code == 403 and code(response) == "CSRF_FAILED"


def test_unauthenticated_requests_get_401() -> None:
    response = APIClient().get("/api/v1/me")
    assert response.status_code == 401 and code(response) == "NOT_AUTHENTICATED"
    garbage = APIClient()
    garbage.cookies[settings.ORGFLOW_SESSION_COOKIE] = "not-a-session"
    assert code(garbage.get("/api/v1/me")) == "NOT_AUTHENTICATED"
