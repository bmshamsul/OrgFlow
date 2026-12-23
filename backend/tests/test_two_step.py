"""Optional two-step sign-in (TOTP, RFC 6238): the algorithm, setup, the sign-in step for web and
mobile, recovery codes, throttling, the Owner reset and the organization policy."""

import base64
import datetime as dt
from collections.abc import Iterator
from typing import Any

import pytest
from django.conf import settings
from rest_framework.test import APIClient

from orgflow.common import clock
from orgflow.modules.accounts import twostep
from orgflow.modules.accounts.authorization import owner_role, sync_permissions
from orgflow.modules.accounts.models import (
    AuthSession,
    LoginEvent,
    Permission,
    TwoStepChallenge,
    TwoStepRecoveryCode,
    TwoStepSecret,
    User,
    UserRole,
)
from orgflow.modules.audit.interface import security_entries
from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleRegistry,
    current,
    override,
)
from orgflow.modules.organization import interface as org
from tests.auth_helpers import PASSWORD, bearer, code, csrf_client, make_user, web_login
from tests.authz_world import give, make_role
from tests.dummy_modules.manifests import AUTHZ_MANIFESTS

pytestmark = pytest.mark.django_db
V = "/api/v1/"
NOW = dt.datetime(2026, 6, 1, 12, 0, 5, tzinfo=dt.UTC)


@pytest.fixture(autouse=True)
def frozen(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    state = {"now": NOW}
    monkeypatch.setattr(clock, "now", lambda: state["now"])
    monkeypatch.setattr("tests.test_two_step.STATE", state, raising=False)
    yield


STATE: dict[str, dt.datetime] = {}


def advance(seconds: int) -> None:
    STATE["now"] = STATE["now"] + dt.timedelta(seconds=seconds)


@pytest.fixture
def runtime() -> Iterator[None]:
    registry = ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])
    enabled = ("dummy_pay", "payroll", "hr", "leave")
    with override(
        registry=registry, state=InMemoryModuleStateProvider(registry, enabled_modules=enabled)
    ):
        sync_permissions(registry)
        yield


def now_code(secret: str, offset: int = 0) -> str:
    return twostep.code_for(secret, twostep.step_of(clock.now()) + offset)


# --- the algorithm ------------------------------------------------------------------------------

RFC_KEY = b"12345678901234567890"


@pytest.mark.parametrize(
    ("moment", "expected"),
    [
        (59, "94287082"),
        (1111111109, "07081804"),
        (1111111111, "14050471"),
        (1234567890, "89005924"),
        (2000000000, "69279037"),
        (20000000000, "65353130"),
    ],
)
def test_totp_matches_the_rfc_6238_vectors(moment: int, expected: str) -> None:
    step = moment // 30
    assert twostep.hotp(RFC_KEY, step) == expected[-6:]
    secret = base64.b32encode(RFC_KEY).decode().rstrip("=")
    assert twostep.code_for(secret, step) == expected[-6:]


def test_hotp_matches_the_rfc_4226_vectors() -> None:
    assert [twostep.hotp(RFC_KEY, n) for n in range(4)] == ["755224", "287082", "359152", "969429"]


