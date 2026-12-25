"""Interviews and scorecards. Interviewers are accounts holding ``recruitment.interview``; each one
has a scorecard that stays private to them until they submit it."""

from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common import clock, inputs
from orgflow.common.errors import NotFound, StateInvalid, ValidationFailed
from orgflow.modules.accounts.interface import (
    active_users_by_ids,
    resolve,
    responsible_holders,
)
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.recruitment import calendar_sync
from orgflow.modules.recruitment import candidates as cand
from orgflow.modules.recruitment.config import (
    INTERVIEW,
    INTERVIEWS,
    MANAGE,
    MODULE,
    actor_of,
    error,
)
from orgflow.modules.recruitment.models import RECOMMENDATIONS, Interview, Scorecard

ENTITY = "recruitment.interview"


def get_interview(interview_id: Any, *, lock: bool = False) -> Interview | None:
    queryset = Interview.objects.select_related("candidate", "candidate__opening")
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=interview_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _interviewers(raw: Any) -> list[Any]:
    if not isinstance(raw, list) or not 1 <= len(raw) <= 8:
        raise ValidationFailed(
            details=[error("interviewer_ids", "INVALID", "Choose between 1 and 8 interviewers.")]
        )
    users = {str(u.pk): u for u in active_users_by_ids([i for i in raw if isinstance(i, str)])}
    out: list[Any] = []
    for item in raw:
        found = users.get(str(item))
        if found is None or resolve(found, INTERVIEW).empty:
            raise ValidationFailed(
                details=[
                    error(
                        "interviewer_ids",
                        "NOT_ALLOWED",
                        "Each interviewer needs an active account with the interview right.",
                    )
                ]
            )
        if found not in out:
            out.append(found)
    return out


