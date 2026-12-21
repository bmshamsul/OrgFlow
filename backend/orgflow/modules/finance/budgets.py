"""Budgets (FIN-07..09): a budget belongs to one department and a period and holds allocations,
either for one expense category or overall (no category).

Utilization is computed, never stored. *Spent* is the sum of items of approved and reimbursed
claims; *committed* is the sum of items of claims still waiting for approval. An item counts toward
a budget when its claim's department is the budget's department (not its sub-departments) and its
date is in the budget's period. A category line counts items of that category, the overall line
counts every item of the department.
"""

import datetime as dt
import uuid
from collections import defaultdict
from collections.abc import Iterable, Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Sum

from orgflow.common.errors import Conflict, NotFound, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.finance import base
from orgflow.modules.finance.models import (
    Budget,
    BudgetLine,
    BudgetRevision,
    ExpenseCategory,
    ExpenseClaim,
    ExpenseItem,
)
from orgflow.modules.modules.interface import current, requires_module
from orgflow.modules.organization.interface import department as find_department
from orgflow.modules.people.interface import employee as find_employee

SPENT_STATUSES = (ExpenseClaim.Status.APPROVED, ExpenseClaim.Status.REIMBURSED)
COMMITTED_STATUSES = (ExpenseClaim.Status.SUBMITTED,)
THRESHOLDS = (80, 100)
MAX_DAYS = 1100
ZERO = Decimal("0.00")


