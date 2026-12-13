"""Login throttling from ``LoginEvent`` (security-architecture.md 3a.4). No extra store: counters
are queries over an indexed table, so all workers see the same state. No permanent lockout."""

import datetime as dt

from django.conf import settings

from orgflow.common import clock
from orgflow.modules.accounts.models import LoginEvent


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
    count = failures.count()
    limit = settings.ORGFLOW_LOGIN_PAIR_LIMIT
    if count >= limit:
        delays = settings.ORGFLOW_LOGIN_DELAYS
        delay = delays[min(count - limit, len(delays) - 1)]
        last_failure = failures.order_by("-at").values_list("at", flat=True).first()
        if last_failure is not None:
            remaining = (last_failure + dt.timedelta(seconds=delay) - now).total_seconds()
            if remaining > 0:
                return max(1, int(remaining + 0.999))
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
