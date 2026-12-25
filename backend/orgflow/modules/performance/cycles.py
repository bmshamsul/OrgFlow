"""Review cycles: HR defines the period, the dates, the competencies and who is included; opening
the cycle creates one review per included employee with the reviewers taken from the reporting
line."""

import datetime as dt
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count

from orgflow.common import clock, inputs
from orgflow.common.errors import NotFound, StateInvalid
from orgflow.modules.accounts.interface import active_users_for_employees
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import (
    Branch,
    Department,
    organization_today,
    subtree_ids,
)
from orgflow.modules.people.interface import employees as active_employees
from orgflow.modules.performance import notices
from orgflow.modules.performance.config import (
    CYCLES,
    DEFAULT_COMPETENCIES,
    MODULE,
    actor_of,
    error,
)
from orgflow.modules.performance.models import Competency, Review, ReviewCycle

MAX_COMPETENCIES = 20
FIELDS = {
    "name",
    "period_start",
    "period_end",
    "self_due",
    "manager_due",
    "signoff_due",
    "skip_level",
    "scope",
    "department_ids",
    "branch_ids",
    "competencies",
}
DUE_FIELDS = {"self_due", "manager_due", "signoff_due"}


def get_cycle(cycle_id: Any, *, lock: bool = False) -> ReviewCycle | None:
    queryset = ReviewCycle.objects.prefetch_related("competencies", "departments", "branches")
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=cycle_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def progress(cycle_ids: list[Any]) -> dict[Any, dict[str, int]]:
    """Reviews per status for each cycle (one query)."""
    out: dict[Any, dict[str, int]] = {pk: {} for pk in cycle_ids}
    rows = (
        Review.objects.filter(cycle_id__in=cycle_ids)
        .values("cycle_id", "status")
        .annotate(n=Count("id"))
    )
    for row in rows:
        out[row["cycle_id"]][row["status"]] = row["n"]
    return out


def _ids(raw: Any, name: str) -> list[Any]:
    if raw in (None, ""):
        return []
    if not isinstance(raw, list) or len(raw) > 200:
        raise error(name, "INVALID", "Give a list of up to 200 identifiers.")
    return [inputs.uuid_of(item, name) for item in raw]


def _competencies(raw: Any) -> list[dict[str, str]]:
    if raw is None:
        return [{"name": n, "description": ""} for n in DEFAULT_COMPETENCIES]
    if not isinstance(raw, list) or not 1 <= len(raw) <= MAX_COMPETENCIES:
        raise error(
            "competencies", "INVALID", f"Give between 1 and {MAX_COMPETENCIES} competencies."
        )
    out: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in raw:
        if isinstance(item, str):
            item = {"name": item}
        if not isinstance(item, Mapping) or set(item) - {"name", "description"}:
            raise error("competencies", "INVALID", "Each competency has a name and a description.")
        name = inputs.line(item, "name", limit=100, required=True, label="A competency name")
        if name.lower() in seen:
            raise error("competencies", "DUPLICATE", f"{name} is listed twice.")
        seen.add(name.lower())
        out.append({"name": name, "description": inputs.line(item, "description", limit=300)})
    return out


def _check_dates(values: Mapping[str, Any]) -> None:
    if values["period_end"] < values["period_start"]:
        raise error("period_end", "DATE_ORDER", "The period ends before it starts.")
    if values["manager_due"] < values["self_due"]:
        raise error(
            "manager_due", "DATE_ORDER", "The manager review is due before the self review."
        )
    sign = values.get("signoff_due")
    if sign is not None and sign < values["manager_due"]:
        raise error("signoff_due", "DATE_ORDER", "The sign-off is due before the manager review.")
    if values.get("skip_level") and sign is None:
        raise error("signoff_due", "REQUIRED", "Give a due date for the sign-off step.")


def _scope_rows(data: Mapping[str, Any], scope: str) -> tuple[list[Any], list[Any]]:
    departments = _ids(data.get("department_ids"), "department_ids")
    branches = _ids(data.get("branch_ids"), "branch_ids")
    if scope == "all":
        if departments or branches:
            raise error("scope", "INVALID", "Choose 'selected' to limit a cycle to some people.")
        return [], []
    if not departments and not branches:
        raise error("scope", "REQUIRED", "Choose at least one department or office.")
    found_d = list(Department.objects.filter(pk__in=departments, is_active=True))
    found_b = list(Branch.objects.filter(pk__in=branches, is_active=True))
    if len(found_d) != len(set(departments)):
        raise error("department_ids", "INVALID", "Choose active departments.")
    if len(found_b) != len(set(branches)):
        raise error("branch_ids", "INVALID", "Choose active offices.")
    return found_d, found_b


