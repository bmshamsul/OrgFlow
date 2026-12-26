"""Daily reminders: the day before a session (to the enrolled), 30 days before a certificate
runs out (to the person and the HR responsible for them), and the refresh of expired statuses.
Each message is sent once: the enrolment and the certificate remember it."""

import datetime as dt
from zoneinfo import ZoneInfo

from django.db import transaction

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.modules.interface import ensure_enabled
from orgflow.modules.organization.interface import get_organization, organization_today
from orgflow.modules.training import certificates, notices
from orgflow.modules.training.config import (
    CATALOGUE,
    CERTIFICATES,
    EXPIRY_WARNING_DAYS,
    MODULE,
)
from orgflow.modules.training.models import Certificate, Enrolment, Session

BATCH = 500


def _on(feature: str) -> bool:
    try:
        ensure_enabled(MODULE, feature)
    except (ModuleDisabled, FeatureDisabled):
        return False
    return True


def send_session_reminders() -> int:
    """Tell every enrolled person whose session starts tomorrow (the organization's day).
    Does nothing, and remembers nothing, while the module or its catalogue feature is off."""
    if not _on(CATALOGUE):
        return 0
    zone = ZoneInfo(get_organization().timezone)
    now = clock.now()
    tomorrow = organization_today() + dt.timedelta(days=1)
    sent = 0
    last = None
    while True:
        due = (
            Enrolment.objects.select_related("session", "session__course")
            .filter(
                status=Enrolment.Status.ENROLLED,
                reminded_at__isnull=True,
                session__status=Session.Status.SCHEDULED,
                session__starts_at__gt=now,
                session__starts_at__lt=now + dt.timedelta(days=2),
            )
            .order_by("id")
        )
        batch = list(due.filter(id__gt=last)[:BATCH] if last else due[:BATCH])
        if not batch:
            return sent
        last = batch[-1].id
        for row in batch:
            when = row.session.starts_at.astimezone(zone)
            if when.date() > tomorrow:
                continue
            person = notices.account_of(row.employee_id)
            with transaction.atomic():
                row.reminded_at = now
                row.save(update_fields=["reminded_at"])
                if person is not None:
                    notices.tell(
                        [person],
                        kind="training.reminder",
                        title=f"Training tomorrow: {row.session.course.title}",
                        body=f"Starts {when.strftime('%H:%M')}."
                        + (f" {row.session.venue}" if row.session.venue else ""),
                        link=notices.session_link(row.session_id),
                        subject_type="training.session",
                        subject_id=row.session_id,
                    )
                    sent += 1


def check_certificates() -> int:
    """Mark expired certificates and warn about those that run out within 30 days. Returns how
    many warnings were sent. Does nothing while the module or its certificates feature is off."""
    if not _on(CERTIFICATES):
        return 0
    certificates.refresh_statuses()
    today = organization_today()
    horizon = today + dt.timedelta(days=EXPIRY_WARNING_DAYS)
    sent = 0
    last = None
    while True:
        due = (
            Certificate.objects.select_related("employee", "course")
            .filter(
                status=Certificate.Status.VALID,
                expires_on__isnull=False,
                expires_on__lte=horizon,
                expires_on__gte=today,
                expiry_reminded_on__isnull=True,
            )
            .order_by("id")
        )
        batch = list(due.filter(id__gt=last)[:BATCH] if last else due[:BATCH])
        if not batch:
            return sent
        last = batch[-1].id
        for cert in batch:
            with transaction.atomic():
                cert.expiry_reminded_on = today
                cert.save(update_fields=["expiry_reminded_on"])
                if certificates.superseded(cert):
                    continue
                days = (cert.expires_on - today).days  # type: ignore[operator]
                person = notices.account_of(cert.employee_id)
                recipients = [person, *notices.hr_of(cert.employee)]
                notices.tell(
                    recipients,
                    kind="training.certificate_expiring",
                    title=(
                        f"A certificate runs out in {days} days: {cert.course.title}"
                        if days
                        else f"A certificate runs out today: {cert.course.title}"
                    ),
                    body=f"{cert.employee.full_name}, valid until {cert.expires_on}.",
                    link="/training/certificates",
                    subject_type=certificates.ENTITY,
                    subject_id=cert.pk,
                )
                sent += 1
