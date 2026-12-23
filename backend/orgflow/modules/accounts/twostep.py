"""Optional two-step sign-in with a time-based one-time code (RFC 6238, RFC 4226), standard library
only. SHA-1, 6 digits and a 30 second step, so every authenticator app can read the key.

Rules kept here:

* The secret is created on the server (160 random bits), shown once at setup, and never returned,
  logged or audited afterwards. It lives in its own table that only ``accounts`` reads.
* A code is accepted for the current step and the one before and after it (clock drift), and each
  step is accepted once (``last_step``), so a code that was seen cannot be replayed.
* Recovery codes are random, shown once and stored as hashes; each works once.
* After a correct password a signed-in session is NOT created. A single-use challenge (5 minutes,
  bound to the account and the client type) is returned and a code completes the sign-in.
* Wrong codes slow the account down (``throttling.second_step_retry_after``); nobody is locked out.
"""

import base64
import datetime as dt
import hashlib
import hmac
import secrets
import struct
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

from django.conf import settings
from django.db import transaction
from django.db.models import Exists, OuterRef

from orgflow.common import clock
from orgflow.common.errors import AuthenticationError, StateInvalid, ValidationFailed
from orgflow.common.request_context import current_client_ip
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
from orgflow.modules.accounts.passwords import verify as verify_password
from orgflow.modules.accounts.throttling import retry_after, second_step_retry_after
from orgflow.modules.accounts.tokens import digest, identifier_hash, new_secret
from orgflow.modules.audit.interface import Actor, record
from orgflow.modules.organization.interface import organization as find_organization

MODULE = "accounts"
ENTITY = "accounts.two_step"
STEP_SECONDS = 30
DIGITS = 6
ISSUER = "OrgFlow"
RECOVERY_CODE_COUNT = 10
_RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
FAILURE_REASON = "wrong_second_step"
SUCCESS_REASON = "second_step"


class TwoStepThrottled(Exception):
    """Too many wrong codes: ``wait`` seconds until the next try."""

    def __init__(self, wait: int) -> None:
        super().__init__(wait)
        self.wait = wait


# --- the algorithm -------------------------------------------------------------------------------


def generate_secret() -> str:
    """A new base32 key (160 random bits, no padding), as authenticator apps expect."""
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _key(secret: str) -> bytes:
    return base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)


