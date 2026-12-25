"""Job openings: created by hand or from an approved position request, published for the public
careers page, closed. Each opening has its own pipeline (copied from the HR template) and its own
scorecard criteria."""

import secrets
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils.text import slugify

from orgflow.common import clock, inputs
from orgflow.common.errors import Conflict, NotFound, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import branch as find_branch
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.recruitment import config
from orgflow.modules.recruitment.config import MODULE, OPENINGS, actor_of, error
from orgflow.modules.recruitment.models import JobOpening, OpeningStage, PositionRequest

SENSITIVE = ("salary_min", "salary_max", "currency")
FIELDS = (
    "title",
    "department_id",
    "branch_id",
    "headcount",
    "employment_type",
    "description",
    "requirements",
    "location_text",
    "closing_date",
    "show_salary",
    "salary_min",
    "salary_max",
    "currency",
    "owner_id",
    "hiring_manager_id",
    "criteria",
)


def snapshot(o: JobOpening) -> dict[str, Any]:
    return {name: getattr(o, name) for name in (*FIELDS, "status", "slug")}


def get_opening(opening_id: Any, *, lock: bool = False) -> JobOpening | None:
    queryset = JobOpening.objects.select_related("department", "branch", "owner", "hiring_manager")
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=opening_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _locked(opening_id: Any) -> JobOpening:
    found = get_opening(opening_id, lock=True)
    if found is None:
        raise NotFound("Opening not found.")
    return found


def _new_slug(title: str) -> str:
    base = slugify(title)[:60].strip("-") or "opening"
    while True:
        slug = f"{base}-{secrets.token_hex(3)}"
        if not JobOpening.objects.filter(slug=slug).exists():
            return slug


def _department(raw: Any) -> Any:
    try:
        found = find_department(raw) if raw else None
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise ValidationFailed(
            details=[error("department_id", "NOT_FOUND", "Choose an active department.")]
        )
    return found


def _branch(raw: Any) -> Any:
    if raw in (None, ""):
        return None
    try:
        found = find_branch(raw)
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise ValidationFailed(
            details=[error("branch_id", "NOT_FOUND", "Choose an active office.")]
        )
    return found


def clean_criteria(raw: Any) -> list[str]:
    if not isinstance(raw, list) or not 1 <= len(raw) <= 10:
        raise ValidationFailed(
            details=[error("criteria", "INVALID", "List between 1 and 10 scorecard criteria.")]
        )
    out: list[str] = []
    for item in raw:
        if not isinstance(item, str) or not item.strip() or len(item.strip()) > 60:
            raise ValidationFailed(
                details=[error("criteria", "INVALID", "Each criterion is 1 to 60 characters.")]
            )
        if item.strip().lower() in {c.lower() for c in out}:
            raise ValidationFailed(
                details=[error("criteria", "DUPLICATE", "Each criterion must be different.")]
            )
        out.append(item.strip())
    return out


