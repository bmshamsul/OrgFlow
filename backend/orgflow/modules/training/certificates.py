"""Certificate records. A completion issues one; it expires ``validity_months`` after the day it
was issued (the organization's day), when the course says so. Statuses are refreshed daily by a
job, and every read also works out the live state, so a certificate never shows as valid on the
day after it ran out. A file (a scan of the certificate) may be attached by HR."""

import datetime as dt
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common.errors import (
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
)
from orgflow.modules.audit.interface import record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.files.interface import links_of, retire
from orgflow.modules.modules.interface import ensure_enabled, requires_module
from orgflow.modules.organization.interface import organization_today
from orgflow.modules.training import access
from orgflow.modules.training.config import (
    CERTIFICATES,
    EXPIRY_WARNING_DAYS,
    MODULE,
    PURPOSE,
    actor_of,
    add_months,
)
from orgflow.modules.training.models import Certificate, Enrolment

ENTITY = "training.certificate"


def get_certificate(certificate_id: Any, *, lock: bool = False) -> Certificate | None:
    queryset = Certificate.objects.select_related("employee", "employee__department", "course")
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=certificate_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def live_status(cert: Certificate, today: dt.date) -> str:
    """valid | expired | void, from the dates (the stored status may lag by a day)."""
    if cert.status == Certificate.Status.VOID:
        return "void"
    if cert.expires_on is not None and cert.expires_on < today:
        return "expired"
    return "valid"


def days_left(cert: Certificate, today: dt.date) -> int | None:
    return (cert.expires_on - today).days if cert.expires_on is not None else None


def is_expiring(cert: Certificate, today: dt.date) -> bool:
    left = days_left(cert, today)
    return live_status(cert, today) == "valid" and left is not None and left <= EXPIRY_WARNING_DAYS


def issue_for(row: Enrolment, *, user: Any) -> Certificate | None:
    """Issue (or restore) the certificate of a completed enrolment. Does nothing while the
    certificates feature is off."""
    try:
        ensure_enabled(MODULE, CERTIFICATES)
    except (ModuleDisabled, FeatureDisabled):
        return None
    today = organization_today()
    course = row.session.course
    expires = add_months(today, course.validity_months) if course.validity_months else None
    existing = Certificate.objects.select_for_update().filter(enrolment=row).first()
    if existing is not None and existing.status != Certificate.Status.VOID:
        return existing
    if existing is not None:
        existing.status = Certificate.Status.VALID
        existing.issued_on = today
        existing.expires_on = expires
        existing.expiry_reminded_on = None
        existing.save()
        made = existing
    else:
        made = Certificate.objects.create(
            enrolment=row,
            employee=row.employee,
            course=course,
            issued_on=today,
            expires_on=expires,
        )
    record(
        module=MODULE,
        action="certificate.issue",
        entity_type=ENTITY,
        entity_id=made.pk,
        actor=actor_of(user),
        after={
            "employee": str(made.employee_id),
            "course": str(made.course_id),
            "issued_on": today.isoformat(),
            "expires_on": expires.isoformat() if expires else None,
        },
    )
    return made


def void_for(row: Enrolment, *, user: Any) -> bool:
    """Withdraw the certificate of an enrolment whose completion was taken back."""
    found = Certificate.objects.select_for_update().filter(enrolment=row).first()
    if found is None or found.status == Certificate.Status.VOID:
        return False
    found.status = Certificate.Status.VOID
    found.save(update_fields=["status", "updated_at"])
    record(
        module=MODULE,
        action="certificate.void",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        before={"status": "valid"},
        after={"status": "void"},
    )
    return True


@requires_module(MODULE, CERTIFICATES)
@transaction.atomic
def attach_file(certificate_id: Any, file_id: Any, *, user: Any) -> Certificate:
    found = get_certificate(certificate_id, lock=True)
    if found is None or not access.may_see(user, found.employee):
        raise NotFound("Certificate not found.")
    if not access.manages(user, found.employee):
        raise PermissionDenied()
    if found.status == Certificate.Status.VOID:
        raise StateInvalid("This certificate was withdrawn.")
    for old in links_of(ENTITY, found.pk):
        retire(old.pk, owner_type=ENTITY, owner_id=found.pk, actor=actor_of(user))
    link_file(
        file_id,
        user=user,
        owner_module=MODULE,
        owner_type=ENTITY,
        owner_id=found.pk,
        purpose=PURPOSE,
    )
    record(
        module=MODULE,
        action="certificate.file",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        after={"file": str(file_id)},
    )
    return found


def files_of(cert: Certificate) -> list[Any]:
    return list(links_of(ENTITY, cert.pk))


@transaction.atomic
def refresh_statuses() -> int:
    """Mark certificates whose last day has passed as expired. Returns how many changed."""
    today = organization_today()
    changed = 0
    for found in Certificate.objects.select_for_update().filter(
        status=Certificate.Status.VALID, expires_on__lt=today
    ):
        found.status = Certificate.Status.EXPIRED
        found.save(update_fields=["status", "updated_at"])
        record(
            module=MODULE,
            action="certificate.expire",
            entity_type=ENTITY,
            entity_id=found.pk,
            before={"status": "valid"},
            after={"status": "expired"},
        )
        changed += 1
    return changed


def superseded(cert: Certificate) -> bool:
    """A newer certificate of the same course for the same person that lasts longer (or forever)
    makes this one's expiry unimportant."""
    others = Certificate.objects.filter(
        employee_id=cert.employee_id, course_id=cert.course_id, status=Certificate.Status.VALID
    ).exclude(pk=cert.pk)
    for other in others:
        if other.issued_on > cert.issued_on and (
            other.expires_on is None
            or (cert.expires_on is not None and other.expires_on > cert.expires_on)
        ):
            return True
    return False