def test_a_code_is_accepted_for_the_previous_current_and_next_step_only() -> None:
    secret = twostep.generate_secret()
    assert len(secret) == 32 and set(secret) <= set("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
    now = clock.now()
    for offset in (-1, 0, 1):
        found = twostep.match_step(secret, now_code(secret, offset), last_step=0, now=now)
        assert found == twostep.step_of(now) + offset
    for offset in (-2, 2):
        assert twostep.match_step(secret, now_code(secret, offset), last_step=0, now=now) is None


def test_a_step_is_accepted_once() -> None:
    secret = twostep.generate_secret()
    now = clock.now()
    step = twostep.step_of(now)
    assert twostep.match_step(secret, now_code(secret), last_step=step, now=now) is None
    assert twostep.match_step(secret, now_code(secret, -1), last_step=step, now=now) is None
    assert twostep.match_step(secret, now_code(secret, 1), last_step=step, now=now) == step + 1


@pytest.mark.parametrize("bad", ["", "12345", "1234567", "abcdef", "12 34 5", None, 123456])
def test_malformed_codes_never_match(bad: Any) -> None:
    secret = twostep.generate_secret()
    assert twostep.match_step(secret, bad, last_step=0, now=clock.now()) is None


def test_the_otpauth_uri_names_the_issuer_and_the_account() -> None:
    uri = twostep.provisioning_uri("ana@example.invalid", "ABCDEFGH")
    assert uri.startswith("otpauth://totp/OrgFlow%3Aana%40example.invalid?secret=ABCDEFGH")
    assert "issuer=OrgFlow" in uri and "digits=6" in uri and "period=30" in uri


def test_start_also_returns_the_qr_of_the_address() -> None:
    from orgflow.common import qr

    make_user("ana@example.invalid")
    client, csrf = web_session()
    body = post(client, csrf, "auth/two-step/start").json()
    rows = body["qr"]["rows"]
    assert body["qr"]["size"] == len(rows) == len(rows[0])
    assert rows == qr.to_rows(qr.encode(body["uri"]))


# --- helpers for the flows ----------------------------------------------------------------------


def web_session(email: str = "ana@example.invalid") -> tuple[APIClient, str]:
    client, csrf, response = web_login(email)
    assert response.status_code == 200, response.content
    return client, csrf


def post(client: APIClient, csrf: str, path: str, body: dict[str, Any] | None = None) -> Any:
    return client.post(V + path, body or {}, format="json", HTTP_X_CSRFTOKEN=csrf)


def enable(client: APIClient, csrf: str) -> tuple[str, list[str]]:
    started = post(client, csrf, "auth/two-step/start")
    assert started.status_code == 200, started.content
    secret = started.json()["secret"]
    confirmed = post(client, csrf, "auth/two-step/confirm", {"code": now_code(secret)})
    assert confirmed.status_code == 200, confirmed.content
    return secret, confirmed.json()["recovery_codes"]


def enabled_user(email: str = "ana@example.invalid") -> tuple[User, str, list[str]]:
    user = make_user(email)
    client, csrf = web_session(email)
    secret, codes = enable(client, csrf)
    advance(60)  # the codes of the setup step are in the past now
    return user, secret, codes


def password_step(email: str = "ana@example.invalid") -> tuple[APIClient, str, Any]:
    client, csrf = csrf_client()
    response = post(client, csrf, "auth/login", {"email": email, "password": PASSWORD})
    return client, csrf, response


# --- setup --------------------------------------------------------------------------------------


def test_setup_needs_a_correct_first_code_and_returns_ten_recovery_codes_once() -> None:
    user = make_user()
    client, csrf = web_session()
    started = post(client, csrf, "auth/two-step/start")
    secret = started.json()["secret"]
    assert started.json()["uri"].startswith("otpauth://totp/OrgFlow")
    assert client.get(V + "auth/two-step").json()["enabled"] is False

    wrong = post(client, csrf, "auth/two-step/confirm", {"code": "000000"})
    assert wrong.status_code == 400
    assert wrong.json()["error"]["details"][0]["code"] == "INVALID_TWO_STEP_CODE"
    assert client.get(V + "auth/two-step").json()["enabled"] is False

    done = post(client, csrf, "auth/two-step/confirm", {"code": now_code(secret)})
    codes = done.json()["recovery_codes"]
    assert len(codes) == 10 and len(set(codes)) == 10
    status = client.get(V + "auth/two-step").json()
    assert status["enabled"] is True and status["recovery_codes_left"] == 10
    assert "recovery_codes" not in status and "secret" not in status
    row = TwoStepSecret.objects.get(user=user)
    assert row.confirmed_at is not None
    assert not any(c in str(TwoStepRecoveryCode.objects.values_list("code_hash")) for c in codes)
    entry = security_entries().get(action="two_step.enable")
    assert secret not in str(entry.context) and secret not in str(entry.changes)
    assert all(c not in str(entry.context) for c in codes)


def test_a_new_start_replaces_an_unfinished_key_and_is_refused_once_on() -> None:
    make_user()
    client, csrf = web_session()
    first = post(client, csrf, "auth/two-step/start").json()["secret"]
    second = post(client, csrf, "auth/two-step/start").json()["secret"]
    assert first != second
    assert post(client, csrf, "auth/two-step/confirm", {"code": now_code(first)}).status_code == 400
    assert (
        post(client, csrf, "auth/two-step/confirm", {"code": now_code(second)}).status_code == 200
    )
    assert post(client, csrf, "auth/two-step/start").status_code == 409


def test_setup_routes_need_a_signed_in_person() -> None:
    client, csrf = csrf_client()
    for path in ("start", "confirm", "disable", "recovery-codes"):
        assert post(client, csrf, f"auth/two-step/{path}").status_code == 401
    assert client.get(V + "auth/two-step").status_code == 401


# --- sign-in ------------------------------------------------------------------------------------


def test_a_password_alone_no_longer_signs_in_when_two_step_is_on_web() -> None:
    _, secret, _ = enabled_user()
    client, csrf, response = password_step()
    assert response.status_code == 202
    body = response.json()
    assert body["two_step_required"] is True and body["challenge"]
    assert settings.ORGFLOW_SESSION_COOKIE not in client.cookies
    assert client.get(V + "me").status_code == 401

    done = post(
        client,
        csrf,
        "auth/two-step/verify",
        {"challenge": body["challenge"], "code": now_code(secret)},
    )
    assert done.status_code == 200, done.content
    assert done.json()["email"] == "ana@example.invalid"
    assert settings.ORGFLOW_SESSION_COOKIE in client.cookies
    assert client.get(V + "me").status_code == 200


def test_a_password_alone_gives_no_tokens_on_mobile_and_the_code_completes_it() -> None:
    _, secret, _ = enabled_user()
    first = APIClient().post(
        V + "auth/token",
        {"email": "ana@example.invalid", "password": PASSWORD, "device_label": "Pixel"},
        format="json",
    )
    assert first.status_code == 202 and "access_token" not in first.json()
    done = APIClient().post(
        V + "auth/two-step/verify",
        {"challenge": first.json()["challenge"], "code": now_code(secret)},
        format="json",
    )
    assert done.status_code == 200, done.content
    assert done.json()["access_token"] and done.json()["refresh_token"]
    assert bearer(done.json()["access_token"]).get(V + "me").status_code == 200
    session = AuthSession.objects.get(kind="mobile")
    assert session.device_label == "Pixel"


def test_a_challenge_is_single_use() -> None:
    _, secret, _ = enabled_user()
    client, csrf, response = password_step()
    challenge = response.json()["challenge"]
    body = {"challenge": challenge, "code": now_code(secret)}
    assert post(client, csrf, "auth/two-step/verify", body).status_code == 200
    again, again_csrf = csrf_client()
    reuse = post(
        again,
        again_csrf,
        "auth/two-step/verify",
        {"challenge": challenge, "code": now_code(secret, 1)},
    )
    assert reuse.status_code == 401 and code(reuse) == "TWO_STEP_CHALLENGE_INVALID"


def test_a_challenge_expires_after_five_minutes() -> None:
    _, secret, _ = enabled_user()
    client, csrf, response = password_step()
    advance(5 * 60 + 1)
    late = post(
        client,
        csrf,
        "auth/two-step/verify",
        {"challenge": response.json()["challenge"], "code": now_code(secret)},
    )
    assert late.status_code == 401 and code(late) == "TWO_STEP_CHALLENGE_INVALID"


def test_a_challenge_is_bound_to_its_client_type() -> None:
    _, secret, _ = enabled_user()
    web, web_csrf, response = password_step()
    phone = APIClient(enforce_csrf_checks=True)  # no CSRF token: a web challenge must fail
    stolen = phone.post(
        V + "auth/two-step/verify",
        {"challenge": response.json()["challenge"], "code": now_code(secret)},
        format="json",
    )
    assert stolen.status_code in (401, 403)
    assert settings.ORGFLOW_SESSION_COOKIE not in phone.cookies
    # the genuine client still can
    ok = post(
        web,
        web_csrf,
        "auth/two-step/verify",
        {"challenge": response.json()["challenge"], "code": now_code(secret)},
    )
    assert ok.status_code == 200
    # a mobile challenge never starts a web session
    mobile = APIClient().post(
        V + "auth/token", {"email": "ana@example.invalid", "password": PASSWORD}, format="json"
    )
    advance(30)
    done = post(
        web,
        web_csrf,
        "auth/two-step/verify",
        {"challenge": mobile.json()["challenge"], "code": now_code(secret)},
    )
    assert done.status_code == 200 and "access_token" in done.json()


def test_a_wrong_code_is_refused_and_five_wrong_codes_burn_the_challenge() -> None:
    _, secret, _ = enabled_user()
    client, csrf, response = password_step()
    challenge = response.json()["challenge"]
    for _ in range(4):
        wrong = post(
            client, csrf, "auth/two-step/verify", {"challenge": challenge, "code": "000000"}
        )
        assert wrong.status_code == 401 and code(wrong) == "INVALID_TWO_STEP_CODE"
    last = post(client, csrf, "auth/two-step/verify", {"challenge": challenge, "code": "000000"})
    assert code(last) == "TWO_STEP_CHALLENGE_INVALID"
    right = post(
        client, csrf, "auth/two-step/verify", {"challenge": challenge, "code": now_code(secret)}
    )
    assert code(right) == "TWO_STEP_CHALLENGE_INVALID"


def test_a_code_cannot_be_used_twice() -> None:
    _, secret, _ = enabled_user()
    used = now_code(secret)
    client, csrf, response = password_step()
    assert (
        post(
            client,
            csrf,
            "auth/two-step/verify",
            {"challenge": response.json()["challenge"], "code": used},
        ).status_code
        == 200
    )
    other, other_csrf, again = password_step()
    replay = post(
        other,
        other_csrf,
        "auth/two-step/verify",
        {"challenge": again.json()["challenge"], "code": used},
    )
    assert replay.status_code == 401 and code(replay) == "INVALID_TWO_STEP_CODE"
    nxt = post(
        other,
        other_csrf,
        "auth/two-step/verify",
        {"challenge": again.json()["challenge"], "code": now_code(secret, 1)},
    )
    assert nxt.status_code == 200


def test_a_recovery_code_works_once_and_is_audited() -> None:
    user, _, codes = enabled_user()
    client, csrf, response = password_step()
    done = post(
        client,
        csrf,
        "auth/two-step/verify",
        {"challenge": response.json()["challenge"], "recovery_code": codes[0].upper()},
    )
    assert done.status_code == 200
    assert TwoStepRecoveryCode.objects.filter(user=user, used_at__isnull=True).count() == 9
    entry = security_entries().get(action="two_step.recovery_used")
    assert entry.context["recovery_codes_left"] == 9
    assert all(c not in str(entry.context) for c in codes)
    other, other_csrf, again = password_step()
    reuse = post(
        other,
        other_csrf,
        "auth/two-step/verify",
        {"challenge": again.json()["challenge"], "recovery_code": codes[0]},
    )
    assert reuse.status_code == 401 and code(reuse) == "INVALID_TWO_STEP_CODE"
    second = post(
        other,
        other_csrf,
        "auth/two-step/verify",
        {"challenge": again.json()["challenge"], "recovery_code": codes[1].replace("-", " ")},
    )
    assert second.status_code == 200


def test_wrong_codes_slow_the_account_and_a_new_password_check_does_not_reset_it() -> None:
    _, secret, _ = enabled_user()
    for _ in range(2):
        client, csrf, response = password_step()
        for _ in range(3):
            post(
                client,
                csrf,
                "auth/two-step/verify",
                {"challenge": response.json()["challenge"], "code": "000000"},
            )
    client, csrf, response = password_step()
    blocked = post(
        client,
        csrf,
        "auth/two-step/verify",
        {"challenge": response.json()["challenge"], "code": now_code(secret)},
    )
    assert blocked.status_code == 429 and int(blocked["Retry-After"]) >= 1
    assert LoginEvent.objects.filter(reason="wrong_second_step").count() == 5
    advance(int(blocked["Retry-After"]) + 1)
    again, again_csrf, fresh = password_step()
    ok = post(
        again,
        again_csrf,
        "auth/two-step/verify",
        {"challenge": fresh.json()["challenge"], "code": now_code(secret)},
    )
    assert ok.status_code == 200


def test_two_step_is_not_asked_for_an_account_that_has_not_confirmed_the_setup() -> None:
    make_user()
    client, csrf = web_session()
    post(client, csrf, "auth/two-step/start")
    _, _, response = password_step()
    assert response.status_code == 200


def test_a_password_reset_by_an_administrator_keeps_two_step() -> None:
    from orgflow.modules.accounts.interface import admin_reset_password

    user, _, _ = enabled_user()
    admin_reset_password(user.pk)
    assert TwoStepSecret.objects.filter(user=user, confirmed_at__isnull=False).exists()
    assert TwoStepRecoveryCode.objects.filter(user=user).count() == 10


# --- switching off and renewing -----------------------------------------------------------------


def signed_in(secret: str) -> tuple[APIClient, str]:
    client, csrf, response = password_step()
    done = post(
        client,
        csrf,
        "auth/two-step/verify",
        {"challenge": response.json()["challenge"], "code": now_code(secret)},
    )
    assert done.status_code == 200
    csrf = client.cookies["csrftoken"].value
    return client, csrf


def test_switching_off_needs_the_password_and_a_code() -> None:
    user, secret, _ = enabled_user()
    client, csrf = signed_in(secret)
    advance(30)
    no_password = post(
        client, csrf, "auth/two-step/disable", {"password": "nope", "code": now_code(secret)}
    )
    assert no_password.status_code == 400
    assert no_password.json()["error"]["details"][0]["field"] == "password"
    no_code = post(client, csrf, "auth/two-step/disable", {"password": PASSWORD, "code": "000000"})
    assert no_code.status_code == 400
    assert no_code.json()["error"]["details"][0]["field"] == "code"
    assert TwoStepSecret.objects.filter(user=user).exists()
    off = post(
        client, csrf, "auth/two-step/disable", {"password": PASSWORD, "code": now_code(secret)}
    )
    assert off.status_code == 204
    assert not TwoStepSecret.objects.filter(user=user).exists()
    assert not TwoStepRecoveryCode.objects.filter(user=user).exists()
    assert security_entries().filter(action="two_step.disable").count() == 1
    _, _, plain = password_step()
    assert plain.status_code == 200


def test_new_recovery_codes_replace_the_old_ones() -> None:
    user, secret, old = enabled_user()
    client, csrf = signed_in(secret)
    advance(30)
    fresh = post(
        client,
        csrf,
        "auth/two-step/recovery-codes",
        {"password": PASSWORD, "code": now_code(secret)},
    )
    assert fresh.status_code == 200
    new = fresh.json()["recovery_codes"]
    assert len(new) == 10 and not set(new) & set(old)
    other, other_csrf, response = password_step()
    stale = post(
        other,
        other_csrf,
        "auth/two-step/verify",
        {"challenge": response.json()["challenge"], "recovery_code": old[0]},
    )
    assert stale.status_code == 401
    assert security_entries().filter(action="two_step.recovery_codes_renewed").exists()
    no_pw = post(
        client, csrf, "auth/two-step/recovery-codes", {"password": "x", "code": now_code(secret, 1)}
    )
    assert no_pw.status_code == 400


# --- the Owner reset ----------------------------------------------------------------------------


def test_only_an_owner_resets_someone_elses_two_step(runtime: None) -> None:
    org.create_organization({"name": "Example"})
    target, secret, _ = enabled_user("ana@example.invalid")
    peer = make_user("bea@example.invalid")
    owner = make_user("owen@example.invalid")
    UserRole.objects.create(user=owner, role=owner_role())

    other, other_csrf = web_session("bea@example.invalid")
    denied = post(other, other_csrf, f"users/{target.pk}/two-step/reset")
    assert denied.status_code == 403
    assert TwoStepSecret.objects.filter(user=target).exists()
    assert peer.pk != target.pk

    signed, _ = signed_in(secret)
    assert signed.get(V + "me").status_code == 200
    boss, boss_csrf = web_session("owen@example.invalid")
    done = post(boss, boss_csrf, f"users/{target.pk}/two-step/reset")
    assert done.status_code == 204, done.content
    assert not TwoStepSecret.objects.filter(user=target).exists()
    assert signed.get(V + "me").status_code == 401  # the person's sessions ended
    entry = security_entries().get(action="two_step.reset")
    assert entry.entity_id == str(target.pk)
    _, _, plain = password_step()
    assert plain.status_code == 200
    assert (
        post(
            boss, boss_csrf, f"users/{'0' * 8}-0000-0000-0000-{'0' * 12}/two-step/reset"
        ).status_code
        == 404
    )


# --- the organization policy --------------------------------------------------------------------


def gated(client: APIClient) -> bool:
    """Whether the gate turns this person away until two-step is set up."""
    response = client.get(V + "employees")
    return response.status_code == 403 and code(response) == "TWO_STEP_SETUP_REQUIRED"


def sensitive_user(email: str = "pat@example.invalid") -> User:
    permission = Permission.objects.filter(sensitive=True, is_registered=True).first()
    assert permission is not None
    user = make_user(email)
    give(user, make_role("Sensitive", (permission.code, "organization")))
    return user


def test_the_policy_is_off_by_default_and_changes_nothing(runtime: None) -> None:
    org.create_organization({"name": "Example"})
    sensitive_user()
    client, csrf = web_session("pat@example.invalid")
    assert client.get(V + "me").json()["two_step"] == {"setup_required": False}
    assert not gated(client)


def test_a_holder_of_a_sensitive_level_must_set_up_two_step_when_the_policy_is_on(
    runtime: None,
) -> None:
    org.create_organization({"name": "Example", "require_two_step": True})
    sensitive_user()
    make_user("zed@example.invalid")
    client, csrf = web_session("pat@example.invalid")
    assert client.get(V + "me").json()["two_step"] == {"setup_required": True}
    assert gated(client)
    assert client.get(V + "auth/two-step").json()["setup_required"] is True
    started = post(client, csrf, "auth/two-step/start")
    assert started.status_code == 200
    assert post(client, csrf, "auth/two-step/disable", {}).status_code == 403
    post(client, csrf, "auth/two-step/confirm", {"code": now_code(started.json()["secret"])})
    assert not gated(client)
    assert client.get(V + "me").json()["two_step"] == {"setup_required": False}
    other, _ = web_session("zed@example.invalid")  # no sensitive level: not asked
    assert other.get(V + "me").json()["two_step"] == {"setup_required": False}


def test_turning_the_policy_on_reaches_sessions_that_are_already_open(runtime: None) -> None:
    org.create_organization({"name": "Example"})
    sensitive_user()
    client, _ = web_session("pat@example.invalid")
    assert client.get(V + "me").json()["two_step"]["setup_required"] is False
    org.update_organization({"require_two_step": True})
    assert twostep.apply_policy() == 1
    assert client.get(V + "me").json()["two_step"]["setup_required"] is True
    org.update_organization({"require_two_step": False})
    assert twostep.apply_policy() == 1
    assert client.get(V + "me").json()["two_step"]["setup_required"] is False


def test_only_an_owner_changes_the_policy(runtime: None) -> None:
    org.create_organization({"name": "Example"})
    manager = make_user("mia@example.invalid")
    give(
        manager,
        make_role(
            "Settings",
            ("organization.settings.manage", "organization"),
            ("organization.profile.update", "organization"),
        ),
    )
    owner = make_user("owen@example.invalid")
    UserRole.objects.create(user=owner, role=owner_role())
    client, csrf = web_session("mia@example.invalid")
    denied = client.patch(
        V + "organization", {"require_two_step": True}, format="json", HTTP_X_CSRFTOKEN=csrf
    )
    assert denied.status_code == 403
    assert org.get_organization().require_two_step is False
    ok = client.patch(V + "organization", {"timezone": "UTC"}, format="json", HTTP_X_CSRFTOKEN=csrf)
    assert ok.status_code == 200
    boss, boss_csrf = web_session("owen@example.invalid")
    bad = boss.patch(
        V + "organization", {"require_two_step": "yes"}, format="json", HTTP_X_CSRFTOKEN=boss_csrf
    )
    assert bad.status_code == 400
    changed = boss.patch(
        V + "organization", {"require_two_step": True}, format="json", HTTP_X_CSRFTOKEN=boss_csrf
    )
    assert changed.status_code == 200 and changed.json()["require_two_step"] is True
    # The Owner holds sensitive rights too: the policy applies to them from now on.
    assert boss.get(V + "me").json()["two_step"]["setup_required"] is True


def test_challenge_rows_hold_only_a_hash() -> None:
    _, _, _ = enabled_user()
    _, _, response = password_step()
    challenge = response.json()["challenge"]
    row = TwoStepChallenge.objects.get()
    assert challenge not in (row.token_hash, str(row.pk)) and len(row.token_hash) == 64
