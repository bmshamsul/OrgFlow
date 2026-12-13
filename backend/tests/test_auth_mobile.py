"""Mobile tokens: rotation, reuse detection, family revocation, lifetimes (3a.2, 3a.9 "Mobile")."""

import datetime as dt
import threading
from typing import Any

import pytest
from django.conf import settings
from django.db import connections
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.common.errors import AuthenticationError
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import AuthSession, AuthToken
from orgflow.modules.audit.interface import security_entries
from tests.auth_helpers import bearer, code, make_user, mobile_login

pytestmark = pytest.mark.django_db


def refresh(token: str) -> Any:
    return APIClient().post("/api/v1/auth/token/refresh", {"refresh_token": token}, format="json")


def test_token_obtain_returns_a_pair() -> None:
    user = make_user()
    body = mobile_login()
    assert set(body) == {
        "access_token",
        "access_expires_at",
        "refresh_token",
        "refresh_expires_at",
        "user",
    }
    assert body["user"]["id"] == str(user.pk)
    assert len(body["access_token"]) >= 43 and body["access_token"] != body["refresh_token"]
    assert bearer(body["access_token"]).get("/api/v1/me").status_code == 200
    session = AuthSession.objects.get(user=user)
    assert session.kind == "mobile" and session.device_label == "Pixel"


def test_wrong_credentials() -> None:
    make_user()
    response = APIClient().post(
        "/api/v1/auth/token", {"email": "ana@example.invalid", "password": "nope"}, format="json"
    )
    assert response.status_code == 401 and code(response) == "INVALID_CREDENTIALS"


def test_access_expiry(monkeypatch: pytest.MonkeyPatch) -> None:
    make_user()
    body = mobile_login()
    moved = clock.now() + dt.timedelta(seconds=settings.ORGFLOW_ACCESS_TOKEN_SECONDS + 1)
    monkeypatch.setattr(clock, "now", lambda: moved)
    response = bearer(body["access_token"]).get("/api/v1/me")
    assert response.status_code == 401 and code(response) == "TOKEN_EXPIRED"
    assert refresh(body["refresh_token"]).status_code == 200


def test_refresh_rotation_old_tokens_stop_working() -> None:
    make_user()
    first = mobile_login()
    response = refresh(first["refresh_token"])
    assert response.status_code == 200
    second = response.json()
    assert second["refresh_token"] != first["refresh_token"]
    assert bearer(second["access_token"]).get("/api/v1/me").status_code == 200
    assert code(bearer(first["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"


def test_reuse_of_an_old_refresh_token_revokes_the_family() -> None:
    user = make_user()
    other_device = mobile_login()
    first = mobile_login()
    second = refresh(first["refresh_token"]).json()
    reuse = refresh(first["refresh_token"])
    assert reuse.status_code == 401 and code(reuse) == "SESSION_REVOKED"
    assert code(bearer(second["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"
    assert code(refresh(second["refresh_token"])) == "SESSION_REVOKED"
    entry = security_entries().get(action="token.reuse_detected")
    assert entry.actor_user_id == user.pk and entry.severity == "security"
    # Other devices of the same user are not affected.
    assert bearer(other_device["access_token"]).get("/api/v1/me").status_code == 200


@pytest.mark.django_db(transaction=True)
def test_concurrent_refresh_with_the_same_token_exactly_one_wins() -> None:
    make_user()
    body = mobile_login()
    barrier = threading.Barrier(2)
    results: list[Any] = []

    def attempt() -> None:
        try:
            barrier.wait()
            results.append(sessions.refresh(body["refresh_token"]))
        except AuthenticationError as exc:
            results.append(exc.orgflow_code)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=attempt) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    winners = [r for r in results if isinstance(r, sessions.TokenPair)]
    assert len(winners) == 1 and results.count("SESSION_REVOKED") == 1
    # Policy (no grace window): the loser is treated as reuse, so the family is revoked.
    assert code(bearer(winners[0].access_token).get("/api/v1/me")) == "SESSION_REVOKED"


def test_absolute_lifetime_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    make_user()
    body = mobile_login()
    start = clock.now()
    token = body["refresh_token"]
    step = dt.timedelta(days=20)
    elapsed = dt.timedelta()
    cap = dt.timedelta(seconds=settings.ORGFLOW_MOBILE_ABSOLUTE_SECONDS)
    while elapsed + step < cap:
        elapsed += step
        moment = start + elapsed
        monkeypatch.setattr(clock, "now", lambda moment=moment: moment)
        response = refresh(token)
        assert response.status_code == 200
        token = response.json()["refresh_token"]
        assert response.json()["refresh_expires_at"] <= (start + cap).isoformat().replace(
            "+00:00", "Z"
        )
    after_cap = start + cap + dt.timedelta(seconds=1)
    monkeypatch.setattr(clock, "now", lambda: after_cap)
    assert code(refresh(token)) == "NOT_AUTHENTICATED"


def test_refresh_token_expires_without_use(monkeypatch: pytest.MonkeyPatch) -> None:
    make_user()
    body = mobile_login()
    moved = clock.now() + dt.timedelta(seconds=settings.ORGFLOW_REFRESH_TOKEN_SECONDS + 1)
    monkeypatch.setattr(clock, "now", lambda: moved)
    assert code(refresh(body["refresh_token"])) == "NOT_AUTHENTICATED"


def test_logout_and_logout_all() -> None:
    make_user()
    a, b, c = mobile_login(), mobile_login(), mobile_login()
    assert bearer(a["access_token"]).post("/api/v1/auth/logout").status_code == 204
    assert code(bearer(a["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"
    assert code(refresh(a["refresh_token"])) == "SESSION_REVOKED"
    assert bearer(b["access_token"]).get("/api/v1/me").status_code == 200
    assert bearer(b["access_token"]).post("/api/v1/auth/logout-all").status_code == 204
    for pair in (b, c):
        assert code(bearer(pair["access_token"]).get("/api/v1/me")) == "SESSION_REVOKED"


def test_bearer_requests_never_need_csrf() -> None:
    make_user()
    body = mobile_login()
    client = bearer(body["access_token"])  # enforce_csrf_checks=True, no CSRF token sent
    assert client.post("/api/v1/auth/logout").status_code == 204


def test_malformed_authorization_header() -> None:
    for header in ("Bearer", "Token abc", "Bearer a b"):
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=header)
        assert code(client.get("/api/v1/me")) == "NOT_AUTHENTICATED", header


def test_tokens_are_stored_only_as_hashes() -> None:
    make_user()
    body = mobile_login()
    stored = list(AuthToken.objects.values_list("token_hash", flat=True))
    assert len(stored) == 2 and all(len(h) == 64 for h in stored)
    assert body["access_token"] not in stored and body["refresh_token"] not in stored
    from django.db import connection

    with connection.cursor() as cursor:
        for table in (
            "accounts_authtoken",
            "accounts_authsession",
            "accounts_loginevent",
            "audit_auditentry",
        ):
            cursor.execute(f"SELECT CAST(t.* AS text) FROM {table} t")  # noqa: S608 - fixed table names
            text = " ".join(row[0] for row in cursor.fetchall())
            assert body["access_token"] not in text and body["refresh_token"] not in text, table
