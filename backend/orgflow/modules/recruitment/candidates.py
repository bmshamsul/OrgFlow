"""Candidates and their pipeline: created by HR or by a public application, moved between the
stages of the opening (every move is kept), rejected with a private reason."""

import datetime as dt
import re
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction
from django.db.models import QuerySet

from orgflow.common import clock, inputs
from orgflow.common.errors import Conflict, NotFound, StateInvalid, ValidationFailed
from orgflow.common.phone import PHONE_MESSAGE, normalize_phone
from orgflow.modules.accounts.interface import active_users_by_ids, responsible_holders
from orgflow.modules.audit.interface import record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.files.interface import retire
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.recruitment import calendar_sync, config
from orgflow.modules.recruitment.config import (
    CANDIDATES,
    MANAGE,
    MODULE,
    PURPOSE,
    actor_of,
    error,
)
from orgflow.modules.recruitment.models import (
    SOURCES,
    Candidate,
    CandidateHistory,
    JobOpening,
    Offer,
    OpeningStage,
)

ENTITY = "recruitment.candidate"
OWNER_TYPE = "recruitment.candidate"
_SPACES = re.compile(r"\s+")


def get_candidate(candidate_id: Any, *, lock: bool = False) -> Candidate | None:
    queryset = Candidate.objects.select_related("opening", "opening__department", "stage")
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=candidate_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _locked(candidate_id: Any) -> Candidate:
    found = get_candidate(candidate_id, lock=True)
    if found is None:
        raise NotFound("Candidate not found.")
    return found


def clean_email(raw: Any) -> str:
    if not isinstance(raw, str) or not raw.strip():
        raise ValidationFailed(details=[error("email", "REQUIRED", "Enter an email address.")])
    value = raw.strip().lower()
    try:
        if len(value) > 254 or any(c.isspace() for c in value):
            raise DjangoValidationError("long")
        validate_email(value)
    except DjangoValidationError:
        raise ValidationFailed(
            details=[error("email", "INVALID", "Enter a valid email address.")]
        ) from None
    return value


def clean_person(data: Mapping[str, Any]) -> dict[str, Any]:
    """The fields every candidate has, checked strictly (this also guards the public form)."""
    name = _SPACES.sub(" ", inputs.line(data, "name", limit=150, required=True, label="Your name"))
    phone_raw = inputs.line(data, "phone", limit=40)
    phone = normalize_phone(phone_raw) if phone_raw else ""
    if phone is None:
        raise ValidationFailed(details=[error("phone", "INVALID", PHONE_MESSAGE)])
    return {
        "name": name,
        "email": clean_email(data.get("email")),
        "phone": phone,
        "cover_note": inputs.block(data, "cover_note", limit=2000),
    }


def _history(
    candidate: Candidate, *, to: str, was: str = "", by: Any = None, note: str = ""
) -> None:
    CandidateHistory.objects.create(
        candidate=candidate,
        from_stage=was,
        to_stage=to,
        by_id=getattr(by, "pk", None),
        note=note[:500],
    )


def build(
    opening: JobOpening, person: Mapping[str, Any], *, source: str, consent: bool, by: Any = None
) -> Candidate:
    """Insert a candidate in the first stage. The caller holds the transaction and has checked
    the opening. Raises ``IntegrityError`` when the address already applied."""
    first = opening.stages.filter(kind="applied").order_by("order").first()
    if first is None:
        raise StateInvalid("The opening has no first stage.")
    made = Candidate.objects.create(
        opening=opening,
        stage=first,
        source=source,
        consent_at=clock.now() if consent else None,
        **person,
    )
    _history(made, to=first.name, by=by)
    return made


def notify_new_application(candidate: Candidate) -> None:
    """Tell the HR person who owns the opening (else the responsible HR holders)."""
    opening = candidate.opening
    owner = list(active_users_by_ids([opening.owner_id])) if opening.owner_id else []
    recipients = [u.pk for u in owner] or responsible_holders(MANAGE, None)
    if not recipients:
        return
    notify(
        recipients,
        source_module=MODULE,
        kind="recruitment.application",
        title="New application",
        body=f"A new candidate applied for {opening.title}."[:500],
        link=f"/recruitment/candidates/{candidate.pk}",
        subject_type=ENTITY,
        subject_id=candidate.pk,
    )


@requires_module(MODULE, CANDIDATES)
@transaction.atomic
def create_candidate(opening_id: Any, data: Mapping[str, Any], *, user: Any) -> Candidate:
    from orgflow.modules.recruitment.openings import get_opening

    opening = get_opening(opening_id)
    if opening is None:
        raise NotFound("Opening not found.")
    person = clean_person(data)
    source = inputs.choice(data, "source", SOURCES, "other")
    try:
        with transaction.atomic():
            made = build(opening, person, source=source, consent=False, by=user)
    except IntegrityError:
        raise Conflict("This email address already applied for this opening.") from None
    if data.get("cv_file_id"):
        link_file(
            data["cv_file_id"],
            user=user,
            owner_module=MODULE,
            owner_type=OWNER_TYPE,
            owner_id=made.pk,
            purpose=PURPOSE,
        )
    record(
        module=MODULE,
        action="candidate.create",
        entity_type=ENTITY,
        entity_id=made.pk,
        actor=actor_of(user),
        after={"opening": str(opening.pk), "source": source, "name": made.name},
        sensitive_fields=("name",),
    )
    return made


