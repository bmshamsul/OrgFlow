"""Login throttling from ``LoginEvent`` (security-architecture.md 3a.4). No extra store: counters
are queries over an indexed table, so all workers see the same state. No permanent lockout."""

import datetime as dt
from typing import Any

from django.conf import settings

from orgflow.common import clock
from orgflow.modules.accounts.models import LoginEvent


def _growing_delay(failures: Any, limit: int, now: dt.datetime) -> int | None:
    count = failures.count()
    if count < limit:
        return None
    delays = settings.ORGFLOW_LOGIN_DELAYS
    delay = delays[min(count - limit, len(delays) - 1)]
    last_failure = failures.order_by("-at").values_list("at", flat=True).first()
    if last_failure is None:
        return None
    remaining = (last_failure + dt.timedelta(seconds=delay) - now).total_seconds()
    return max(1, int(remaining + 0.999)) if remaining > 0 else None


def retry_after(identifier_hash: str, ip: str | None) -> int | None:
    """Seconds the caller must wait, or ``None`` when an attempt is allowed. Failures since the
    last success of the (identifier, IP) pair inside the window count; after ``PAIR_LIMIT`` the
    delays grow (30 s, 1 min, 5 min, 15 min cap). Per-IP failures across identifiers are capped."""
    now = clock.now()
    window_start = now - dt.timedelta(seconds=settings.ORGFLOW_LOGIN_WINDOW_SECONDS)
    pair = LoginEvent.objects.filter(identifier_hash=identifier_hash, ip=ip, at__gte=window_start)
    last_success = (
        pair.filter(outcome=LoginEvent.Outcome.SUCCESS)
        .order_by("-at")
        .values_list("at", flat=True)
        .first()
    )
    failures = pair.filter(outcome=LoginEvent.Outcome.FAILURE)
    if last_success is not None:
        failures = failures.filter(at__gt=last_success)
    wait = _growing_delay(failures, settings.ORGFLOW_LOGIN_PAIR_LIMIT, now)
    if wait is not None:
        return wait
    # Per-account ceiling across all addresses (a distributed guessing run never trips the pair
    # limit). Same growing delays, never a lock-out; a success of the account clears it.
    account = LoginEvent.objects.filter(identifier_hash=identifier_hash, at__gte=window_start)
    account_success = (
        account.filter(outcome=LoginEvent.Outcome.SUCCESS)
        .order_by("-at")
        .values_list("at", flat=True)
        .first()
    )
    account_failures = account.filter(outcome=LoginEvent.Outcome.FAILURE)
    if account_success is not None:
        account_failures = account_failures.filter(at__gt=account_success)
    wait = _growing_delay(account_failures, settings.ORGFLOW_LOGIN_ACCOUNT_LIMIT, now)
    if wait is not None:
        return wait
    if ip is not None:
        ip_failures = LoginEvent.objects.filter(
            ip=ip, at__gte=window_start, outcome=LoginEvent.Outcome.FAILURE
        ).count()
        if ip_failures >= settings.ORGFLOW_LOGIN_IP_LIMIT:
            oldest = (
                LoginEvent.objects.filter(
                    ip=ip, at__gte=window_start, outcome=LoginEvent.Outcome.FAILURE
                )
                .order_by("at")
                .values_list("at", flat=True)
                .first()
            )
            if oldest is not None:
                remaining = (
                    oldest + dt.timedelta(seconds=settings.ORGFLOW_LOGIN_WINDOW_SECONDS) - now
                ).total_seconds()
                return max(1, int(remaining + 0.999))
    return None


def second_step_retry_after(user_id: Any) -> int | None:
    """Seconds to wait after wrong two-step codes of one account (never a lock-out). Counted over
    the login window since the last completed second step; a correct password does not clear it,
    so an attacker who knows the password cannot reset the count by signing in again."""
    now = clock.now()
    window_start = now - dt.timedelta(seconds=settings.ORGFLOW_LOGIN_WINDOW_SECONDS)
    events = LoginEvent.objects.filter(user_id=user_id, at__gte=window_start)
    last_ok = (
        events.filter(outcome=LoginEvent.Outcome.SUCCESS, reason="second_step")
        .order_by("-at")
        .values_list("at", flat=True)
        .first()
    )
    failures = events.filter(outcome=LoginEvent.Outcome.FAILURE, reason="wrong_second_step")
    if last_ok is not None:
        failures = failures.filter(at__gt=last_ok)
    return _growing_delay(failures, settings.ORGFLOW_TWO_STEP_FAILURE_LIMIT, now)