def _clean(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    if creating or "scheduled_at" in data:
        clean["scheduled_at"] = inputs.moment(
            data.get("scheduled_at"), "scheduled_at", required=True
        )
    if "duration_minutes" in data or creating:
        clean["duration_minutes"] = inputs.integer(
            data.get("duration_minutes", 45), "duration_minutes", minimum=10, maximum=480
        )
    if "place" in data:
        clean["place"] = inputs.line(data, "place", limit=300)
    return clean


def _tell(interview: Interview, users: list[Any], *, title: str, by: Any) -> None:
    recipients = [u.pk for u in users if u.pk != getattr(by, "pk", None)]
    if not recipients:
        return
    notify(
        recipients,
        source_module=MODULE,
        kind="recruitment.interview",
        title=title,
        body=f"{interview.candidate.opening.title}: {interview.scheduled_at:%Y-%m-%d %H:%M} UTC",
        link=calendar_sync.link_of(interview.pk),
        subject_type=ENTITY,
        subject_id=interview.pk,
    )


@requires_module(MODULE, INTERVIEWS)
@transaction.atomic
def schedule(candidate_id: Any, data: Mapping[str, Any], *, user: Any) -> Interview:
    found = cand.get_candidate(candidate_id)
    if found is None:
        raise NotFound("Candidate not found.")
    if found.anonymized_at is not None or found.closed_at is not None or found.employee_id:
        raise StateInvalid("This candidate is no longer in the process.")
    clean = _clean(data, creating=True)
    people = _interviewers(data.get("interviewer_ids"))
    made = Interview.objects.create(candidate=found, created_by=user, **clean)
    Scorecard.objects.bulk_create(Scorecard(interview=made, interviewer=p) for p in people)
    made = get_interview(made.pk) or made
    record(
        module=MODULE,
        action="interview.schedule",
        entity_type=ENTITY,
        entity_id=made.pk,
        actor=actor_of(user),
        after={
            "candidate": str(found.pk),
            "scheduled_at": made.scheduled_at,
            "interviewers": [str(p.pk) for p in people],
        },
    )
    calendar_sync.sync(made)
    _tell(made, people, title="You are asked to interview a candidate", by=user)
    return made


@requires_module(MODULE, INTERVIEWS)
@transaction.atomic
def update_interview(interview_id: Any, data: Mapping[str, Any], *, user: Any) -> Interview:
    found = get_interview(interview_id, lock=True)
    if found is None:
        raise NotFound("Interview not found.")
    if found.status != Interview.Status.SCHEDULED:
        raise StateInvalid("A cancelled interview cannot be changed.")
    for name, value in _clean(data, creating=False).items():
        setattr(found, name, value)
    found.save()
    told: list[Any] = []
    if "interviewer_ids" in data:
        people = _interviewers(data["interviewer_ids"])
        keep = {p.pk for p in people}
        for card in found.scorecards.all():
            if card.interviewer_id not in keep:
                if card.submitted_at is not None:
                    raise StateInvalid("An interviewer who already submitted cannot be removed.")
                card.delete()
        have = set(found.scorecards.values_list("interviewer_id", flat=True))
        for person in people:
            if person.pk not in have:
                Scorecard.objects.create(interview=found, interviewer=person)
                told.append(person)
    record(
        module=MODULE,
        action="interview.update",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        after={"scheduled_at": found.scheduled_at, "place_set": bool(found.place)},
    )
    calendar_sync.sync(get_interview(found.pk) or found)
    if told:
        _tell(found, told, title="You are asked to interview a candidate", by=user)
    return found


@requires_module(MODULE, INTERVIEWS)
@transaction.atomic
def cancel(interview_id: Any, *, user: Any) -> Interview:
    found = get_interview(interview_id, lock=True)
    if found is None:
        raise NotFound("Interview not found.")
    if found.status == Interview.Status.CANCELLED:
        return found
    found.status = Interview.Status.CANCELLED
    found.save(update_fields=["status"])
    record(
        module=MODULE,
        action="interview.cancel",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
    )
    people = [c.interviewer for c in found.scorecards.select_related("interviewer")]
    calendar_sync.sync(found)
    _tell(found, people, title="An interview was cancelled", by=user)
    return found


def _ratings(raw: Any, criteria: list[str], *, submitting: bool) -> dict[str, int]:
    if raw in (None, ""):
        raw = {}
    if not isinstance(raw, Mapping):
        raise ValidationFailed(details=[error("ratings", "INVALID", "Rate each criterion.")])
    out: dict[str, int] = {}
    for key, value in raw.items():
        if key not in criteria:
            raise ValidationFailed(details=[error("ratings", "INVALID", "Unknown criterion.")])
        if value in (None, ""):
            continue
        if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 5:
            raise ValidationFailed(
                details=[error("ratings", "INVALID", "Rate each criterion from 1 to 5.")]
            )
        out[key] = value
    if submitting and set(out) != set(criteria):
        raise ValidationFailed(
            details=[error("ratings", "REQUIRED", "Rate every criterion before you submit.")]
        )
    return out


@requires_module(MODULE, INTERVIEWS)
@transaction.atomic
def save_scorecard(interview_id: Any, data: Mapping[str, Any], *, user: Any) -> Scorecard:
    interview = get_interview(interview_id)
    if interview is None:
        raise NotFound("Interview not found.")
    card = (
        Scorecard.objects.select_for_update().filter(interview=interview, interviewer=user).first()
    )
    if card is None or interview.status != Interview.Status.SCHEDULED:
        raise NotFound("Interview not found.")
    if card.submitted_at is not None:
        raise StateInvalid("This scorecard was submitted and cannot be changed.")
    submitting = inputs.flag(data, "submit", False)
    criteria = list(interview.candidate.opening.criteria)
    ratings = _ratings(data.get("ratings", card.ratings), criteria, submitting=submitting)
    recommendation = data.get("recommendation", card.recommendation) or ""
    if recommendation and recommendation not in RECOMMENDATIONS:
        raise ValidationFailed(
            details=[error("recommendation", "INVALID", "Choose hire, maybe or no.")]
        )
    if submitting and not recommendation:
        raise ValidationFailed(
            details=[error("recommendation", "REQUIRED", "Give your recommendation.")]
        )
    card.ratings = ratings
    card.recommendation = recommendation
    card.note = inputs.block(data, "note", limit=2000) if "note" in data else card.note
    if submitting:
        card.submitted_at = clock.now()
    card.save()
    record(
        module=MODULE,
        action="scorecard.submit" if submitting else "scorecard.save",
        entity_type="recruitment.scorecard",
        entity_id=card.pk,
        actor=actor_of(user),
        after={"interview": str(interview.pk), "recommendation": recommendation},
        sensitive_fields=("recommendation",),
    )
    if submitting:
        opening = interview.candidate.opening
        owners = active_users_by_ids([opening.owner_id]) if opening.owner_id else []
        recipients = [u.pk for u in owners] or responsible_holders(MANAGE, None)
        recipients = [r for r in recipients if r != user.pk]
        if recipients:
            notify(
                recipients,
                source_module=MODULE,
                kind="recruitment.scorecard",
                title="A scorecard was submitted",
                body=f"{opening.title}: an interviewer has finished.",
                link=f"/recruitment/candidates/{interview.candidate_id}",
                subject_type=ENTITY,
                subject_id=interview.pk,
            )
    return card