def get_budget(budget_id: Any) -> Budget | None:
    try:
        return (
            Budget.objects.select_related("department", "owner")
            .prefetch_related("lines__category")
            .filter(pk=budget_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


# --- utilization ------------------------------------------------------------------------------


def percent(part: Decimal, whole: Decimal) -> Decimal | None:
    if whole == 0:
        return None
    return (part * 100 / whole).quantize(Decimal("0.1"))


def state_of(spent: Decimal, allocated: Decimal) -> str:
    """ok | warning (80% or more) | over (100% or more of the allocation spent)."""
    if allocated == 0:
        return "over" if spent > 0 else "ok"
    if spent * 100 >= allocated * THRESHOLDS[1]:
        return "over"
    if spent * 100 >= allocated * THRESHOLDS[0]:
        return "warning"
    return "ok"


def _sums(
    budgets: list[Budget], exclude_claim: Any = None
) -> dict[Any, dict[tuple[Any, Any], list[Decimal]]]:
    """One query for all budgets: per budget, (category id or None) -> [spent, committed]. Keys
    use ``None`` for the overall total."""
    if not budgets:
        return {}
    departments = {b.department_id for b in budgets}
    start = min(b.start_date for b in budgets)
    end = max(b.end_date for b in budgets)
    rows = ExpenseItem.objects.filter(
        claim__status__in=[*SPENT_STATUSES, *COMMITTED_STATUSES],
        claim__department_id__in=departments,
        date__gte=start,
        date__lte=end,
    )
    if exclude_claim is not None:
        rows = rows.exclude(claim_id=exclude_claim)
    found = rows.values("claim__department_id", "category_id", "claim__status", "date").annotate(
        total=Sum("amount")
    )
    by_department: dict[Any, list[dict[str, Any]]] = defaultdict(list)
    for sums_row in found:
        by_department[sums_row["claim__department_id"]].append(dict(sums_row))
    result: dict[Any, dict[tuple[Any, Any], list[Decimal]]] = {}
    for budget in budgets:
        sums: dict[tuple[Any, Any], list[Decimal]] = defaultdict(lambda: [ZERO, ZERO])
        for entry in by_department.get(budget.department_id, []):
            if not budget.start_date <= entry["date"] <= budget.end_date:
                continue
            slot = 0 if entry["claim__status"] in {s.value for s in SPENT_STATUSES} else 1
            for key in ((budget.pk, None), (budget.pk, entry["category_id"])):
                sums[key][slot] += entry["total"]
        result[budget.pk] = sums
    return result


def utilization_many(
    budgets: Iterable[Budget], *, exclude_claim: Any = None
) -> dict[Any, dict[str, Any]]:
    """For each budget: its lines with spent, committed, remaining and percent, and the totals.

    The budget's total allocation is the overall line when there is one, else the sum of its
    category lines (then only items of those categories count)."""
    listed = list(budgets)
    sums = _sums(listed, exclude_claim)
    out: dict[Any, dict[str, Any]] = {}
    for budget in listed:
        mine = sums.get(budget.pk, {})
        lines: list[dict[str, Any]] = []
        for line in budget.lines.all():
            spent, committed = mine.get((budget.pk, line.category_id), [ZERO, ZERO])
            lines.append(
                {
                    "id": line.pk,
                    "category_id": line.category_id,
                    "category_name": line.category.name if line.category else None,
                    "allocated": line.allocated,
                    "spent": spent,
                    "committed": committed,
                    "remaining": line.allocated - spent,
                    "percent": percent(spent, line.allocated),
                    "committed_percent": percent(spent + committed, line.allocated),
                    "state": state_of(spent, line.allocated),
                }
            )
        lines.sort(key=lambda x: (x["category_name"] is not None, x["category_name"] or ""))
        overall = next((x for x in lines if x["category_id"] is None), None)
        if overall is not None:
            allocated, spent, committed = (
                overall["allocated"],
                overall["spent"],
                overall["committed"],
            )
        else:
            allocated = sum((x["allocated"] for x in lines), ZERO)
            spent = sum((x["spent"] for x in lines), ZERO)
            committed = sum((x["committed"] for x in lines), ZERO)
        out[budget.pk] = {
            "lines": lines,
            "allocated": allocated,
            "spent": spent,
            "committed": committed,
            "remaining": allocated - spent,
            "percent": percent(spent, allocated),
            "state": state_of(spent, allocated),
        }
    return out


def claim_warnings(
    department_id: Any, items: Iterable[tuple[dt.date, Any, Decimal]], claim_id: Any = None
) -> list[dict[str, Any]]:
    """Budget lines that the claim's items would take over their allocation (DR-38: shown and
    flagged, never a reason to refuse). ``items`` are (date, category id, amount). Only active
    budgets of the claimant's department count, and only while the budgets feature is on."""
    state = current().state
    if department_id is None or not state.is_feature_enabled(base.BUDGETS):
        return []
    mine = list(items)
    if not mine:
        return []
    first, last = min(i[0] for i in mine), max(i[0] for i in mine)
    budgets = list(
        Budget.objects.filter(
            status=Budget.Status.ACTIVE,
            department_id=department_id,
            start_date__lte=last,
            end_date__gte=first,
        )
        .select_related("department")
        .prefetch_related("lines__category")
    )
    if not budgets:
        return []
    use = utilization_many(budgets, exclude_claim=claim_id)
    warnings: list[dict[str, Any]] = []
    for budget in budgets:
        for line in use[budget.pk]["lines"]:
            extra = sum(
                (
                    amount
                    for when, category, amount in mine
                    if budget.start_date <= when <= budget.end_date
                    and (line["category_id"] is None or line["category_id"] == category)
                ),
                ZERO,
            )
            if extra == 0:
                continue
            projected = line["spent"] + line["committed"] + extra
            if projected > line["allocated"]:
                warnings.append(
                    {
                        "budget_id": str(budget.pk),
                        "budget_name": budget.name,
                        "category_id": str(line["category_id"]) if line["category_id"] else None,
                        "category_name": line["category_name"],
                        "allocated": str(line["allocated"]),
                        "projected": str(projected),
                        "over_by": str(projected - line["allocated"]),
                    }
                )
    return warnings


# --- writing ----------------------------------------------------------------------------------


def _period(data: Mapping[str, Any], *, current_period: tuple[dt.date, dt.date] | None) -> Any:
    """Start and end dates from ``start_date``/``end_date`` or from ``year`` with an optional
    month range."""
    if "start_date" in data or "end_date" in data:
        start = base.date_of(data.get("start_date"), "start_date")
        end = base.date_of(data.get("end_date"), "end_date")
    elif "year" in data:
        year = data["year"]
        if isinstance(year, bool) or not isinstance(year, int) or not 2000 <= year <= 2100:
            raise base.fail("year", "INVALID", "Enter a year between 2000 and 2100.")
        first = data.get("from_month", 1)
        last = data.get("to_month", 12)
        for name, value in (("from_month", first), ("to_month", last)):
            if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 12:
                raise base.fail(name, "INVALID", "Use a month from 1 to 12.")
        if last < first:
            raise base.fail("to_month", "INVALID", "The last month is before the first.")
        start = dt.date(year, first, 1)
        end = (
            dt.date(year + 1, 1, 1) if last == 12 else dt.date(year, last + 1, 1)
        ) - dt.timedelta(days=1)
    elif current_period is not None:
        return current_period
    else:
        raise base.fail("start_date", "REQUIRED", "Give a period: dates, or a year.")
    if end < start:
        raise base.fail("end_date", "INVALID", "The end is before the start.")
    if (end - start).days > MAX_DAYS:
        raise base.fail("end_date", "INVALID", "A budget covers at most three years.")
    return start, end


def _owner(raw: Any) -> Any:
    if raw in (None, ""):
        return None
    found = find_employee(raw)
    if found is None:
        raise base.fail("owner_id", "INVALID", "Choose an active employee.")
    return found.pk


def _category(raw: Any, field_name: str = "category_id") -> ExpenseCategory | None:
    if raw in (None, ""):
        return None
    try:
        found = ExpenseCategory.objects.filter(pk=raw).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise base.fail(field_name, "INVALID", "Choose an expense category.")
    return found


def _line_snapshot(line: BudgetLine) -> dict[str, Any]:
    return {
        "category": line.category.name if line.category else None,
        "allocated": line.allocated,
    }


def _revision(
    budget: Budget,
    category: ExpenseCategory | None,
    previous: Decimal | None,
    new: Decimal | None,
    reason: str,
    user: Any,
) -> None:
    BudgetRevision.objects.create(
        budget=budget,
        category=category,
        previous_amount=previous,
        new_amount=new,
        reason=reason,
        by_id=getattr(user, "pk", None),
    )


def _reason(data: Mapping[str, Any], budget: Budget) -> str:
    """A reason is required once the budget is in use (not a draft)."""
    return base.text(
        data,
        "reason",
        limit=300,
        required=budget.status != Budget.Status.DRAFT,
        label="A reason",
    )


@requires_module(base.MODULE, base.BUDGETS)
@transaction.atomic
def create_budget(data: Mapping[str, Any], *, user: Any) -> Budget:
    name = base.text(data, "name", limit=150, required=True, label="The name")
    try:
        department = find_department(data.get("department_id") or uuid.uuid4())
    except (ValueError, TypeError, DjangoValidationError):
        department = None
    if department is None or not department.is_active:
        raise base.fail("department_id", "INVALID", "Choose an active department.")
    start, end = _period(data, current_period=None)
    owner_id = _owner(data.get("owner_id"))
    raw_lines = data.get("lines", [])
    if not isinstance(raw_lines, list):
        raise base.fail("lines", "INVALID", "Lines must be a list.")
    prepared: list[tuple[ExpenseCategory | None, Decimal]] = []
    seen: set[Any] = set()
    for index, raw in enumerate(raw_lines):
        if not isinstance(raw, Mapping):
            raise base.fail(f"lines.{index}", "INVALID", "Each line is an object.")
        category = _category(raw.get("category_id"), f"lines.{index}.category_id")
        key = category.pk if category else None
        if key in seen:
            raise base.fail(
                f"lines.{index}.category_id", "DUPLICATE", "This category is listed twice."
            )
        seen.add(key)
        allocated = base.money(raw.get("allocated"), f"lines.{index}.allocated", allow_zero=True)
        prepared.append((category, allocated))
    try:
        with transaction.atomic():
            made = Budget.objects.create(
                name=name,
                department_id=department.pk,
                owner_id=owner_id,
                currency=base.currency(),
                start_date=start,
                end_date=end,
                created_by_id=user.pk,
            )
    except IntegrityError:
        raise Conflict("This department already has a budget with this name.") from None
    for category, allocated in prepared:
        BudgetLine.objects.create(budget=made, category=category, allocated=allocated)
        _revision(made, category, None, allocated, "Created", user)
    record(
        module=base.MODULE,
        action="budget.create",
        entity_type="budget",
        entity_id=made.pk,
        actor=base.actor_of(user),
        after={
            "name": made.name,
            "department": str(made.department_id),
            "start_date": start,
            "end_date": end,
            "lines": len(prepared),
        },
    )
    return made


def _locked(budget_id: Any) -> Budget:
    try:
        return Budget.objects.select_for_update().get(pk=budget_id)
    except (Budget.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Budget not found.") from None


@requires_module(base.MODULE, base.BUDGETS)
@transaction.atomic
def update_budget(budget_id: Any, data: Mapping[str, Any], *, user: Any) -> Budget:
    found = _locked(budget_id)
    before = {
        "name": found.name,
        "status": found.status,
        "owner": str(found.owner_id) if found.owner_id else None,
        "start_date": found.start_date,
        "end_date": found.end_date,
    }
    if "name" in data:
        found.name = base.text(data, "name", limit=150, required=True, label="The name")
    if "owner_id" in data:
        found.owner_id = _owner(data["owner_id"])
    if any(k in data for k in ("start_date", "end_date", "year", "from_month", "to_month")):
        if found.status != Budget.Status.DRAFT:
            raise StateInvalid("The period of a budget can only change while it is a draft.")
        found.start_date, found.end_date = _period(
            data, current_period=(found.start_date, found.end_date)
        )
    if "status" in data:
        target = data["status"]
        if target not in Budget.Status.values:
            raise base.fail("status", "INVALID", "Choose draft, active or closed.")
        allowed = {
            Budget.Status.DRAFT: {"active"},
            Budget.Status.ACTIVE: {"closed"},
            Budget.Status.CLOSED: {"active"},
        }[Budget.Status(found.status)]
        if target != found.status:
            if target not in allowed:
                raise StateInvalid(f"A {found.status} budget cannot become {target}.")
            if target == "active" and not found.lines.exists():
                raise StateInvalid("Add at least one allocation before activating the budget.")
            found.status = target
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("This department already has a budget with this name.") from None
    record(
        module=base.MODULE,
        action="budget.update",
        entity_type="budget",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before=before,
        after={
            "name": found.name,
            "status": found.status,
            "owner": str(found.owner_id) if found.owner_id else None,
            "start_date": found.start_date,
            "end_date": found.end_date,
        },
    )
    return found


def _open_for_changes(budget: Budget) -> None:
    if budget.status == Budget.Status.CLOSED:
        raise StateInvalid("A closed budget cannot be changed. Reopen it first.")


@requires_module(base.MODULE, base.BUDGETS)
@transaction.atomic
def add_line(budget_id: Any, data: Mapping[str, Any], *, user: Any) -> BudgetLine:
    found = _locked(budget_id)
    _open_for_changes(found)
    category = _category(data.get("category_id"))
    allocated = base.money(data.get("allocated"), "allocated", allow_zero=True)
    reason = _reason(data, found)
    try:
        with transaction.atomic():
            line = BudgetLine.objects.create(budget=found, category=category, allocated=allocated)
    except IntegrityError:
        raise Conflict("This budget already has an allocation for this category.") from None
    _revision(found, category, None, allocated, reason or "Added", user)
    record(
        module=base.MODULE,
        action="budget_line.add",
        entity_type="budget",
        entity_id=found.pk,
        actor=base.actor_of(user),
        after=_line_snapshot(line),
        context={"reason": reason},
    )
    return line


def _line(budget: Budget, line_id: Any) -> BudgetLine:
    try:
        return (
            BudgetLine.objects.select_for_update(of=("self",))
            .select_related("category")
            .get(pk=line_id, budget=budget)
        )
    except (BudgetLine.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Budget line not found.") from None


@requires_module(base.MODULE, base.BUDGETS)
@transaction.atomic
def revise_line(budget_id: Any, line_id: Any, data: Mapping[str, Any], *, user: Any) -> BudgetLine:
    found = _locked(budget_id)
    _open_for_changes(found)
    line = _line(found, line_id)
    allocated = base.money(data.get("allocated"), "allocated", allow_zero=True)
    reason = _reason(data, found)
    if allocated == line.allocated:
        raise base.fail("allocated", "UNCHANGED", "The allocation is already this amount.")
    previous = line.allocated
    line.allocated = allocated
    line.save()
    _revision(found, line.category, previous, allocated, reason or "Revised", user)
    record(
        module=base.MODULE,
        action="budget_line.revise",
        entity_type="budget",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before={"category": line.category.name if line.category else None, "allocated": previous},
        after=_line_snapshot(line),
        context={"reason": reason},
    )
    return line


@requires_module(base.MODULE, base.BUDGETS)
@transaction.atomic
def remove_line(budget_id: Any, line_id: Any, data: Mapping[str, Any], *, user: Any) -> None:
    found = _locked(budget_id)
    _open_for_changes(found)
    line = _line(found, line_id)
    reason = _reason(data, found)
    if found.status == Budget.Status.ACTIVE and found.lines.count() == 1:
        raise StateInvalid("An active budget keeps at least one allocation.")
    snapshot = _line_snapshot(line)
    _revision(found, line.category, line.allocated, None, reason or "Removed", user)
    line.delete()
    record(
        module=base.MODULE,
        action="budget_line.remove",
        entity_type="budget",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before=snapshot,
        context={"reason": reason},
    )


def validate_budget_link(raw: Any, field_name: str) -> Any:
    """The budget an expense item points at (informational): it must exist and not be closed."""
    if raw in (None, ""):
        return None
    try:
        found = Budget.objects.filter(pk=raw).first()
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None or found.status == Budget.Status.CLOSED:
        raise ValidationFailed(
            details=[base.error(field_name, "INVALID", "Choose a budget that is not closed.")]
        )
    return found.pk
