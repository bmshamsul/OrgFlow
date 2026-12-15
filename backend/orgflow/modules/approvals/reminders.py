"""Reminders to approvers whose request has waited more than two working days.

One reminder per day, at most three per step, sent through in-app notifications for the module
that owns the request (so nothing is sent while that module or the notifications feature is off).
Working days are the organization's weekday pattern; holidays are not known to Approvals.
"""

import datetime as dt
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import F, Q

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.approvals.models import ApprovalRequest, ApprovalStep
from orgflow.modules.modules.interface import ConsumerNotDeclared
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import WEEKDAYS, get_organization

WAIT_WORKING_DAYS = 2
MAX_REMINDERS = 3


def _zone_and_off() -> tuple[ZoneInfo, frozenset[int]]:
    try:
        organization = get_organization()
        zone = ZoneInfo(organization.timezone)
        off = frozenset(
            WEEKDAYS.index(d) for d in (organization.weekly_off_days or []) if d in WEEKDAYS
        )
    except Exception:  # no organization yet or an unknown zone: UTC, no weekly days off
        zone, off = ZoneInfo("UTC"), frozenset()
    return zone, off


def working_days_between(start: dt.date, end: dt.date, off: frozenset[int]) -> int:
    """Working days in the interval after ``start`` up to and including ``end``."""
    count, day = 0, start
    while day < end:
        day += dt.timedelta(days=1)
        if day.weekday() not in off:
            count += 1
    return count


def remind_waiting(*, now: dt.datetime | None = None) -> int:
    """Remind the approver of every open step that has waited more than two working days.
    Safe to run repeatedly: a step is reminded at most once per day and three times in all."""
    from orgflow.modules.approvals.services import request_link

    moment = now or clock.now()
    zone, off = _zone_and_off()
    today = moment.astimezone(zone).date()
    day_start = dt.datetime.combine(today, dt.time.min, tzinfo=zone)
    candidates = list(
        ApprovalStep.objects.filter(
            decision__isnull=True,
            decided_as=ApprovalStep.DecidedAs.APPROVER,
            approver__is_active=True,
            request__status=ApprovalRequest.Status.PENDING,
            level_order=F("request__current_level"),
            reminders_sent__lt=MAX_REMINDERS,
            created_at__lte=moment - dt.timedelta(days=WAIT_WORKING_DAYS + 1),
        )
        .filter(Q(last_reminded_at__isnull=True) | Q(last_reminded_at__lt=day_start))
        .values_list("pk", flat=True)[:500]
    )
    sent = 0
    for pk in candidates:
        with transaction.atomic():
            step = (
                ApprovalStep.objects.select_for_update(skip_locked=True, of=("self",))
                .select_related("request")
                .filter(pk=pk, decision__isnull=True, reminders_sent__lt=MAX_REMINDERS)
                .first()
            )
            if step is None or (
                step.last_reminded_at is not None and step.last_reminded_at >= day_start
            ):
                continue
            waited = working_days_between(step.created_at.astimezone(zone).date(), today, off)
            if waited <= WAIT_WORKING_DAYS:
                continue
            request = step.request
            try:
                created = notify(
                    [step.approver_id],
                    source_module=request.subject_module,
                    kind="approval.reminder",
                    title="An approval is still waiting for you",
                    body=f"{request.title} has waited {waited} working days.",
                    link=request_link(request.pk),
                    subject_type="approval_request",
                    subject_id=request.pk,
                )
            except (ModuleDisabled, FeatureDisabled, ConsumerNotDeclared):
                continue
            if created:
                ApprovalStep.objects.filter(pk=step.pk).update(
                    reminders_sent=F("reminders_sent") + 1,
                    last_reminded_at=moment,
                    updated_at=moment,
                )
                sent += 1
    return sent