def hotp(key: bytes, counter: int) -> str:
    """RFC 4226 HOTP with HMAC-SHA1 and dynamic truncation."""
    mac = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = mac[-1] & 0x0F
    value = struct.unpack(">I", mac[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % 10**DIGITS).zfill(DIGITS)


def step_of(moment: dt.datetime) -> int:
    return int(moment.timestamp()) // STEP_SECONDS


def code_for(secret: str, step: int) -> str:
    """The code of one time step (RFC 6238)."""
    return hotp(_key(secret), step)


def match_step(secret: str, code: str, *, last_step: int, now: dt.datetime) -> int | None:
    """The time step the code belongs to, or None. Steps at or before ``last_step`` are refused
    (one use per step). All three candidates are compared so the time does not depend on which one
    matches."""
    cleaned = normalize_code(code)
    if cleaned is None:
        return None
    current = step_of(now)
    found: int | None = None
    key = _key(secret)
    for step in (current - 1, current, current + 1):
        if hmac.compare_digest(hotp(key, step), cleaned) and step > last_step:
            found = step if found is None else max(found, step)
    return found


def normalize_code(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = "".join(value.split())
    return cleaned if len(cleaned) == DIGITS and cleaned.isascii() and cleaned.isdigit() else None


def provisioning_uri(email: str, secret: str) -> str:
    label = quote(f"{ISSUER}:{email}", safe="")
    return (
        f"otpauth://totp/{label}?secret={secret}&issuer={quote(ISSUER)}"
        f"&algorithm=SHA1&digits={DIGITS}&period={STEP_SECONDS}"
    )


def _recovery_code() -> str:
    raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(10))
    return f"{raw[:5]}-{raw[5:]}"


def _recovery_hash(value: str) -> str:
    return digest("".join(ch for ch in value.lower() if ch.isalnum()))


# --- state and policy ----------------------------------------------------------------------------


def is_enabled(user: User) -> bool:
    return TwoStepSecret.objects.filter(user=user, confirmed_at__isnull=False).exists()


def holds_sensitive(user: User) -> bool:
    return UserRole.objects.filter(
        user=user,
        role__is_active=True,
        role__grants__permission__sensitive=True,
        role__grants__permission__is_registered=True,
    ).exists()


def policy_on() -> bool:
    found = find_organization()
    return bool(found is not None and found.require_two_step)


def setup_required(user: User) -> bool:
    """The organization requires two-step for holders of sensitive levels and this person is one
    without it."""
    return policy_on() and holds_sensitive(user) and not is_enabled(user)


def flag_session(session: AuthSession) -> None:
    """Called when a session starts: mark it when the person has to set two-step up first."""
    if setup_required(session.user):
        AuthSession.objects.filter(pk=session.pk).update(two_step_required=True)
        session.two_step_required = True


def apply_policy() -> int:
    """After the organization changed the setting: mark (or free) the live sessions of the holders
    of sensitive levels. Returns how many sessions changed."""
    enabled = TwoStepSecret.objects.filter(user=OuterRef("user_id"), confirmed_at__isnull=False)
    if not policy_on():
        return AuthSession.objects.filter(revoked_at__isnull=True, two_step_required=True).update(
            two_step_required=False, updated_at=clock.now()
        )
    sensitive = Permission.objects.filter(
        sensitive=True,
        is_registered=True,
        grants__role__is_active=True,
        grants__role__assignments__user_id=OuterRef("user_id"),
    )
    return (
        AuthSession.objects.filter(revoked_at__isnull=True, two_step_required=False)
        .filter(Exists(sensitive))
        .exclude(Exists(enabled))
        .update(two_step_required=True, updated_at=clock.now())
    )


@dataclass(frozen=True)
class Status:
    enabled: bool
    enabled_at: dt.datetime | None
    recovery_codes_left: int
    setup_required: bool


def status(user: User) -> Status:
    row = TwoStepSecret.objects.filter(user=user, confirmed_at__isnull=False).first()
    left = TwoStepRecoveryCode.objects.filter(user=user, used_at__isnull=True).count() if row else 0
    return Status(
        enabled=row is not None,
        enabled_at=row.confirmed_at if row else None,
        recovery_codes_left=left,
        setup_required=setup_required(user),
    )


# --- checking a second factor --------------------------------------------------------------------


def _event(user: User, *, outcome: str, reason: str, channel: str, user_agent: str = "") -> None:
    LoginEvent.objects.create(
        user=user,
        identifier_hash=identifier_hash(user.email),
        ip=current_client_ip(),
        channel=channel,
        outcome=outcome,
        reason=reason,
        user_agent=user_agent[:200],
    )


def _guard(user: User) -> None:
    wait = second_step_retry_after(user.pk)
    if wait is None:
        wait = retry_after(identifier_hash(user.email), current_client_ip())
    if wait is not None:
        raise TwoStepThrottled(wait)


def _check(user: User, *, code: Any, recovery: Any, now: dt.datetime) -> str | None:
    """Check a code or a recovery code, and use it up. Never raises on a wrong value (the caller
    records the failure after this transaction ended). Returns "totp", "recovery" or None."""
    with transaction.atomic():
        row = (
            TwoStepSecret.objects.select_for_update()
            .filter(user=user, confirmed_at__isnull=False)
            .first()
        )
        if row is None:
            return None
        if isinstance(code, str) and code.strip():
            step = match_step(row.secret, code, last_step=row.last_step, now=now)
            if step is None:
                return None
            row.last_step = step
            row.save(update_fields=["last_step"])
            return "totp"
        if isinstance(recovery, str) and recovery.strip():
            used = TwoStepRecoveryCode.objects.filter(
                user=user, code_hash=_recovery_hash(recovery), used_at__isnull=True
            ).update(used_at=now, updated_at=now)
            return "recovery" if used else None
    return None


def _wrong(user: User, channel: str, user_agent: str = "") -> None:
    _event(
        user,
        outcome=LoginEvent.Outcome.FAILURE,
        reason=FAILURE_REASON,
        channel=channel,
        user_agent=user_agent,
    )


def _invalid_code() -> ValidationFailed:
    return ValidationFailed(
        details=[
            {
                "field": "code",
                "code": "INVALID_TWO_STEP_CODE",
                "message": "That code is not correct.",
            }
        ]
    )


def _invalid_password() -> ValidationFailed:
    return ValidationFailed(
        details=[
            {"field": "password", "code": "INVALID", "message": "The password is not correct."}
        ]
    )


# --- setup, confirmation, switching off ----------------------------------------------------------


@dataclass(frozen=True)
class Setup:
    secret: str
    uri: str


@transaction.atomic
def start_setup(user: User) -> Setup:
    """A new key for this account (a half-finished setup is replaced). Refused when two-step is
    already on: switch it off first."""
    row = TwoStepSecret.objects.select_for_update().filter(user=user).first()
    if row is not None and row.confirmed_at is not None:
        raise StateInvalid("Two-step sign-in is already on.")
    secret = generate_secret()
    if row is None:
        TwoStepSecret.objects.create(user=user, secret=secret)
    else:
        row.secret = secret
        row.last_step = 0
        row.save(update_fields=["secret", "last_step"])
    return Setup(secret=secret, uri=provisioning_uri(user.email, secret))


def _store_recovery_codes(user: User) -> list[str]:
    TwoStepRecoveryCode.objects.filter(user=user).delete()
    codes = [_recovery_code() for _ in range(RECOVERY_CODE_COUNT)]
    TwoStepRecoveryCode.objects.bulk_create(
        [TwoStepRecoveryCode(user=user, code_hash=_recovery_hash(c)) for c in codes]
    )
    return codes


def confirm_setup(user: User, code: Any, *, channel: str) -> list[str]:
    """Check the first code, switch two-step on and return the recovery codes (shown once)."""
    _guard(user)
    now = clock.now()
    codes: list[str] | None = None
    with transaction.atomic():
        row = TwoStepSecret.objects.select_for_update().filter(user=user).first()
        if row is None or row.confirmed_at is not None:
            raise StateInvalid("Start the setup first.")
        step = match_step(row.secret, code if isinstance(code, str) else "", last_step=0, now=now)
        if step is not None:
            row.confirmed_at = now
            row.last_step = step
            row.save(update_fields=["confirmed_at", "last_step"])
            codes = _store_recovery_codes(user)
            AuthSession.objects.filter(user=user, two_step_required=True).update(
                two_step_required=False, updated_at=now
            )
            record(
                module=MODULE,
                action="two_step.enable",
                entity_type=ENTITY,
                entity_id=user.pk,
                actor=Actor(user.pk),
                context={"channel": channel},
                security=True,
            )
    if codes is None:
        _wrong(user, channel)
        raise _invalid_code()
    return codes


def _verify_own_factor(user: User, password: Any, code: Any, recovery: Any, channel: str) -> str:
    """Password and a code (or a recovery code) of the signed-in person, for the actions that
    weaken or renew two-step. Raises a field error on a wrong value."""
    _guard(user)
    if not isinstance(password, str) or not verify_password(password, user.password):
        _wrong(user, channel)
        raise _invalid_password()
    method = _check(user, code=code, recovery=recovery, now=clock.now())
    if method is None:
        _wrong(user, channel)
        raise _invalid_code()
    return method


def disable(
    user: User, *, password: Any, code: Any, recovery_code: Any = None, channel: str
) -> None:
    method = _verify_own_factor(user, password, code, recovery_code, channel)
    with transaction.atomic():
        TwoStepSecret.objects.filter(user=user).delete()
        TwoStepRecoveryCode.objects.filter(user=user).delete()
        TwoStepChallenge.objects.filter(user=user, used_at__isnull=True).update(used_at=clock.now())
        record(
            module=MODULE,
            action="two_step.disable",
            entity_type=ENTITY,
            entity_id=user.pk,
            actor=Actor(user.pk),
            context={"channel": channel, "checked_with": method},
            security=True,
        )
        if setup_required(user):
            AuthSession.objects.filter(user=user, revoked_at__isnull=True).update(
                two_step_required=True, updated_at=clock.now()
            )


def regenerate_recovery_codes(user: User, *, password: Any, code: Any, channel: str) -> list[str]:
    _verify_own_factor(user, password, code, None, channel)
    with transaction.atomic():
        codes = _store_recovery_codes(user)
        record(
            module=MODULE,
            action="two_step.recovery_codes_renewed",
            entity_type=ENTITY,
            entity_id=user.pk,
            actor=Actor(user.pk),
            context={"channel": channel},
            security=True,
        )
    return codes


def reset(target: User, *, actor: Actor) -> None:
    """An Owner removes someone's two-step (lost phone). The caller checks who may do it and
    revokes the person's sessions in the same transaction."""
    with transaction.atomic():
        had = TwoStepSecret.objects.filter(user=target, confirmed_at__isnull=False).exists()
        TwoStepSecret.objects.filter(user=target).delete()
        TwoStepRecoveryCode.objects.filter(user=target).delete()
        TwoStepChallenge.objects.filter(user=target, used_at__isnull=True).update(
            used_at=clock.now()
        )
        record(
            module=MODULE,
            action="two_step.reset",
            entity_type=ENTITY,
            entity_id=target.pk,
            actor=actor,
            context={"was_on": had},
            security=True,
        )


# --- sign-in -------------------------------------------------------------------------------------


def invalid_challenge() -> AuthenticationError:
    return AuthenticationError(
        "TWO_STEP_CHALLENGE_INVALID", "This sign-in step has expired. Sign in again."
    )


def invalid_code() -> AuthenticationError:
    return AuthenticationError("INVALID_TWO_STEP_CODE", "That code is not correct.")


@dataclass(frozen=True)
class Challenge:
    token: str
    expires_at: dt.datetime


def begin_challenge(
    user: User, *, channel: str, device_label: str = "", user_agent: str = ""
) -> Challenge:
    """Called after a correct password for an account with two-step on."""
    now = clock.now()
    token = new_secret()
    expires = now + dt.timedelta(seconds=int(settings.ORGFLOW_TWO_STEP_CHALLENGE_SECONDS))
    with transaction.atomic():
        # One open challenge per account: a new password check replaces the older one.
        TwoStepChallenge.objects.filter(user=user, used_at__isnull=True).update(
            used_at=now, updated_at=now
        )
        TwoStepChallenge.objects.create(
            user=user,
            token_hash=digest(token),
            channel=channel,
            device_label=device_label[:100],
            user_agent=user_agent[:200],
            expires_at=expires,
        )
    return Challenge(token=token, expires_at=expires)


def _open_challenge(token: Any) -> TwoStepChallenge | None:
    if not isinstance(token, str) or not token:
        return None
    found = (
        TwoStepChallenge.objects.select_related("user")
        .filter(token_hash=digest(token), used_at__isnull=True, expires_at__gt=clock.now())
        .first()
    )
    return found if found is not None and found.user.is_active else None


def challenge_channel(token: Any) -> str:
    """The client type a challenge belongs to (the view needs it before it can check CSRF)."""
    found = _open_challenge(token)
    if found is None:
        raise invalid_challenge()
    return found.channel


@dataclass(frozen=True)
class Completed:
    user: User
    channel: str
    device_label: str
    user_agent: str


def complete_challenge(token: Any, *, code: Any, recovery_code: Any) -> Completed:
    """Check the code of a challenge. On success the challenge is used up and the caller starts
    the session; a wrong code counts against the challenge (5 tries) and against the account."""
    challenge = _open_challenge(token)
    if challenge is None:
        raise invalid_challenge()
    user = challenge.user
    _guard(user)
    now = clock.now()
    method: str | None = None
    burned = False
    with transaction.atomic():
        locked = TwoStepChallenge.objects.select_for_update().get(pk=challenge.pk)
        if locked.used_at is not None or locked.expires_at <= now:
            raise invalid_challenge()
        method = _check(user, code=code, recovery=recovery_code, now=now)
        if method is not None:
            locked.used_at = now
        else:
            locked.attempts += 1
            if locked.attempts >= int(settings.ORGFLOW_TWO_STEP_CHALLENGE_ATTEMPTS):
                locked.used_at = now
                burned = True
        locked.save(update_fields=["used_at", "attempts"])
    if method is None:
        _wrong(user, challenge.channel, challenge.user_agent)
        raise invalid_challenge() if burned else invalid_code()
    _event(
        user,
        outcome=LoginEvent.Outcome.SUCCESS,
        reason=SUCCESS_REASON,
        channel=challenge.channel,
        user_agent=challenge.user_agent,
    )
    User.objects.filter(pk=user.pk).update(last_login_at=now)
    user.last_login_at = now
    if method == "recovery":
        left = TwoStepRecoveryCode.objects.filter(user=user, used_at__isnull=True).count()
        record(
            module=MODULE,
            action="two_step.recovery_used",
            entity_type=ENTITY,
            entity_id=user.pk,
            actor=Actor(user.pk),
            context={"channel": challenge.channel, "recovery_codes_left": left},
            security=True,
        )
    return Completed(
        user=user,
        channel=challenge.channel,
        device_label=challenge.device_label,
        user_agent=challenge.user_agent,
    )