def _clean(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    if creating or "title" in data:
        clean["title"] = inputs.line(data, "title", limit=150, required=True, label="A title")
    if creating or "department_id" in data:
        clean["department_id"] = _department(data.get("department_id")).pk
    if "branch_id" in data:
        found = _branch(data.get("branch_id"))
        clean["branch_id"] = found.pk if found else None
    if "headcount" in data or creating:
        clean["headcount"] = inputs.integer(
            data.get("headcount", 1), "headcount", minimum=1, maximum=500, required=True
        )
    if "employment_type" in data or creating:
        clean["employment_type"] = config.employment_type(data.get("employment_type"))
    for name, limit in (("description", 8000), ("requirements", 8000)):
        if name in data:
            clean[name] = inputs.block(data, name, limit=limit)
    if "location_text" in data:
        clean["location_text"] = inputs.line(data, "location_text", limit=150)
    if "closing_date" in data:
        clean["closing_date"] = inputs.day(data.get("closing_date"), "closing_date")
    if "show_salary" in data:
        clean["show_salary"] = inputs.flag(data, "show_salary", False)
    for name in ("salary_min", "salary_max"):
        if name in data:
            clean[name] = config.money(data.get(name), name)
    if "currency" in data:
        clean["currency"] = config.currency_of(data.get("currency"))
    low, high = clean.get("salary_min"), clean.get("salary_max")
    if low is not None and high is not None and low > high:
        raise ValidationFailed(
            details=[error("salary_max", "INVALID", "The top of the range is below the bottom.")]
        )
    if "owner_id" in data:
        owner = data.get("owner_id")
        clean["owner_id"] = config.uuid_or_none(owner) if owner else None
        if owner and clean["owner_id"] is None:
            raise ValidationFailed(details=[error("owner_id", "INVALID", "Not a valid person.")])
    if "hiring_manager_id" in data:
        manager = data.get("hiring_manager_id")
        if manager:
            found = find_employee(manager) if config.uuid_or_none(manager) else None
            if found is None:
                raise ValidationFailed(
                    details=[error("hiring_manager_id", "NOT_FOUND", "Employee not found.")]
                )
            clean["hiring_manager_id"] = found.pk
        else:
            clean["hiring_manager_id"] = None
    if "criteria" in data:
        clean["criteria"] = clean_criteria(data["criteria"])
    return clean


def _copy_stages(opening: JobOpening) -> None:
    template = config.settings_row().stages or config.DEFAULT_STAGES
    OpeningStage.objects.bulk_create(
        OpeningStage(opening=opening, name=item["name"], kind=item["kind"], order=index)
        for index, item in enumerate(template)
    )


def build(
    clean: Mapping[str, Any], *, user: Any, position_request: PositionRequest | None = None
) -> JobOpening:
    """Insert a draft opening with its pipeline. The caller audits and holds the transaction."""
    values = dict(clean)
    values.setdefault("criteria", list(config.settings_row().criteria or config.DEFAULT_CRITERIA))
    if user is not None and "owner_id" not in values:
        values["owner_id"] = user.pk
    opening = JobOpening.objects.create(
        slug=_new_slug(values["title"]), position_request=position_request, **values
    )
    _copy_stages(opening)
    return opening


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def create_opening(data: Mapping[str, Any], *, user: Any) -> JobOpening:
    opening = build(_clean(data, creating=True), user=user)
    record(
        module=MODULE,
        action="job_opening.create",
        entity_type="recruitment.opening",
        entity_id=opening.pk,
        actor=actor_of(user),
        after=snapshot(opening),
        sensitive_fields=SENSITIVE,
    )
    return opening


def create_from_request(request: PositionRequest, *, by: Any = None) -> JobOpening:
    """The opening an approved position request leads to (a draft for HR to complete)."""
    opening = build(
        {
            "title": request.title,
            "department_id": request.department_id,
            "branch_id": request.branch_id,
            "headcount": request.headcount,
            "employment_type": request.employment_type,
            "salary_min": request.salary_min,
            "salary_max": request.salary_max,
            "currency": request.currency,
            "hiring_manager_id": request.requester_id,
            "description": "",
            "requirements": "",
            "location_text": "",
        },
        user=None,
        position_request=request,
    )
    record(
        module=MODULE,
        action="job_opening.create",
        entity_type="recruitment.opening",
        entity_id=opening.pk,
        actor=actor_of(by),
        after=snapshot(opening),
        context={"position_request": str(request.pk)},
        sensitive_fields=SENSITIVE,
    )
    return opening


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def update_opening(opening_id: Any, data: Mapping[str, Any], *, user: Any) -> JobOpening:
    found = _locked(opening_id)
    if found.status == JobOpening.Status.CLOSED:
        raise StateInvalid("A closed opening cannot be changed. Reopen it first.")
    before = snapshot(found)
    clean = _clean(data, creating=False)
    for name, value in clean.items():
        setattr(found, name, value)
    found.save()
    found = get_opening(found.pk) or found
    record(
        module=MODULE,
        action="job_opening.update",
        entity_type="recruitment.opening",
        entity_id=found.pk,
        actor=actor_of(user),
        before=before,
        after=snapshot(found),
        sensitive_fields=SENSITIVE,
    )
    return found


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def delete_draft(opening_id: Any, *, user: Any) -> None:
    found = _locked(opening_id)
    if found.status != JobOpening.Status.DRAFT or found.candidates.exists():
        raise StateInvalid("Only a draft without candidates can be deleted. Close it instead.")
    pk = found.pk
    before = snapshot(found)
    found.delete()
    record(
        module=MODULE,
        action="job_opening.delete",
        entity_type="recruitment.opening",
        entity_id=pk,
        actor=actor_of(user),
        before=before,
        sensitive_fields=SENSITIVE,
    )


def _change_status(opening_id: Any, to: str, *, user: Any, action: str) -> JobOpening:
    found = _locked(opening_id)
    was = found.status
    if was == to:
        return found
    if to == JobOpening.Status.PUBLISHED:
        if not found.description.strip():
            raise ValidationFailed(
                details=[error("description", "REQUIRED", "Write the description first.")]
            )
        if found.closing_date is not None and found.closing_date < config.today():
            raise ValidationFailed(
                details=[
                    error("closing_date", "INVALID", "The closing date has passed. Change it.")
                ]
            )
        found.published_at = clock.now()
    found.status = to
    found.save(update_fields=["status", "published_at"])
    record(
        module=MODULE,
        action=action,
        entity_type="recruitment.opening",
        entity_id=found.pk,
        actor=actor_of(user),
        before={"status": was},
        after={"status": to},
    )
    return found


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def publish(opening_id: Any, *, user: Any) -> JobOpening:
    return _change_status(
        opening_id, JobOpening.Status.PUBLISHED, user=user, action="job_opening.publish"
    )


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def unpublish(opening_id: Any, *, user: Any) -> JobOpening:
    found = _locked(opening_id)
    if found.status != JobOpening.Status.PUBLISHED:
        raise StateInvalid("Only a published opening can be taken down.")
    return _change_status(
        opening_id, JobOpening.Status.DRAFT, user=user, action="job_opening.unpublish"
    )


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def close(opening_id: Any, *, user: Any) -> JobOpening:
    return _change_status(
        opening_id, JobOpening.Status.CLOSED, user=user, action="job_opening.close"
    )


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def reopen(opening_id: Any, *, user: Any) -> JobOpening:
    found = _locked(opening_id)
    if found.status != JobOpening.Status.CLOSED:
        raise StateInvalid("Only a closed opening can be reopened.")
    return _change_status(
        opening_id, JobOpening.Status.DRAFT, user=user, action="job_opening.reopen"
    )


# --- the pipeline of one opening -----------------------------------------------------------


@requires_module(MODULE, OPENINGS)
@transaction.atomic
def set_stages(opening_id: Any, raw: Any, *, user: Any) -> list[OpeningStage]:
    """Replace the pipeline: ``[{id?, name}]`` in order. An existing stage keeps its kind; a new
    one has the kind ``other``. The applied, hired and rejected stages cannot be left out and a
    stage that still has candidates cannot be removed."""
    found = _locked(opening_id)
    if not isinstance(raw, list) or not 3 <= len(raw) <= 15:
        raise ValidationFailed(
            details=[error("stages", "INVALID", "List between 3 and 15 stages.")]
        )
    current = {str(s.pk): s for s in found.stages.all()}
    keep: dict[str, str] = {}
    names: set[str] = set()
    for item in raw:
        if not isinstance(item, Mapping):
            raise ValidationFailed(details=[error("stages", "INVALID", "Each stage is an object.")])
        name = inputs.line(item, "name", limit=60, required=True, label="A stage name")
        if name.lower() in names:
            raise ValidationFailed(
                details=[error("stages", "DUPLICATE", "Each stage needs a different name.")]
            )
        names.add(name.lower())
        stage_id = str(item.get("id") or "")
        if stage_id:
            if stage_id not in current or stage_id in keep:
                raise ValidationFailed(details=[error("stages", "INVALID", "Unknown stage.")])
            keep[stage_id] = name
    gone = [s for key, s in current.items() if key not in keep]
    for stage in gone:
        if stage.kind in config.REQUIRED_KINDS:
            raise ValidationFailed(
                details=[
                    error("stages", "REQUIRED", f"The “{stage.name}” stage cannot be removed.")
                ]
            )
        if stage.candidates.exists():
            raise Conflict(f"The “{stage.name}” stage still has candidates. Move them first.")
    before = [s.name for s in found.stages.all()]
    for stage in gone:
        stage.delete()
    # Names are unique per opening: park the old ones before reusing a name.
    for stage in found.stages.all():
        stage.name = f"~{stage.pk}"[:60]
        stage.save(update_fields=["name"])
    for index, item in enumerate(raw):
        name = str(item["name"]).strip()
        stage_id = str(item.get("id") or "")
        if stage_id:
            stage = current[stage_id]
            stage.name, stage.order = name, index
            stage.save(update_fields=["name", "order"])
        else:
            OpeningStage.objects.create(opening=found, name=name, kind="other", order=index)
    stages = list(found.stages.all())
    record(
        module=MODULE,
        action="job_opening.stages",
        entity_type="recruitment.opening",
        entity_id=found.pk,
        actor=actor_of(user),
        before={"stages": before},
        after={"stages": [s.name for s in stages]},
    )
    return stages


def stage_of_kind(opening: JobOpening, kind: str) -> OpeningStage:
    stage = opening.stages.filter(kind=kind).order_by("order").first()
    if stage is None:  # cannot happen: the required kinds cannot be removed
        raise StateInvalid("The pipeline has no such stage.")
    return stage


def is_accepting(opening: JobOpening) -> bool:
    """Published and not past its closing date."""
    return opening.status == JobOpening.Status.PUBLISHED and (
        opening.closing_date is None or opening.closing_date >= config.today()
    )
