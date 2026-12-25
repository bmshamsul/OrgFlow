"""Offers and hiring. Marking a candidate hired creates the employee record from what is already
known (name, contact, department, office, job title, joining date from the offer), starts HR
onboarding when HR is on and links candidate and employee. It refuses when an employee with the
same email exists and offers to link that record instead."""

from collections.abc import Mapping
from typing import Any

from django.db import transaction

from orgflow.common import inputs
from orgflow.common.errors import Conflict, NotFound, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import current, requires_module
from orgflow.modules.people.interface import create_employee, employee_by_email
from orgflow.modules.people.interface import employee as find_employee
from orgflow.modules.recruitment import candidates as cand
from orgflow.modules.recruitment import config
from orgflow.modules.recruitment.config import CANDIDATES, MODULE, actor_of, error
from orgflow.modules.recruitment.models import Candidate, Offer

SENSITIVE = ("salary", "currency", "notes")
ENTITY = "recruitment.offer"


def _open_candidate(candidate_id: Any) -> Candidate:
    found = cand.get_candidate(candidate_id, lock=True)
    if found is None:
        raise NotFound("Candidate not found.")
    if found.anonymized_at is not None or found.closed_at is not None:
        raise StateInvalid("This candidate is no longer in the process.")
    if found.employee_id is not None or found.stage.kind == "hired":
        raise StateInvalid("This candidate was already hired.")
    return found


@requires_module(MODULE, CANDIDATES)
@transaction.atomic
def set_offer(candidate_id: Any, data: Mapping[str, Any], *, user: Any) -> Offer:
    found = _open_candidate(candidate_id)
    offer = Offer.objects.select_for_update().filter(candidate=found).first()
    created = offer is None
    if offer is None:
        offer = Offer(candidate=found)
    before = {} if created else {"status": offer.status}
    if "salary" in data:
        offer.salary = config.money(data.get("salary"), "salary")
    if "currency" in data:
        offer.currency = config.currency_of(data.get("currency"))
    if "start_date" in data:
        start = inputs.day(data.get("start_date"), "start_date")
        if start is not None and start < config.today():
            raise ValidationFailed(
                details=[error("start_date", "INVALID", "The start date is in the past.")]
            )
        offer.start_date = start
    if "notes" in data:
        offer.notes = inputs.block(data, "notes", limit=2000)
    if "status" in data:
        if data["status"] not in ("draft", "extended", "declined"):
            raise ValidationFailed(
                details=[error("status", "INVALID", "Choose draft, extended or declined.")]
            )
        offer.status = data["status"]
    offer.save()
    record(
        module=MODULE,
        action="offer.create" if created else "offer.update",
        entity_type=ENTITY,
        entity_id=offer.pk,
        actor=actor_of(user),
        before=before or None,
        after={
            "candidate": str(found.pk),
            "status": offer.status,
            "salary": offer.salary,
            "currency": offer.currency,
            "notes": offer.notes,
            "start_date": offer.start_date,
        },
        sensitive_fields=SENSITIVE,
    )
    return offer


def _split_name(full: str) -> tuple[str, str]:
    first, _, rest = full.strip().partition(" ")
    return first, rest.strip()


@requires_module(MODULE, CANDIDATES)
@transaction.atomic
def hire(candidate_id: Any, data: Mapping[str, Any], *, user: Any) -> tuple[Candidate, Any, bool]:
    """Returns ``(candidate, employee, created)``: ``created`` is False when an existing employee
    record was linked."""
    found = _open_candidate(candidate_id)
    offer = Offer.objects.select_for_update().filter(candidate=found).first()
    if offer is None or offer.start_date is None or offer.status == Offer.Status.DECLINED:
        raise ValidationFailed(
            details=[
                error(
                    "",
                    "OFFER_REQUIRED",
                    "Make an offer with a start date first (a declined offer cannot be used).",
                )
            ]
        )
    opening = found.opening
    existing = employee_by_email(found.email)
    link_id = data.get("link_employee_id")
    created = True
    if existing is not None:
        if str(link_id or "") != str(existing.pk):
            raise Conflict(
                f"An employee with this email already exists: {existing.full_name} "
                f"({existing.employee_code}). Link that record instead of creating a new one.",
                details=[
                    {
                        "field": "link_employee_id",
                        "code": "EMPLOYEE_EXISTS",
                        "message": str(existing.pk),
                    }
                ],
            )
        employee = existing
        created = False
    elif link_id:
        linked = find_employee(link_id)
        if linked is None:
            raise ValidationFailed(
                details=[error("link_employee_id", "NOT_FOUND", "Employee not found.")]
            )
        employee = linked
        created = False
    else:
        branch_id = data.get("branch_id") or opening.branch_id
        if not branch_id:
            raise ValidationFailed(
                details=[
                    error("branch_id", "REQUIRED", "Choose the office the person will work in.")
                ]
            )
        manager_id = data.get("manager_id") or opening.hiring_manager_id
        manager = find_employee(manager_id) if manager_id else None
        first, last = _split_name(found.name)
        payload: dict[str, Any] = {
            "first_name": first,
            "last_name": last,
            "job_title": opening.title,
            "personal_email": found.email,
            "personal_phone": found.phone,
            "department_id": opening.department_id,
            "branch_id": branch_id,
            "joined_on": offer.start_date.isoformat(),
        }
        if manager is not None:
            payload["manager_id"] = manager.pk
        employee = create_employee(payload, actor=actor_of(user))
    hired_stage = opening.stages.filter(kind="hired").order_by("order").first()
    if hired_stage is None:
        raise StateInvalid("The pipeline has no Hired stage.")
    was = found.stage
    found.stage = hired_stage
    found.employee_id = employee.pk
    found.closed_at = None
    found.save()
    cand._history(found, to=hired_stage.name, was=was.name, by=user, note="Hired")
    offer.status = Offer.Status.ACCEPTED
    offer.save(update_fields=["status"])
    onboarding = False
    if created and current().state.is_module_enabled("hr"):
        from orgflow.modules.hr.interface import ensure_onboarding

        onboarding = ensure_onboarding(employee.pk, actor=actor_of(user)) is not None
    record(
        module=MODULE,
        action="candidate.hire",
        entity_type=cand.ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        before={"stage": was.name},
        after={
            "stage": hired_stage.name,
            "employee": str(employee.pk),
            "employee_created": created,
            "onboarding_started": onboarding,
        },
    )
    return found, employee, created
