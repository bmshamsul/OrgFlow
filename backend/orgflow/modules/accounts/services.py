"""Account commands: users, credential checks, password change and reset, (de)activation.
Revocation happens in the same transaction as the change that requires it (3a.3)."""

import datetime as dt
import re
import secrets
import uuid
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.mail import send_mail
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    AuthenticationError,
    DependencyViolation,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.common.request_context import current_client_ip
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.baseline import ADMINISTRATOR_KEY, OWNER_KEY
from orgflow.modules.accounts.models import AuthSession, LoginEvent, PasswordResetToken, User
from orgflow.modules.accounts.passwords import (
    dummy_check,
    hash_password,
    validate_new_password,
    verify,
)
from orgflow.modules.accounts.throttling import retry_after
from orgflow.modules.accounts.tokens import digest, identifier_hash, new_secret
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import publish
from orgflow.modules.people.interface import employee as find_employee

MODULE = "accounts"
ENTITY = "accounts.user"
AUDITED = ("email", "display_name", "is_active", "must_change_password", "employee_id")
_EMAIL = re.compile(r"[^@\s]{1,64}@[^@\s]+\.[^@\s]+")


def invalid_credentials() -> AuthenticationError:
    """A NEW exception for every failure: a shared instance would keep growing its traceback and,
    through the frames, the plaintext passwords of every failed attempt (review finding A-01)."""
    return AuthenticationError("INVALID_CREDENTIALS", "Invalid email or password.")


class LoginThrottled(Exception):
    def __init__(self, wait: int) -> None:
        super().__init__(wait)
        self.wait = wait


def _snapshot(user: User) -> dict[str, Any]:
    return {name: getattr(user, name) for name in AUDITED}


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def normalize_email(value: Any) -> str:
    return str(value or "").strip().lower()


