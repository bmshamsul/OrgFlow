"""Public interface of the ``training`` module.

``history_of`` and ``certificates_of`` give other modules (HR, People) the training history of one
person as plain data, so a profile can show it later. They do NOT check who is asking: the caller
decides whether the viewer may see the person (the HTTP route ``training/employees/<id>/history``
uses ``access.may_see``). Nothing is returned while the module is off."""

import datetime as dt
from typing import Any

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.modules.interface import ensure_enabled
from orgflow.modules.organization.interface import organization_today
from orgflow.modules.training.config import CATALOGUE, CERTIFICATES, MODULE
from orgflow.modules.training.models import Certificate, Enrolment

__all__ = ["MODULE", "certificates_of", "history_of"]

LIMIT = 200


def _on(feature: str) -> bool:
    try:
        ensure_enabled(MODULE, feature)
    except (ModuleDisabled, FeatureDisabled):
        return False
    return True


def history_of(employee_id: Any, *, limit: int = LIMIT) -> list[dict[str, Any]]:
    """The person's trainings, newest first: course, dates, hours, attendance and outcome."""
    if not _on(CATALOGUE):
        return []
    rows = (
        Enrolment.objects.select_related("session", "session__course")
        .filter(employee_id=employee_id)
        .exclude(status=Enrolment.Status.CANCELLED)
        .order_by("-session__starts_at", "id")[: max(1, min(limit, LIMIT))]
    )
    return [
        {
            "enrolment_id": str(r.pk),
            "course": r.session.course.title,
            "provider": r.session.course.provider,
            "starts_at": r.session.starts_at,
            "ends_at": r.session.ends_at,
            "hours": r.session.hours,
            "status": r.status,
            "attendance": r.attendance,
            "outcome": r.outcome,
        }
        for r in rows
    ]


def certificates_of(employee_id: Any, *, today: dt.date | None = None) -> list[dict[str, Any]]:
    """The person's certificates (withdrawn ones left out) with their live status and expiry."""
    if not _on(CERTIFICATES):
        return []
    from orgflow.modules.training import certificates

    day = today or organization_today()
    rows = (
        Certificate.objects.select_related("course")
        .filter(employee_id=employee_id)
        .exclude(status=Certificate.Status.VOID)
        .order_by("-issued_on", "id")[:LIMIT]
    )
    return [
        {
            "certificate_id": str(c.pk),
            "course": c.course.title,
            "issued_on": c.issued_on,
            "expires_on": c.expires_on,
            "status": certificates.live_status(c, day),
        }
        for c in rows
    ]
