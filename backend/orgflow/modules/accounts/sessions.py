"""``SessionService``: one implementation for web sessions and mobile token families, so revocation
exists once (security-architecture.md 3a.8 item 4). Callers wrap calls in their transaction."""

import datetime as dt
from collections.abc import Iterable
from dataclasses import dataclass
from uuid import UUID

from django.conf import settings
from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import AuthenticationError
from orgflow.common.request_context import current_client_ip
from orgflow.modules.accounts import twostep
from orgflow.modules.accounts.models import AuthSession, AuthToken, User
from orgflow.modules.accounts.tokens import digest, new_secret
from orgflow.modules.audit.interface import Actor, record

MODULE = "accounts"


def _seconds(name: str) -> dt.timedelta:
    return dt.timedelta(seconds=int(getattr(settings, name)))


def session_revoked() -> AuthenticationError:
    return AuthenticationError("SESSION_REVOKED", "Your session has ended. Sign in again.")


def not_authenticated() -> AuthenticationError:
    return AuthenticationError("NOT_AUTHENTICATED", "Authentication is required.")


@dataclass(frozen=True)
class WebLogin:
    session: AuthSession
    cookie_value: str


@dataclass(frozen=True)
class TokenPair:
    session: AuthSession
    access_token: str
    access_expires_at: dt.datetime
    refresh_token: str
    refresh_expires_at: dt.datetime


def _active_session_filter() -> dict[str, object]:
    return {"revoked_at__isnull": True}


# --- creation -----------------------------------------------------------------------------------


def start_web_session(user: User, *, user_agent: str = "") -> WebLogin:
    now = clock.now()
    value = new_secret()
    session = AuthSession.objects.create(
        user=user,
        kind=AuthSession.Kind.WEB,
        key_hash=digest(value),
        ip=current_client_ip(),
        user_agent=user_agent[:200],
        last_seen_at=now,
        idle_expires_at=now + _seconds("ORGFLOW_WEB_IDLE_SECONDS"),
        absolute_expires_at=now + _seconds("ORGFLOW_WEB_ABSOLUTE_SECONDS"),
    )
    twostep.flag_session(session)
    return WebLogin(session=session, cookie_value=value)


def _issue(session: AuthSession, now: dt.datetime) -> TokenPair:
    access, refresh = new_secret(), new_secret()
    access_exp = min(now + _seconds("ORGFLOW_ACCESS_TOKEN_SECONDS"), session.absolute_expires_at)
    refresh_exp = min(now + _seconds("ORGFLOW_REFRESH_TOKEN_SECONDS"), session.absolute_expires_at)
    AuthToken.objects.bulk_create(
        [
            AuthToken(
                session=session,
                kind=AuthToken.Kind.ACCESS,
                token_hash=digest(access),
                expires_at=access_exp,
            ),
            AuthToken(
                session=session,
                kind=AuthToken.Kind.REFRESH,
                token_hash=digest(refresh),
                expires_at=refresh_exp,
            ),
        ]
    )
    return TokenPair(session, access, access_exp, refresh, refresh_exp)


def start_token_family(user: User, *, device_label: str = "", user_agent: str = "") -> TokenPair:
    now = clock.now()
    session = AuthSession.objects.create(
        user=user,
        kind=AuthSession.Kind.MOBILE,
        device_label=device_label[:100],
        ip=current_client_ip(),
        user_agent=user_agent[:200],
        last_seen_at=now,
        absolute_expires_at=now + _seconds("ORGFLOW_MOBILE_ABSOLUTE_SECONDS"),
    )
    twostep.flag_session(session)
    return _issue(session, now)


# --- validation (every authenticated request reads the database, 3a.3) ---------------------------


def _check_session(session: AuthSession, now: dt.datetime) -> None:
    if session.revoked_at is not None or not session.user.is_active:
        raise session_revoked()
    if now >= session.absolute_expires_at or (
        session.idle_expires_at and now >= session.idle_expires_at
    ):
        raise not_authenticated()


def live_mobile_session_ids(session_ids: Iterable[UUID]) -> set[UUID]:
    """The given sessions that can still be used from a phone: a mobile session of an active user
    that is not revoked, inside its absolute limit, with a refresh token that is current and
    unexpired. Expiry ends a session without revoking it, so callers that act for a signed-in
    device (push) must ask here instead of reading ``revoked_at``."""
    ids = list(session_ids)
    if not ids:
        return set()
    now = clock.now()
    sessions = AuthSession.objects.filter(
        pk__in=ids,
        kind=AuthSession.Kind.MOBILE,
        revoked_at__isnull=True,
        user__is_active=True,
        absolute_expires_at__gt=now,
    )
    with_refresh = AuthToken.objects.filter(
        session__in=sessions,
        kind=AuthToken.Kind.REFRESH,
        rotated_at__isnull=True,
        revoked_at__isnull=True,
        expires_at__gt=now,
    ).values_list("session_id", flat=True)
    return set(with_refresh)