def _values(data: Mapping[str, Any], base: ReviewCycle | None) -> dict[str, Any]:
    def pick(name: str, current: Any) -> Any:
        return data[name] if name in data else current

    name = (
        inputs.line(data, "name", limit=150, required=True, label="A cycle name")
        if "name" in data or base is None
        else base.name
    )
    values: dict[str, Any] = {"name": name}
    for field in ("period_start", "period_end", "self_due", "manager_due"):
        if field in data or base is None:
            values[field] = inputs.day(data.get(field), field, required=True)
        else:
            values[field] = getattr(base, field)
    values["signoff_due"] = (
        inputs.day(data.get("signoff_due"), "signoff_due")
        if "signoff_due" in data or base is None
        else base.signoff_due
    )
    values["skip_level"] = inputs.flag(
        data, "skip_level", base.skip_level if base is not None else False
    )
    values["scope"] = inputs.choice(
        data, "scope", ("all", "selected"), pick("scope", base.scope if base else "all") or "all"
    )
    _check_dates(values)
    return values


def snapshot(cycle: ReviewCycle) -> dict[str, Any]:
    return {
        "name": cycle.name,
        "period": f"{cycle.period_start}..{cycle.period_end}",
        "self_due": cycle.self_due.isoformat(),
        "manager_due": cycle.manager_due.isoformat(),
        "skip_level": cycle.skip_level,
        "scope": cycle.scope,
        "status": cycle.status,
    }


@requires_module(MODULE, CYCLES)
@transaction.atomic
def create_cycle(data: Mapping[str, Any], *, user: Any) -> ReviewCycle:
    unknown = set(data) - FIELDS
    if unknown:
        raise error(sorted(unknown)[0], "UNKNOWN", "This field is not accepted.")
    values = _values(data, None)
    departments, branches = _scope_rows(data, values["scope"])
    competencies = _competencies(data.get("competencies"))
    cycle = ReviewCycle.objects.create(created_by=user, **values)
    cycle.departments.set(departments)
    cycle.branches.set(branches)
    _write_competencies(cycle, competencies)
    record(
        module=MODULE,
        action="review_cycle.create",
        entity_type="performance.review_cycle",
        entity_id=cycle.pk,
        actor=actor_of(user),
        after=snapshot(cycle),
    )
    return get_cycle(cycle.pk) or cycle


def _write_competencies(cycle: ReviewCycle, rows: list[dict[str, str]]) -> None:
    cycle.competencies.all().delete()
    Competency.objects.bulk_create(
        [
            Competency(cycle=cycle, name=r["name"], description=r["description"], order=i)
            for i, r in enumerate(rows)
        ]
    )


@requires_module(MODULE, CYCLES)
@transaction.atomic
def update_cycle(cycle_id: Any, data: Mapping[str, Any], *, user: Any) -> ReviewCycle:
    """A draft changes freely; an open cycle only moves its due dates; a closed one is final."""
    cycle = get_cycle(cycle_id, lock=True)
    if cycle is None:
        raise NotFound("Review cycle not found.")
    unknown = set(data) - FIELDS
    if unknown:
        raise error(sorted(unknown)[0], "UNKNOWN", "This field is not accepted.")
    if cycle.status == ReviewCycle.Status.CLOSED:
        raise StateInvalid("A closed cycle cannot be changed.")
    if cycle.status == ReviewCycle.Status.OPEN and set(data) - DUE_FIELDS:
        raise error(
            sorted(set(data) - DUE_FIELDS)[0],
            "LOCKED",
            "Once a cycle is open only its due dates can change.",
        )
    before = snapshot(cycle)
    values = _values(data, cycle)
    if cycle.status == ReviewCycle.Status.DRAFT:
        departments, branches = _scope_rows(
            data if ("department_ids" in data or "branch_ids" in data) else _scope_data(cycle),
            values["scope"],
        )
        cycle.departments.set(departments)
        cycle.branches.set(branches)
        if "competencies" in data:
            _write_competencies(cycle, _competencies(data["competencies"]))
    for field, value in values.items():
        setattr(cycle, field, value)
    cycle.save()
    record(
        module=MODULE,
        action="review_cycle.update",
        entity_type="performance.review_cycle",
        entity_id=cycle.pk,
        actor=actor_of(user),
        before=before,
        after=snapshot(cycle),
    )
    return get_cycle(cycle.pk) or cycle


def _scope_data(cycle: ReviewCycle) -> dict[str, Any]:
    return {
        "department_ids": [str(d.pk) for d in cycle.departments.all()],
        "branch_ids": [str(b.pk) for b in cycle.branches.all()],
    }


@requires_module(MODULE, CYCLES)
@transaction.atomic
def delete_cycle(cycle_id: Any, *, user: Any) -> None:
    cycle = get_cycle(cycle_id, lock=True)
    if cycle is None:
        raise NotFound("Review cycle not found.")
    if cycle.status != ReviewCycle.Status.DRAFT:
        raise StateInvalid("Only a draft cycle can be deleted.")
    record(
        module=MODULE,
        action="review_cycle.delete",
        entity_type="performance.review_cycle",
        entity_id=cycle.pk,
        actor=actor_of(user),
        before=snapshot(cycle),
    )
    cycle.delete()