def _get(user_id: uuid.UUID | str, *, lock: bool = False) -> User:
    queryset = User.objects.select_for_update() if lock else User.objects
    try:
        return queryset.get(pk=user_id)
    except (User.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("User not found.") from exc


def _temporary_password() -> str:
    """A one-time password shown once to the administrator (3a.5)."""
    return secrets.token_urlsafe(12)


# --- users --------------------------------------------------------------------------------------


NOTHING_TO_SHOW = ""  # the password field when a link was mailed instead
SETUP_LINK_SECONDS = 3 * 24 * 3600  # a set-up link sent to the person lives three days


def _issue_setup_link(user: User, *, subject: str, intro: str) -> None:
    """Mail ``user`` a single-use link to choose their own password, valid for three days. Earlier
    tokens are cancelled. Nobody else ever sees a password for the account (F3): the one who made
    the account, or reset it, cannot sign in as the person."""
    value = new_secret()
    now = clock.now()
    PasswordResetToken.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
    PasswordResetToken.objects.create(
        user=user,
        token_hash=digest(value),
        expires_at=now + dt.timedelta(seconds=SETUP_LINK_SECONDS),
    )
    link = f"{settings.ORGFLOW_PUBLIC_URL}/reset-password#token={value}"
    address = user.email
    transaction.on_commit(
        lambda: send_mail(
            subject,
            f"{intro}\n\nOpen this link within 3 days to choose your password:\n\n{link}\n\n"
            "If you did not expect this, ignore this email.",
            None,
            [address],
        ),
        robust=True,
    )


@dataclass(frozen=True)
class CreatedUser:
    user: User
    # Empty when a set-up link was mailed to the person instead (``deliver_link``): nobody knows
    # the password then, and there is nothing to hand to the caller.
    temporary_password: str


@transaction.atomic
def create_user(
    data: Mapping[str, Any], *, actor: Actor = SYSTEM_ACTOR, deliver_link: bool = False
) -> CreatedUser:
    """Create a user with a one-time temporary password and ``must_change_password`` (3a.5 first
    login). The password is returned once and never stored in plain text. With ``deliver_link``
    nobody learns a password: the person gets a link by email to choose their own (F3)."""
    unknown = sorted(set(data) - {"email", "display_name", "employee_id"})
    if unknown:
        raise ValidationFailed(
            details=[_error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    email = normalize_email(data.get("email"))
    if not _EMAIL.fullmatch(email) or len(email) > 254:
        raise ValidationFailed(details=[_error("email", "INVALID", "Enter a valid email address.")])
    display_name = str(data.get("display_name") or "").strip()[:150]
    employee_id = _employee_id(data.get("employee_id"))
    temporary = _temporary_password()
    user = User(
        email=email,
        display_name=display_name,
        employee_id=employee_id,
        password=hash_password(temporary),
        must_change_password=True,
    )
    try:
        with transaction.atomic():
            user.save()
    except IntegrityError as exc:
        if "uniq_user_email" in str(exc):
            raise ValidationFailed(
                details=[_error("email", "DUPLICATE", "This email is already in use.")]
            ) from exc
        if "employee_id" in str(exc):
            raise ValidationFailed(
                details=[_error("employee_id", "DUPLICATE", "This employee already has a user.")]
            ) from exc
        raise
    record(
        module=MODULE,
        action="user.create",
        entity_type=ENTITY,
        entity_id=user.pk,
        actor=actor,
        after=_snapshot(user),
        context={"delivery": "link" if deliver_link else "password"},
    )
    if deliver_link:
        _issue_setup_link(
            user,
            subject="Your OrgFlow account",
            intro="An account was created for you in OrgFlow.",
        )
        return CreatedUser(user=user, temporary_password=NOTHING_TO_SHOW)
    return CreatedUser(user=user, temporary_password=temporary)


def _employee_id(value: Any) -> uuid.UUID | None:
    if value in (None, ""):
        return None
    found = find_employee(value)
    if found is None:
        raise ValidationFailed(
            details=[_error("employee_id", "NOT_FOUND", "Active employee not found.")]
        )
    return found.pk


@transaction.atomic
def link_employee(
    user_id: uuid.UUID | str, employee_id: Any, *, actor: Actor = SYSTEM_ACTOR
) -> User:
    """Link or unlink (``employee_id=None``) the user's employee (DR-11)."""
    user = _get(user_id, lock=True)
    before = _snapshot(user)
    user.employee_id = _employee_id(employee_id)
    try:
        with transaction.atomic():
            user.save()
    except IntegrityError as exc:
        raise ValidationFailed(
            details=[_error("employee_id", "DUPLICATE", "This employee already has a user.")]
        ) from exc
    record(
        module=MODULE,
        action="user.link_employee",
        entity_type=ENTITY,
        entity_id=user.pk,
        actor=actor,
        before=before,
        after=_snapshot(user),
    )
    return user


@transaction.atomic
def deactivate_user(user_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR) -> User:
    """Deactivate and revoke every session and token family in the same transaction (3a.3). The
    last active administrator and the last active Owner cannot be deactivated (BR-25);
    deactivating either is a security-severity audit entry."""
    from orgflow.modules.accounts.roles import (
        LAST_OWNER_MESSAGE,
        active_administrator_count,
        active_owner_count,
        lock_administrators,
        lock_owners,
    )

    lock_owners()
    lock_administrators()  # serializes concurrent deactivations of administrators (BR-25)
    user = _get(user_id, lock=True)
    if not user.is_active:
        raise StateInvalid("The user is already inactive.")
    is_owner = user.role_assignments.filter(role__system_key=OWNER_KEY).exists()
    if is_owner and active_owner_count(exclude_user=user.pk) == 0:
        raise DependencyViolation(LAST_OWNER_MESSAGE)
    is_admin = user.role_assignments.filter(role__system_key=ADMINISTRATOR_KEY).exists()
    if is_admin and active_administrator_count(exclude_user=user.pk) == 0:
        raise DependencyViolation("This is the last active administrator.")
    before = _snapshot(user)
    user.is_active = False
    user.save()
    revoked = sessions.revoke_all(user, reason="user_deactivated")
    record(
        module=MODULE,
        action="user.deactivate",
        entity_type=ENTITY,
        entity_id=user.pk,
        actor=actor,
        before=before,
        after=_snapshot(user),
        context={"revoked_sessions": revoked},
        security=is_admin or is_owner,
    )
    # Consumers (approvals re-routes the user's pending steps, BR-66) react after the commit.
    publish("accounts.user_deactivated", {"user_id": str(user.pk)}, module=MODULE)
    return user


@transaction.atomic
def reactivate_user(user_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR) -> User:
    """Reactivate. Old sessions and tokens stay revoked (3a.9: no resurrection)."""
    user = _get(user_id, lock=True)
    if user.is_active:
        raise StateInvalid("The user is already active.")
    before = _snapshot(user)
    user.is_active = True
    user.save()
    privileged = user.role_assignments.filter(
        role__system_key__in=(OWNER_KEY, ADMINISTRATOR_KEY)
    ).exists()
    record(
        module=MODULE,
        action="user.activate",
        entity_type=ENTITY,
        entity_id=user.pk,
        actor=actor,
        before=before,
        after=_snapshot(user),
        security=privileged,
    )
    return user


# --- credentials --------------------------------------------------------------------------------


def _login_event(
    *,
    outcome: str,
    identifier: str,
    channel: str,
    user: User | None = None,
    reason: str = "",
    user_agent: str = "",
) -> None:
    LoginEvent.objects.create(
        user=user,
        identifier_hash=identifier_hash(identifier),
        ip=current_client_ip(),
        channel=channel,
        outcome=outcome,
        reason=reason,
        user_agent=user_agent[:200],
    )


def check_credentials(email: Any, password: Any, *, channel: str, user_agent: str = "") -> User:
    """Return the active user for valid credentials. Unknown account, wrong password and inactive
    account give the same error after the same hashing work (3a.4); the login history records the
    real reason. Raises ``LoginThrottled`` when the throttle applies."""
    identifier = normalize_email(email)
    secret = password if isinstance(password, str) else ""
    wait = retry_after(identifier_hash(identifier), current_client_ip())
    if wait is not None:
        _login_event(
            outcome=LoginEvent.Outcome.THROTTLED,
            identifier=identifier,
            channel=channel,
            user_agent=user_agent,
        )
        raise LoginThrottled(wait)
    user = User.objects.filter(email=identifier).first() if identifier else None
    if user is None:
        dummy_check(secret)
        _login_event(
            outcome=LoginEvent.Outcome.FAILURE,
            identifier=identifier,
            channel=channel,
            reason="unknown_account",
            user_agent=user_agent,
        )
        raise invalid_credentials()

    def rehash(raw: str) -> None:
        User.objects.filter(pk=user.pk).update(password=hash_password(raw))

    valid = bool(secret) and verify(secret, user.password, on_rehash=rehash)
    if not secret:
        dummy_check(secret)
    if not valid or not user.is_active:
        reason = "wrong_password" if not valid else "inactive_account"
        _login_event(
            outcome=LoginEvent.Outcome.FAILURE,
            identifier=identifier,
            channel=channel,
            user=user,
            reason=reason,
            user_agent=user_agent,
        )
        raise invalid_credentials()
    now = clock.now()
    User.objects.filter(pk=user.pk).update(last_login_at=now)
    _login_event(
        outcome=LoginEvent.Outcome.SUCCESS,
        identifier=identifier,
        channel=channel,
        user=user,
        user_agent=user_agent,
    )
    user.last_login_at = now
    return user


def record_logout(user: User, *, channel: str) -> None:
    _login_event(
        outcome=LoginEvent.Outcome.LOGOUT, identifier=user.email, channel=channel, user=user
    )


@transaction.atomic
def change_password(
    user: User, current_password: Any, new_password: Any, *, current_session: AuthSession | None
) -> User:
    """Change one's own password. Requires the current password; revokes every other session and
    token family; clears ``must_change_password`` (3a.1, 3a.3, 3a.5)."""
    locked = _get(user.pk, lock=True)
    if not isinstance(current_password, str) or not verify(current_password, locked.password):
        raise ValidationFailed(
            details=[_error("current_password", "INVALID", "The current password is wrong.")]
        )
    if not isinstance(new_password, str) or new_password == current_password:
        raise ValidationFailed(
            details=[_error("new_password", "SAME_AS_CURRENT", "Choose a new password.")]
        )
    validate_new_password(new_password, locked)
    before = _snapshot(locked)
    locked.password = hash_password(new_password)
    locked.must_change_password = False
    locked.password_changed_at = clock.now()
    locked.save()
    revoked = sessions.revoke_all(locked, reason="password_changed", except_session=current_session)
    record(
        module=MODULE,
        action="user.change_password",
        entity_type=ENTITY,
        entity_id=locked.pk,
        actor=Actor(user_id=locked.pk),
        before=before,
        after=_snapshot(locked),
        context={"revoked_sessions": revoked},
    )
    return locked


@dataclass(frozen=True)
class AdminReset:
    user: User
    temporary_password: str  # empty when a link was mailed instead (see ``CreatedUser``)


@transaction.atomic
def admin_reset_password(
    user_id: uuid.UUID | str, *, actor: Actor = SYSTEM_ACTOR, deliver_link: bool = False
) -> AdminReset:
    """Administrator-initiated reset (3a.5; HTTP endpoint with ``accounts.user.reset_password`` in
    P1-F). Sets a one-time temporary password returned once, forces a change at next login and
    revokes every session and token in the same transaction. With ``deliver_link`` the password is
    one nobody knows and the person is mailed a link to choose their own (F3)."""
    user = _get(user_id, lock=True)
    temporary = _temporary_password()
    before = _snapshot(user)
    user.password = hash_password(temporary)
    user.must_change_password = True
    user.password_changed_at = clock.now()
    user.save()
    revoked = sessions.revoke_all(user, reason="password_reset")
    PasswordResetToken.objects.filter(user=user, used_at__isnull=True).update(used_at=clock.now())
    record(
        module=MODULE,
        action="user.reset_password",
        entity_type=ENTITY,
        entity_id=user.pk,
        actor=actor,
        before=before,
        after=_snapshot(user),
        context={"revoked_sessions": revoked, "delivery": "link" if deliver_link else "password"},
        security=True,
    )
    if deliver_link:
        _issue_setup_link(
            user,
            subject="Reset your OrgFlow password",
            intro="Your OrgFlow password was reset by an administrator.",
        )
        return AdminReset(user=user, temporary_password=NOTHING_TO_SHOW)
    return AdminReset(user=user, temporary_password=temporary)


# --- self-service reset (DR-18: only when SMTP is configured) -----------------------------------


def self_service_reset_available() -> bool:
    return bool(settings.ORGFLOW_EMAIL_CONFIGURED)


def request_password_reset(email: Any) -> None:
    """Always returns without revealing whether the account exists. For an active account a new
    single-use token (30 minutes) replaces earlier ones and is emailed. Throttled like logins."""
    identifier = normalize_email(email)
    wait = retry_after(identifier_hash(identifier), current_client_ip())
    if wait is not None:
        raise LoginThrottled(wait)
    user = User.objects.filter(email=identifier, is_active=True).first() if identifier else None
    # Counted like a failed attempt so reset requests are throttled per (identifier, IP) too.
    _login_event(
        outcome=LoginEvent.Outcome.FAILURE,
        identifier=identifier,
        channel="reset",
        user=user,
        reason="reset_requested",
    )
    if user is None:
        return
    value = new_secret()
    with transaction.atomic():
        now = clock.now()
        PasswordResetToken.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
        PasswordResetToken.objects.create(
            user=user,
            token_hash=digest(value),
            expires_at=now + dt.timedelta(seconds=settings.ORGFLOW_RESET_TOKEN_SECONDS),
        )
        link = f"{settings.ORGFLOW_PUBLIC_URL}/reset-password#token={value}"
        transaction.on_commit(
            lambda: send_mail(
                "Reset your OrgFlow password",
                f"Open this link within 30 minutes to choose a new password:\n\n{link}\n\n"
                "If you did not ask for this, ignore this email.",
                None,
                [user.email],
            ),
            # A mail failure must not change the answer: it would reveal that the account exists.
            robust=True,
        )


@transaction.atomic
def confirm_password_reset(token: Any, new_password: Any) -> User:
    now = clock.now()
    if not isinstance(token, str) or not token:
        raise ValidationFailed(
            details=[_error("token", "INVALID", "The reset link is invalid or expired.")]
        )
    reset = (
        PasswordResetToken.objects.select_for_update()
        .select_related("user")
        .filter(token_hash=digest(token), used_at__isnull=True, expires_at__gt=now)
        .first()
    )
    if reset is None or not reset.user.is_active:
        raise ValidationFailed(
            details=[_error("token", "INVALID", "The reset link is invalid or expired.")]
        )
    user = _get(reset.user_id, lock=True)
    validate_new_password(new_password, user)
    before = _snapshot(user)
    user.password = hash_password(str(new_password))
    user.must_change_password = False
    user.password_changed_at = now
    user.save()
    PasswordResetToken.objects.filter(user=user, used_at__isnull=True).update(used_at=now)
    revoked = sessions.revoke_all(user, reason="password_reset")
    _login_event(
        outcome=LoginEvent.Outcome.PASSWORD_RESET, identifier=user.email, channel="reset", user=user
    )
    record(
        module=MODULE,
        action="user.reset_password_self",
        entity_type=ENTITY,
        entity_id=user.pk,
        actor=Actor(user_id=user.pk),
        before=before,
        after=_snapshot(user),
        context={"revoked_sessions": revoked},
        security=True,
    )
    return user