def is_mobile_session(session: object) -> bool:
    return isinstance(session, AuthSession) and session.kind == AuthSession.Kind.MOBILE


def authenticate_web(cookie_value: str) -> AuthSession:
    now = clock.now()
    session = (
        AuthSession.objects.select_related("user")
        .filter(key_hash=digest(cookie_value), kind=AuthSession.Kind.WEB)
        .first()
    )
    if session is None:
        raise not_authenticated()
    _check_session(session, now)
    # Sliding idle expiry, written at most once a minute to limit writes.
    if now - session.last_seen_at >= dt.timedelta(minutes=1):
        AuthSession.objects.filter(pk=session.pk).update(
            last_seen_at=now, idle_expires_at=now + _seconds("ORGFLOW_WEB_IDLE_SECONDS")
        )
    return session


def authenticate_access_token(value: str) -> AuthSession:
    now = clock.now()
    token = (
        AuthToken.objects.select_related("session__user")
        .filter(token_hash=digest(value), kind=AuthToken.Kind.ACCESS)
        .first()
    )
    if token is None:
        raise not_authenticated()
    if token.revoked_at is not None:
        raise session_revoked()
    _check_session(token.session, now)
    if now >= token.expires_at:
        raise AuthenticationError("TOKEN_EXPIRED", "The access token has expired; refresh it.")
    return token.session


# --- refresh with rotation and reuse detection (3a.2) -------------------------------------------


def refresh(value: str) -> TokenPair:
    """Exchange a refresh token for a new pair. A rotated or revoked refresh token is reuse: the
    whole family is revoked and audited (severity security). Row locks make concurrent refreshes of
    the same token serialize, so exactly one can win."""
    now = clock.now()
    reused = False
    with transaction.atomic():
        token = (
            AuthToken.objects.select_for_update()
            .select_related("session__user")
            .filter(token_hash=digest(value), kind=AuthToken.Kind.REFRESH)
            .first()
        )
        if token is None:
            raise not_authenticated()
        session = AuthSession.objects.select_for_update().get(pk=token.session_id)
        if token.rotated_at is not None or token.revoked_at is not None:
            reused = True
            if session.revoked_at is None:
                _revoke(session, now, "refresh_token_reuse")
                record(
                    module=MODULE,
                    action="token.reuse_detected",
                    entity_type="accounts.authsession",
                    entity_id=session.pk,
                    actor=Actor(user_id=session.user_id),
                    context={"user_id": session.user_id, "device_label": session.device_label},
                    security=True,
                )
        if not reused:
            _check_session(session, now)
            if now >= token.expires_at:
                raise not_authenticated()
            token.rotated_at = now
            token.save(update_fields=["rotated_at"])
            AuthToken.objects.filter(
                session=session, kind=AuthToken.Kind.ACCESS, revoked_at__isnull=True
            ).update(revoked_at=now, updated_at=now)
            session.last_seen_at = now
            session.save(update_fields=["last_seen_at"])
            return _issue(session, now)
    # Outside the transaction, so the family revocation and its audit entry are committed.
    raise session_revoked()


# --- revocation ---------------------------------------------------------------------------------


def _revoke(session: AuthSession, now: dt.datetime, reason: str) -> None:
    AuthSession.objects.filter(pk=session.pk, revoked_at__isnull=True).update(
        revoked_at=now, revoked_reason=reason, updated_at=now
    )
    AuthToken.objects.filter(session=session, revoked_at__isnull=True).update(
        revoked_at=now, updated_at=now
    )


def revoke_session(session: AuthSession, *, reason: str) -> None:
    _revoke(session, clock.now(), reason)


def revoke_all(user: User, *, reason: str, except_session: AuthSession | None = None) -> int:
    """Revoke every live session and token family of ``user`` (optionally keeping one). Call inside
    the transaction of the change that requires it (3a.3)."""
    now = clock.now()
    sessions = AuthSession.objects.filter(user=user, revoked_at__isnull=True)
    if except_session is not None:
        sessions = sessions.exclude(pk=except_session.pk)
    ids = list(sessions.values_list("id", flat=True))
    AuthSession.objects.filter(pk__in=ids).update(
        revoked_at=now, revoked_reason=reason, updated_at=now
    )
    AuthToken.objects.filter(session_id__in=ids, revoked_at__isnull=True).update(
        revoked_at=now, updated_at=now
    )
    return len(ids)