@requires_module(MODULE, CANDIDATES)
@transaction.atomic
def update_candidate(candidate_id: Any, data: Mapping[str, Any], *, user: Any) -> Candidate:
    found = _locked(candidate_id)
    if found.anonymized_at is not None:
        raise StateInvalid("This candidate's data was removed.")
    merged = {
        "name": found.name,
        "email": found.email,
        "phone": found.phone,
        "cover_note": found.cover_note,
        **{k: v for k, v in data.items() if k in ("name", "email", "phone", "cover_note")},
    }
    clean = clean_person(merged)
    for name, value in clean.items():
        setattr(found, name, value)
    if "source" in data:
        found.source = inputs.choice(data, "source", SOURCES, found.source)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("This email address already applied for this opening.") from None
    record(
        module=MODULE,
        action="candidate.update",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        after={"fields": sorted(k for k in data if k in clean)},
    )
    return found


@requires_module(MODULE, CANDIDATES)
@transaction.atomic
def attach_cv(candidate_id: Any, file_id: Any, *, user: Any) -> Candidate:
    found = _locked(candidate_id)
    if found.anonymized_at is not None:
        raise StateInvalid("This candidate's data was removed.")
    from orgflow.modules.files.interface import links_of

    for old in links_of(OWNER_TYPE, found.pk):
        retire(old.pk, owner_type=OWNER_TYPE, owner_id=found.pk, actor=actor_of(user))
    link_file(
        file_id,
        user=user,
        owner_module=MODULE,
        owner_type=OWNER_TYPE,
        owner_id=found.pk,
        purpose=PURPOSE,
    )
    record(
        module=MODULE,
        action="candidate.cv",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        after={"file": str(file_id)},
    )
    return found


def stage_in(opening: JobOpening, stage_id: Any) -> OpeningStage:
    try:
        stage = opening.stages.filter(pk=stage_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        stage = None
    if stage is None:
        raise ValidationFailed(details=[error("stage_id", "NOT_FOUND", "Choose a stage.")])
    return stage


@requires_module(MODULE, CANDIDATES)
@transaction.atomic
def move(candidate_id: Any, data: Mapping[str, Any], *, user: Any) -> Candidate:
    """Move a candidate to another stage of the same opening and keep who, when and why."""
    found = _locked(candidate_id)
    if found.anonymized_at is not None:
        raise StateInvalid("This candidate's data was removed.")
    if found.employee_id is not None or found.stage.kind == "hired":
        raise StateInvalid("This candidate was hired. The pipeline is closed.")
    target = stage_in(found.opening, data.get("stage_id"))
    if target.pk == found.stage_id:
        return found
    if target.kind == "hired":
        raise ValidationFailed(
            details=[error("stage_id", "USE_HIRE", "Use “Hire” to move a candidate to Hired.")]
        )
    note = inputs.line(data, "note", limit=500)
    was = found.stage
    if target.kind == "rejected":
        reason = inputs.line(data, "reason", limit=500, required=True, label="A reason")
        found.rejection_reason = reason
        found.closed_at = clock.now()
        found.withdrawn = bool(data.get("withdrawn") is True)
    else:
        found.rejection_reason = ""
        found.closed_at = None
        found.withdrawn = False
    found.stage = target
    found.save()
    _history(found, to=target.name, was=was.name, by=user, note=note)
    record(
        module=MODULE,
        action="candidate.move",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        before={"stage": was.name},
        after={"stage": target.name},
        context={"rejected": target.kind == "rejected"},
    )
    return found


def candidates_of(opening_id: Any | None = None) -> QuerySet[Candidate]:
    queryset = Candidate.objects.select_related("opening", "opening__department", "stage")
    if opening_id is not None:
        queryset = queryset.filter(opening_id=opening_id)
    return queryset


# --- retention ---------------------------------------------------------------------------------


def remove_expired(*, now: Any = None) -> int:
    """Remove the personal data and the CV of rejected and withdrawn candidates whose process
    ended more than the retention setting ago. The row stays, anonymous, and the count is kept."""
    from orgflow.modules.files.interface import links_of
    from orgflow.modules.modules.interface import ensure_enabled

    ensure_enabled(MODULE, CANDIDATES)
    settings_row = config.settings_row()
    moment = now or clock.now()
    months = settings_row.retention_months
    cutoff = moment - dt.timedelta(days=round(months * 30.4375))
    removed = 0
    ids = list(
        Candidate.objects.filter(
            closed_at__isnull=False,
            closed_at__lt=cutoff,
            anonymized_at__isnull=True,
            employee_id__isnull=True,
        ).values_list("pk", flat=True)[:500]
    )
    for candidate_id in ids:
        with transaction.atomic():
            found = Candidate.objects.select_for_update().filter(pk=candidate_id).first()
            if found is None or found.anonymized_at is not None:
                continue
            for file in links_of(OWNER_TYPE, found.pk):
                retire(file.pk, owner_type=OWNER_TYPE, owner_id=found.pk)
            found.name = ""
            found.email = ""
            found.phone = ""
            found.cover_note = ""
            found.rejection_reason = ""
            found.anonymized_at = moment
            found.save()
            found.history.update(note="")
            for interview in found.interviews.all():
                calendar_sync.remove(interview.pk)  # the event names the candidate
                interview.scorecards.update(note="", ratings={})
                interview.place = ""
                interview.save(update_fields=["place"])
            Offer.objects.filter(candidate=found).delete()
            record(
                module=MODULE,
                action="candidate.remove_data",
                entity_type=ENTITY,
                entity_id=found.pk,
                after={"months": months},
            )
            removed += 1
    if removed:
        with transaction.atomic():
            row = type(settings_row).objects.select_for_update().get(pk=settings_row.pk)
            row.removed_total += removed
            row.save(update_fields=["removed_total"])
    return removed
