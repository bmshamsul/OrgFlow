"""Response bodies. The one place that decides which figures and personal details a caller sees:
salary and offer figures only with ``recruitment.manage``; an interviewer sees a candidate's name,
note and CV, never the contact details, history, source, rejection reason or offer."""

from typing import Any

from orgflow.modules.accounts.interface import user_labels
from orgflow.modules.recruitment import policies
from orgflow.modules.recruitment.models import (
    Candidate,
    Interview,
    JobOpening,
    Offer,
    PositionRequest,
)


def _ref(row: Any) -> dict[str, Any] | None:
    return {"id": row.pk, "name": row.name} if row is not None else None


def position_body(r: PositionRequest, *, manage: bool, mine: bool) -> dict[str, Any]:
    opening = getattr(r, "opening", None) if r.status == "approved" else None
    data: dict[str, Any] = {
        "id": r.pk,
        "title": r.title,
        "department": _ref(r.department),
        "branch": _ref(r.branch),
        "headcount": r.headcount,
        "employment_type": r.employment_type,
        "reason": r.reason,
        "wanted_start": r.wanted_start,
        "requester": {"id": r.requester_id, "name": r.requester.full_name},
        "status": r.status,
        "approval_request_id": r.approval_request_id,
        "opening_id": opening.pk if opening is not None and manage else None,
        "created_at": r.created_at,
        "can_cancel": mine and r.status == "submitted",
        "salary_min": None,
        "salary_max": None,
        "currency": "",
    }
    if manage:
        data.update(salary_min=r.salary_min, salary_max=r.salary_max, currency=r.currency)
    return data


def opening_body(o: JobOpening, *, counts: dict[str, int] | None = None) -> dict[str, Any]:
    stages = [
        {"id": s.pk, "name": s.name, "kind": s.kind, "order": s.order} for s in o.stages.all()
    ]
    return {
        "id": o.pk,
        "title": o.title,
        "slug": o.slug,
        "careers_path": f"/careers/{o.slug}",
        "status": o.status,
        "department": _ref(o.department),
        "branch": _ref(o.branch),
        "headcount": o.headcount,
        "employment_type": o.employment_type,
        "description": o.description,
        "requirements": o.requirements,
        "location_text": o.location_text,
        "closing_date": o.closing_date,
        "published_at": o.published_at,
        "show_salary": o.show_salary,
        "salary_min": o.salary_min,
        "salary_max": o.salary_max,
        "currency": o.currency,
        "owner": {"id": o.owner_id} if o.owner_id else None,
        "hiring_manager": (
            {"id": o.hiring_manager_id, "name": o.hiring_manager.full_name}
            if o.hiring_manager_id and o.hiring_manager
            else None
        ),
        "criteria": list(o.criteria),
        "stages": stages,
        "position_request_id": o.position_request_id,
        "candidate_count": sum((counts or {}).values()),
        "stage_counts": counts or {},
        "created_at": o.created_at,
    }


def offer_body(offer: Offer | None) -> dict[str, Any] | None:
    if offer is None:
        return None
    return {
        "id": offer.pk,
        "salary": offer.salary,
        "currency": offer.currency,
        "start_date": offer.start_date,
        "notes": offer.notes,
        "status": offer.status,
        "updated_at": offer.updated_at,
    }


def candidate_body(
    c: Candidate, *, level: str, detail: bool = False, user: Any = None
) -> dict[str, Any]:
    full = level == "manage"
    data: dict[str, Any] = {
        "id": c.pk,
        "name": c.name,
        "opening": {"id": c.opening_id, "title": c.opening.title},
        "stage": {"id": c.stage_id, "name": c.stage.name, "kind": c.stage.kind},
        "level": level,
        "created_at": c.created_at,
        "anonymized": c.anonymized_at is not None,
        "email": c.email if full else "",
        "phone": c.phone if full else "",
        "source": c.source if full else "",
        "withdrawn": c.withdrawn if full else False,
        "rejection_reason": c.rejection_reason if full else "",
        "employee_id": c.employee_id if full else None,
    }
    if detail:
        data["cover_note"] = c.cover_note
        data["consent_at"] = c.consent_at if full else None
        data["cv"] = policies.cv_files(c)
        names = user_labels({h.by_id for h in c.history.all() if h.by_id}) if full else {}
        data["history"] = (
            [
                {
                    "from_stage": h.from_stage,
                    "to_stage": h.to_stage,
                    "note": h.note,
                    "by_name": names.get(h.by_id, "") if h.by_id else "Applicant",
                    "at": h.created_at,
                }
                for h in c.history.all()
            ]
            if full
            else []
        )
        offer = getattr(c, "offer", None) if full else None
        data["offer"] = offer_body(offer)
        data["interviews"] = [
            interview_body(i, user)
            for i in c.interviews.all()
            if full or policies.may_see_scorecards_of(user, i) != "none"
        ]
    return data


def interview_body(i: Interview, user: Any) -> dict[str, Any]:
    rule = policies.may_see_scorecards_of(user, i)
    cards = list(i.scorecards.select_related("interviewer").all())
    names = user_labels({c.interviewer_id for c in cards})
    shown: list[dict[str, Any]] = []
    for card in cards:
        mine = card.interviewer_id == user.pk
        open_to_reader = (
            mine
            or (rule in ("all", "submitted") and card.submitted_at is not None)
            or (rule == "others" and card.submitted_at is not None)
        )
        entry: dict[str, Any] = {
            "id": card.pk,
            "interviewer": {"id": card.interviewer_id, "name": names.get(card.interviewer_id, "")},
            "mine": mine,
            "submitted_at": card.submitted_at,
            "ratings": card.ratings if open_to_reader else None,
            "recommendation": card.recommendation if open_to_reader else None,
            "note": card.note if open_to_reader else None,
        }
        shown.append(entry)
    return {
        "id": i.pk,
        "candidate": {"id": i.candidate_id, "name": i.candidate.name},
        "opening": {"id": i.candidate.opening_id, "title": i.candidate.opening.title},
        "scheduled_at": i.scheduled_at,
        "duration_minutes": i.duration_minutes,
        "place": i.place,
        "status": i.status,
        "criteria": list(i.candidate.opening.criteria),
        "scorecards": shown,
    }