def _included(cycle: ReviewCycle) -> Any:
    queryset = active_employees()
    if cycle.scope == "selected":
        from django.db.models import Q

        department_ids: set[Any] = set()
        for department in cycle.departments.all():
            department_ids.update(subtree_ids(department.pk))
        queryset = queryset.filter(
            Q(department_id__in=department_ids)
            | Q(branch_id__in=[b.pk for b in cycle.branches.all()])
        )
    return queryset


@requires_module(MODULE, CYCLES)
@transaction.atomic
def open_cycle(cycle_id: Any, *, user: Any) -> tuple[ReviewCycle, int, list[dict[str, Any]]]:
    """Create one review per included active employee who has an account. Returns the cycle, the
    number of reviews made and the people left out (no account)."""
    cycle = get_cycle(cycle_id, lock=True)
    if cycle is None:
        raise NotFound("Review cycle not found.")
    if cycle.status != ReviewCycle.Status.DRAFT:
        raise StateInvalid("Only a draft cycle can be opened.")
    cycle = get_cycle(cycle.pk) or cycle
    if not cycle.competencies.exists():
        raise error("competencies", "REQUIRED", "Add at least one competency before opening.")
    today = organization_today()
    if cycle.self_due < today:
        raise error("self_due", "PAST", "The self review is already due; move the date first.")
    people = list(_included(cycle).select_related("manager", "manager__manager", "department"))
    # A reviewer must be able to sign in: a manager without an account cannot review, so HR is
    # asked to choose someone (the same as for a person with no manager).
    related: set[Any] = set()
    for person in people:
        related.add(person.pk)
        if person.manager_id:
            related.add(person.manager_id)
            if person.manager is not None and person.manager.manager_id:
                related.add(person.manager.manager_id)
    accounts = {u.employee_id: u for u in active_users_for_employees(related)}
    reviews: list[Review] = []
    skipped: list[dict[str, Any]] = []
    for person in people:
        if person.pk not in accounts:
            skipped.append(
                {"employee_id": str(person.pk), "name": person.full_name, "reason": "NO_ACCOUNT"}
            )
            continue
        manager = _usable(person.manager, accounts)
        signoff = None
        if cycle.skip_level and manager is not None:
            signoff = _usable(manager.manager, accounts)
        reviews.append(
            Review(
                cycle=cycle,
                employee=person,
                employee_name=person.full_name,
                job_title=person.job_title,
                department_name=person.department.name if person.department_id else "",
                manager=manager,
                signoff_by=signoff,
            )
        )
    Review.objects.bulk_create(reviews)
    cycle.status = ReviewCycle.Status.OPEN
    cycle.opened_at = clock.now()
    cycle.save()
    record(
        module=MODULE,
        action="review_cycle.open",
        entity_type="performance.review_cycle",
        entity_id=cycle.pk,
        actor=actor_of(user),
        after={**snapshot(cycle), "reviews": len(reviews), "skipped": len(skipped)},
    )
    by_id = {p.pk: p for p in people}
    for review in reviews:
        review.employee = by_id[review.employee_id]
        notices.tell(
            [accounts[review.employee_id].pk],
            review,
            kind="performance.review_opened",
            title=f"Your self review for {cycle.name} is open",
            body=f"Please finish it by {cycle.self_due.isoformat()}.",
        )
        if review.manager_id is None:
            notices.tell(
                notices.hr_of(review),
                review,
                kind="performance.reviewer_needed",
                title=f"Choose a reviewer for {review.employee_name}",
                body=f"{review.employee_name} has no line manager in {cycle.name}.",
            )
    return cycle, len(reviews), skipped


@requires_module(MODULE, CYCLES)
@transaction.atomic
def close_cycle(cycle_id: Any, *, user: Any) -> ReviewCycle:
    cycle = get_cycle(cycle_id, lock=True)
    if cycle is None:
        raise NotFound("Review cycle not found.")
    if cycle.status != ReviewCycle.Status.OPEN:
        raise StateInvalid("Only an open cycle can be closed.")
    cycle.status = ReviewCycle.Status.CLOSED
    cycle.closed_at = clock.now()
    cycle.save()
    record(
        module=MODULE,
        action="review_cycle.close",
        entity_type="performance.review_cycle",
        entity_id=cycle.pk,
        actor=actor_of(user),
        after=snapshot(cycle),
    )
    return get_cycle(cycle.pk) or cycle


def _usable(person: Any, accounts: dict[Any, Any]) -> Any:
    """The person when they are active and can sign in, else ``None``."""
    if person is not None and person.status == "active" and person.pk in accounts:
        return person
    return None


def due_of(cycle: ReviewCycle, status: str) -> dt.date | None:
    if status == Review.Status.SELF_REVIEW:
        return cycle.self_due
    if status == Review.Status.MANAGER_REVIEW:
        return cycle.manager_due
    if status == Review.Status.SIGNOFF:
        return cycle.signoff_due or cycle.manager_due
    return None
