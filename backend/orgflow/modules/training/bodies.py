"""API bodies of Training. Decimals stay ``Decimal``: the views run them through ``plain``."""

import datetime as dt
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from orgflow.common.shapes import file_brief
from orgflow.modules.files.interface import links_of_many
from orgflow.modules.training import certificates, requests
from orgflow.modules.training.models import (
    Certificate,
    Course,
    Enrolment,
    EnrolmentEvent,
    Session,
    TrainingRequest,
)


def person(employee: Any) -> dict[str, Any] | None:
    if employee is None:
        return None
    department = getattr(employee, "department", None)
    return {
        "id": str(employee.pk),
        "name": employee.full_name,
        "department": department.name if department is not None else None,
    }


def course_body(course: Course, *, manage: bool) -> dict[str, Any]:
    return {
        "id": str(course.pk),
        "title": course.title,
        "description": course.description,
        "provider": course.provider,
        "delivery_mode": course.delivery_mode,
        "duration_hours": course.duration_hours,
        "cost": course.cost if manage else None,
        "currency": course.currency if manage else "",
        "prerequisites": course.prerequisites,
        "is_active": course.is_active,
        "validity_months": course.validity_months,
    }


def course_brief(course: Course) -> dict[str, Any]:
    return {"id": str(course.pk), "title": course.title, "delivery_mode": course.delivery_mode}


def session_body(
    session: Session,
    *,
    manage: bool,
    mine: Enrolment | None = None,
    trainer_view: bool = False,
) -> dict[str, Any]:
    """``mine``: the viewer's own live enrolment in it. The meeting link is shown to people who are
    enrolled (or on the waiting list), to HR and to the trainer."""
    enrolled = getattr(session, "enrolled_count", 0)
    waiting = getattr(session, "waitlist_count", 0)
    left = None if session.capacity is None else max(0, session.capacity - enrolled)
    reveal = manage or trainer_view or mine is not None
    why_not = requests.session_open_for_request(session)
    return {
        "id": str(session.pk),
        "course": course_brief(session.course),
        "starts_at": session.starts_at,
        "ends_at": session.ends_at,
        "venue": session.venue,
        "link": session.link if reveal else "",
        "trainer_name": session.trainer_name,
        "trainer_employee_id": str(session.trainer_id) if manage and session.trainer_id else None,
        "capacity": session.capacity,
        "enrolled_count": enrolled,
        "waitlist_count": waiting,
        "seats_left": left,
        "full": left == 0,
        "enrol_deadline": session.enrol_deadline,
        "hours": session.hours,
        "status": session.status,
        "status_note": session.status_note,
        "my_enrolment": ({"id": str(mine.pk), "status": mine.status} if mine is not None else None),
        "can_request": why_not is None and mine is None,
    }


def positions_of(rows: Iterable[Enrolment]) -> dict[Any, int]:
    """1-based place on the waiting list of each waitlisted enrolment of ``rows``."""
    wanted = [r for r in rows if r.status == Enrolment.Status.WAITLISTED]
    if not wanted:
        return {}
    queues: dict[Any, list[Any]] = defaultdict(list)
    for r in Enrolment.objects.filter(
        session_id__in={w.session_id for w in wanted}, status=Enrolment.Status.WAITLISTED
    ).order_by("queued_at", "id"):
        queues[r.session_id].append(r.pk)
    return {w.pk: queues[w.session_id].index(w.pk) + 1 for w in wanted}


def enrolment_body(
    row: Enrolment,
    *,
    positions: dict[Any, int] | None = None,
    certificate: Certificate | None = None,
    today: dt.date | None = None,
    with_events: bool = False,
    events: Iterable[EnrolmentEvent] = (),
) -> dict[str, Any]:
    session = row.session
    out: dict[str, Any] = {
        "id": str(row.pk),
        "employee": person(row.employee),
        "status": row.status,
        "waitlist_position": (positions or {}).get(row.pk),
        "attendance": row.attendance,
        "outcome": row.outcome,
        "score": row.score,
        "feedback": row.feedback,
        "queued_at": row.queued_at,
        "outcome_at": row.outcome_at,
        "cancel_reason": row.cancel_reason,
        "session": {
            "id": str(session.pk),
            "course": course_brief(session.course),
            "starts_at": session.starts_at,
            "ends_at": session.ends_at,
            "venue": session.venue,
            "hours": session.hours,
            "status": session.status,
        },
        "certificate": (
            certificate_summary(certificate, today) if certificate is not None and today else None
        ),
    }
    if with_events:
        out["events"] = [
            {
                "kind": e.kind,
                "at": e.created_at,
                "by": e.actor_name,
                "detail": e.detail,
            }
            for e in events
        ]
    return out


def certificate_summary(cert: Certificate, today: dt.date) -> dict[str, Any]:
    return {
        "id": str(cert.pk),
        "status": certificates.live_status(cert, today),
        "issued_on": cert.issued_on,
        "expires_on": cert.expires_on,
        "days_left": certificates.days_left(cert, today),
        "expiring": certificates.is_expiring(cert, today),
    }


def certificate_body(
    cert: Certificate, today: dt.date, files: list[Any] | None = None
) -> dict[str, Any]:
    return {
        **certificate_summary(cert, today),
        "employee": person(cert.employee),
        "course": course_brief(cert.course),
        "files": [file_brief(f) for f in files or []],
    }


def certificate_bodies(rows: list[Certificate], today: dt.date) -> list[dict[str, Any]]:
    found = links_of_many(certificates.ENTITY, [c.pk for c in rows])
    return [certificate_body(c, today, found.get(str(c.pk), [])) for c in rows]


def request_body(found: TrainingRequest) -> dict[str, Any]:
    session = found.session
    return {
        "id": str(found.pk),
        "employee": person(found.employee),
        "course": course_brief(found.course),
        "session": (
            {"id": str(session.pk), "starts_at": session.starts_at, "status": session.status}
            if session is not None
            else None
        ),
        "reason": found.reason,
        "status": found.status,
        "approval_request_id": (
            str(found.approval_request_id) if found.approval_request_id else None
        ),
        "enrolment_id": str(found.enrolment_id) if found.enrolment_id else None,
        "decided_at": found.decided_at,
        "created_at": found.created_at,
    }
