"""Expense claims (FIN-01..06; working assumptions in phase-5-implementation-plan.md section 2).

* A claim starts as a draft that only its claimant sees. Submitting it gives it the number
  ``EXP-YYYY-NNNNN`` (sequential per organization year, under an advisory lock), stores the
  claimant's department and branch of that day, checks budgets and starts the approval request.
* Items carry a category, a date, an amount and optionally a receipt (a file of purpose
  ``finance.receipt`` linked to the item). A category can require a receipt above an amount.
* Approval runs on the engine (subject ``finance.expense_claim``): chain of command, escalation
  and superiors apply as for every request. A claim above the configured amount also goes to the
  head of the claimant's department (the workflow's "large claims" level).
* A budget that a claim would take over its allocation is flagged on the claim, never blocking it.
* A rejected claim is applied for again as a new claim linked to the old one (BR-65).
"""

import calendar
import datetime as dt
from collections import defaultdict
from collections.abc import Mapping
from decimal import Decimal
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Sum

from orgflow.common import clock
from orgflow.common.errors import NotFound, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import record
from orgflow.modules.files.interface import is_attachable, links_of, links_of_many, retire
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.finance import base, budgets, categories
from orgflow.modules.finance.models import ExpenseCategory, ExpenseClaim, ExpenseItem
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.people.interface import employee as find_employee

MAX_ITEMS = 50
LARGE_CLAIM_LEVEL = "Department head (large claims)"
Status = ExpenseClaim.Status


def get_claim(claim_id: Any) -> ExpenseClaim | None:
    try:
        return (
            ExpenseClaim.objects.select_related(
                "employee", "employee__department", "employee__branch", "department", "branch"
            )
            .prefetch_related("items__category")
            .filter(pk=claim_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def money_text(claim: ExpenseClaim) -> str:
    return f"{claim.total:,.2f} {claim.currency}".strip()


# --- items ------------------------------------------------------------------------------------


def _needs_receipt(category: ExpenseCategory, amount: Decimal) -> bool:
    limit = category.requires_receipt_above
    return limit is not None and amount > limit


def _clean_items(
    raw: Any, existing: Mapping[str, ExpenseItem], user: Any, *, lenient: bool = False
) -> list[dict[str, Any]]:
    """Check an items list. Every problem is reported at once, as ``items.<n>.<field>``.

    ``lenient`` is for items copied from a rejected claim: an inactive category stays (sending
    still refuses it) and a budget link that is closed or gone is dropped, so the claimant is
    never blocked by something they cannot fix."""
    if not isinstance(raw, list):
        raise base.fail("items", "INVALID", "Items must be a list.")
    if len(raw) > MAX_ITEMS:
        raise base.fail("items", "TOO_MANY", f"A claim has at most {MAX_ITEMS} items.")
    errors: list[dict[str, str]] = []
    cleaned: list[dict[str, Any]] = []
    seen: set[str] = set()
    day = base.today()
    wanted = {str(r.get("category_id")) for r in raw if isinstance(r, Mapping)}
    found: dict[str, ExpenseCategory] = {}
    for known in ExpenseCategory.objects.filter(pk__in=[w for w in wanted if _is_uuid(w)]):
        found[str(known.pk)] = known
    for index, row in enumerate(raw):
        prefix = f"items.{index}"
        if not isinstance(row, Mapping):
            errors.append(base.error(prefix, "INVALID", "Each item is an object."))
            continue
        item: dict[str, Any] = {"id": None, "receipt": ("keep",)}
        previous: ExpenseItem | None = None
        if row.get("id") not in (None, ""):
            key = str(row["id"])
            previous = existing.get(key)
            if previous is None or key in seen:
                errors.append(
                    base.error(f"{prefix}.id", "INVALID", "This item is not on the claim.")
                )
                continue
            seen.add(key)
            item["id"] = key
        problems = len(errors)

        def check(action: Any, _prefix: str = prefix, _row: Mapping[str, Any] = row) -> Any:
            try:
                return action(_row)
            except ValidationFailed as exc:
                errors.extend({**d, "field": f"{_prefix}.{d['field']}"} for d in exc.details)
                return None

        item["date"] = check(lambda r: base.date_of(r.get("date"), "date"))
        if item["date"] is not None and item["date"] > day:
            errors.append(base.error(f"{prefix}.date", "INVALID", "The date is in the future."))
        item["description"] = check(
            lambda r: base.text(r, "description", limit=300, required=True, label="A description")
        )
        item["amount"] = check(lambda r: base.money(r.get("amount"), "amount"))
        category = found.get(str(row.get("category_id")))
        if category is None:
            errors.append(base.error(f"{prefix}.category_id", "INVALID", "Choose a category."))
        elif (
            not lenient
            and not category.is_active
            and (previous is None or previous.category_id != category.pk)
        ):
            errors.append(
                base.error(f"{prefix}.category_id", "INACTIVE", "This category is not in use.")
            )
        item["category"] = category
        if "budget_id" in row:
            link = check(lambda r: budgets.validate_budget_link(r["budget_id"], "budget_id"))
            if lenient and link is None and errors and errors[-1]["field"] == f"{prefix}.budget_id":
                errors.pop()
            item["budget_id"] = link
        elif previous is not None:
            item["budget_id"] = previous.budget_id
        else:
            item["budget_id"] = None
        if "receipt_file_id" in row:
            file_id = row["receipt_file_id"]
            if file_id in (None, ""):
                item["receipt"] = ("clear",)
            elif not is_attachable(file_id, user=user, purpose=base.PURPOSE):
                errors.append(
                    base.error(
                        f"{prefix}.receipt_file_id",
                        "RECEIPT_INVALID",
                        "This receipt cannot be used.",
                    )
                )
            else:
                item["receipt"] = ("new", str(file_id))
        if len(errors) == problems:
            cleaned.append(item)
    if errors:
        raise ValidationFailed(details=errors)
    return cleaned


def _is_uuid(value: str) -> bool:
    import uuid

    try:
        uuid.UUID(value)
    except ValueError:
        return False
    return True


def _apply_items(
    claim: ExpenseClaim,
    cleaned: list[dict[str, Any]],
    existing: Mapping[str, ExpenseItem],
    user: Any,
) -> None:
    actor = base.actor_of(user)
    kept = {c["id"] for c in cleaned if c["id"]}
    for key, gone in existing.items():
        if key not in kept:
            for file in links_of(base.ITEM, gone.pk):
                retire(file.pk, owner_type=base.ITEM, owner_id=gone.pk, actor=actor)
            gone.delete()
    total = Decimal("0.00")
    for position, c in enumerate(cleaned):
        fields = {
            "position": position,
            "date": c["date"],
            "category": c["category"],
            "description": c["description"],
            "amount": c["amount"],
            "budget_id": c["budget_id"],
        }
        if c["id"]:
            item = existing[c["id"]]
            for name, value in fields.items():
                setattr(item, name, value)
            item.save()
        else:
            item = ExpenseItem.objects.create(claim=claim, **fields)
        if c["receipt"][0] in ("clear", "new"):
            for file in links_of(base.ITEM, item.pk):
                retire(file.pk, owner_type=base.ITEM, owner_id=item.pk, actor=actor)
        if c["receipt"][0] == "new":
            link_file(
                c["receipt"][1],
                user=user,
                owner_module=base.MODULE,
                owner_type=base.ITEM,
                owner_id=item.pk,
                purpose=base.PURPOSE,
            )
        total += c["amount"]
    claim.total = total
    claim.save(update_fields=["total"])


def _header(data: Mapping[str, Any], *, creating: bool) -> dict[str, Any]:
    clean: dict[str, Any] = {}
    if creating or "title" in data:
        clean["title"] = base.text(data, "title", limit=200, required=True, label="A title")
    if "notes" in data:
        clean["notes"] = base.text(data, "notes", limit=2000)
    return clean


# --- limits and flags -------------------------------------------------------------------------


def _month_end(day: dt.date) -> dt.date:
    return day.replace(day=calendar.monthrange(day.year, day.month)[1])


def limit_warnings(claim: ExpenseClaim, items: list[ExpenseItem]) -> list[dict[str, Any]]:
    """Informational: items that take a category past its daily or monthly limit for this person
    (their other claims that are waiting, approved or reimbursed count too)."""
    limited = {
        i.category_id
        for i in items
        if i.category.daily_limit is not None or i.category.monthly_limit is not None
    }
    if not limited:
        return []
    daily: dict[tuple[Any, dt.date], Decimal] = defaultdict(Decimal)
    monthly: dict[tuple[Any, int, int], Decimal] = defaultdict(Decimal)
    others = (
        ExpenseItem.objects.filter(
            claim__employee_id=claim.employee_id,
            category_id__in=limited,
            date__gte=min(i.date for i in items).replace(day=1),
            date__lte=_month_end(max(i.date for i in items)),
        )
        .exclude(claim_id=claim.pk)
        .exclude(claim__status__in=[Status.DRAFT, Status.REJECTED, Status.CANCELLED])
        .values("category_id", "date")
        .annotate(total=Sum("amount"))
    )
    rows = [(r["category_id"], r["date"], r["total"]) for r in others]
    rows += [(i.category_id, i.date, i.amount) for i in items if i.category_id in limited]
    for category_id, when, amount in rows:
        daily[(category_id, when)] += amount
        monthly[(category_id, when.year, when.month)] += amount
    out: list[dict[str, Any]] = []
    done: set[tuple[Any, ...]] = set()
    for item in items:
        category = item.category
        if category.daily_limit is not None:
            total = daily[(category.pk, item.date)]
            key: tuple[Any, ...] = ("daily", category.pk, item.date)
            if total > category.daily_limit and key not in done:
                done.add(key)
                out.append(
                    {
                        "kind": "daily",
                        "category_id": str(category.pk),
                        "category_name": category.name,
                        "period": item.date.isoformat(),
                        "limit": str(category.daily_limit),
                        "total": str(total),
                    }
                )
        if category.monthly_limit is not None:
            total = monthly[(category.pk, item.date.year, item.date.month)]
            key = ("monthly", category.pk, item.date.year, item.date.month)
            if total > category.monthly_limit and key not in done:
                done.add(key)
                out.append(
                    {
                        "kind": "monthly",
                        "category_id": str(category.pk),
                        "category_name": category.name,
                        "period": f"{item.date:%Y-%m}",
                        "limit": str(category.monthly_limit),
                        "total": str(total),
                    }
                )
    return out


def budget_flags(claim: ExpenseClaim, items: list[ExpenseItem]) -> list[dict[str, Any]]:
    department_id = claim.department_id or claim.employee.department_id
    return budgets.claim_warnings(
        department_id, [(i.date, i.category_id, i.amount) for i in items], claim.pk
    )


# --- drafts -----------------------------------------------------------------------------------


def _locked(claim_id: Any, *, owner: Any = None) -> ExpenseClaim:
    try:
        found = ExpenseClaim.objects.select_for_update().get(pk=claim_id)
    except (ExpenseClaim.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Expense claim not found.") from None
    if owner is not None and found.employee_id != getattr(owner, "employee_id", None):
        raise NotFound("Expense claim not found.")
    return found


def _audit_snapshot(claim: ExpenseClaim) -> dict[str, Any]:
    return {
        "number": claim.number,
        "title": claim.title,
        "total": claim.total,
        "status": claim.status,
        "items": claim.items.count(),
    }


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def create_draft(
    data: Mapping[str, Any],
    *,
    user: Any,
    resubmission_of: ExpenseClaim | None = None,
    copied: bool = False,
) -> ExpenseClaim:
    employee = base.own_employee(user)
    header = _header(data, creating=True)
    made = ExpenseClaim.objects.create(
        employee=employee,
        currency=base.currency(),
        created_by_id=user.pk,
        resubmission_of=resubmission_of,
        **header,
    )
    cleaned = _clean_items(data.get("items", []), {}, user, lenient=copied)
    _apply_items(made, cleaned, {}, user)
    base.record_history(base.CLAIM, made.pk, "draft", by=user)
    record(
        module=base.MODULE,
        action="expense_claim.create",
        entity_type="expense_claim",
        entity_id=made.pk,
        actor=base.actor_of(user),
        after=_audit_snapshot(made),
    )
    return made


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def update_draft(claim_id: Any, data: Mapping[str, Any], *, user: Any) -> ExpenseClaim:
    found = _locked(claim_id, owner=user)
    if found.status != Status.DRAFT:
        raise StateInvalid("Only a draft can be changed.")
    before = _audit_snapshot(found)
    for name, value in _header(data, creating=False).items():
        setattr(found, name, value)
    found.currency = base.currency()
    found.save()
    if "items" in data:
        existing = {str(i.pk): i for i in found.items.select_for_update()}
        _apply_items(found, _clean_items(data["items"], existing, user), existing, user)
    record(
        module=base.MODULE,
        action="expense_claim.update",
        entity_type="expense_claim",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before=before,
        after=_audit_snapshot(found),
    )
    return found


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def delete_draft(claim_id: Any, *, user: Any) -> None:
    found = _locked(claim_id, owner=user)
    if found.status != Status.DRAFT:
        raise StateInvalid("Only a draft can be deleted. Cancel a submitted claim.")
    actor = base.actor_of(user)
    for item in found.items.all():
        for file in links_of(base.ITEM, item.pk):
            retire(file.pk, owner_type=base.ITEM, owner_id=item.pk, actor=actor)
    pk, before = found.pk, _audit_snapshot(found)
    found.items.all().delete()
    found.delete()
    record(
        module=base.MODULE,
        action="expense_claim.delete",
        entity_type="expense_claim",
        entity_id=pk,
        actor=actor,
        before=before,
    )


# --- submitting -------------------------------------------------------------------------------


def _submit_now(
    found: ExpenseClaim, user: Any, *, resubmission_of: ExpenseClaim | None = None
) -> ExpenseClaim:
    from orgflow.modules.approvals.interface import submit

    employee = find_employee(found.employee_id)
    if employee is None:
        raise StateInvalid("The claimant is no longer an active employee.")
    cur = base.currency()
    if not cur:
        raise base.fail("", "NO_CURRENCY", "Set the organization's currency before sending claims.")
    items = list(found.items.select_related("category"))
    if not items:
        raise base.fail("items", "REQUIRED", "Add at least one expense.")
    errors: list[dict[str, str]] = []
    day = base.today()
    receipts = links_of_many(base.ITEM, [i.pk for i in items])
    for index, item in enumerate(items):
        if item.date > day:
            errors.append(
                base.error(f"items.{index}.date", "INVALID", "The date is in the future.")
            )
        if not item.category.is_active:
            errors.append(
                base.error(f"items.{index}.category_id", "INACTIVE", "This category is not in use.")
            )
        if _needs_receipt(item.category, item.amount) and not receipts[str(item.pk)]:
            errors.append(
                base.error(
                    f"items.{index}.receipt_file_id",
                    "RECEIPT_REQUIRED",
                    f"Attach a receipt: {item.category.name} above "
                    f"{item.category.requires_receipt_above:,.2f} needs one.",
                )
            )
    if errors:
        raise ValidationFailed(details=errors)
    found.number = base.next_number("EXP", day.year)
    found.currency = cur
    found.department_id = employee.department_id
    found.branch_id = employee.branch_id
    found.status = Status.SUBMITTED
    found.submitted_at = clock.now()
    warnings = budget_flags(found, items)
    found.over_budget = bool(warnings)
    found.over_budget_detail = warnings
    found.save()
    previous = resubmission_of.approval_request_id if resubmission_of is not None else None
    request = submit(
        base.CLAIM,
        found.pk,
        requested_by=user,
        requester_employee_id=found.employee_id,
        resubmission_of=previous,
    )
    found.approval_request_id = request.pk
    found.save(update_fields=["approval_request_id"])
    base.record_history(base.CLAIM, found.pk, "submitted", by=user, was="draft")
    record(
        module=base.MODULE,
        action="expense_claim.submit",
        entity_type="expense_claim",
        entity_id=found.pk,
        actor=base.actor_of(user),
        after={**_audit_snapshot(found), "over_budget": found.over_budget},
    )
    return found


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def submit_claim(claim_id: Any, *, user: Any) -> ExpenseClaim:
    found = _locked(claim_id, owner=user)
    if found.status != Status.DRAFT:
        raise StateInvalid("Only a draft can be submitted.")
    return _submit_now(found, user, resubmission_of=found.resubmission_of)


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def create_and_submit(data: Mapping[str, Any], *, user: Any) -> ExpenseClaim:
    made = create_draft(data, user=user)
    return _submit_now(_locked(made.pk), user)


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def cancel(claim_id: Any, *, user: Any) -> ExpenseClaim:
    """The claimant withdraws a draft or a claim that waits for approval."""
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    lock_open_request(base.CLAIM, claim_id)  # lock order: request, then claim
    found = _locked(claim_id, owner=user)
    if found.status not in (Status.DRAFT, Status.SUBMITTED):
        raise StateInvalid("This claim can no longer be cancelled.")
    was = found.status
    found.status = Status.CANCELLED
    found.save(update_fields=["status"])
    if was == Status.SUBMITTED:
        cancel_open_request(base.CLAIM, found.pk, actor=base.actor_of(user))
    base.record_history(base.CLAIM, found.pk, "cancelled", by=user, was=was)
    record(
        module=base.MODULE,
        action="expense_claim.cancel",
        entity_type="expense_claim",
        entity_id=found.pk,
        actor=base.actor_of(user),
        before={"status": was},
        after={"status": "cancelled"},
    )
    return found


@requires_module(base.MODULE, base.EXPENSES)
@transaction.atomic
def resubmit(claim_id: Any, data: Mapping[str, Any], *, user: Any) -> ExpenseClaim:
    """Apply again after a rejection (BR-65): a new draft that copies the rejected claim's items
    (receipts are not carried over; the claimant attaches them again), linked to the old claim.
    With ``submit: true`` and complete items it is sent at once."""
    old = _locked(claim_id, owner=user)
    if old.status != Status.REJECTED:
        raise StateInvalid("Only a rejected claim can be applied for again.")
    if old.resubmissions.exists():
        raise StateInvalid("This claim was already applied for again.")
    merged: dict[str, Any] = {"title": old.title, "notes": old.notes}
    merged.update({k: v for k, v in data.items() if k in ("title", "notes", "items")})
    if "items" not in merged:
        merged["items"] = [
            {
                "date": i.date.isoformat(),
                "category_id": str(i.category_id),
                "description": i.description,
                "amount": str(i.amount),
                "budget_id": str(i.budget_id) if i.budget_id else None,
            }
            for i in old.items.all()
        ]
    made = create_draft(merged, user=user, resubmission_of=old, copied="items" not in data)
    if data.get("submit") is True:
        return _submit_now(_locked(made.pk), user, resubmission_of=old)
    return made


# --- approval --------------------------------------------------------------------------------


def adjust_levels(subject_id: str, levels: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The "large claims" level (the department head) applies only to a claim above the amount set
    in Finance settings, and not when the claimant's line manager already is the department head."""
    claim = get_claim(subject_id)
    threshold = categories.get_settings().large_claim_threshold
    large = claim is not None and threshold is not None and claim.total > threshold
    same_person = False
    if claim is not None:
        department = claim.employee.department
        # The level-1 line manager is already above the head when the claimant is the head, and
        # is the head when the line manager is the head: either way the level adds nobody.
        same_person = (
            department is not None
            and department.head_id is not None
            and department.head_id in (claim.employee.manager_id, claim.employee_id)
        )
    return [
        level
        for level in levels
        if level.get("name") != LARGE_CLAIM_LEVEL or (large and not same_person)
    ]


def _users_who_may_pay(claim: ExpenseClaim) -> list[Any]:
    from orgflow.modules.accounts.interface import active_users_holding, resolve

    employee = find_employee(claim.employee_id, include_inactive=True)
    if employee is None:
        return []
    return [
        u.pk
        for u in active_users_holding("finance.reimbursement.manage")
        if resolve(u, "finance.reimbursement.manage").contains_employee(employee)
        and u.employee_id != claim.employee_id
    ]


def _claimant_users(claim: ExpenseClaim) -> list[Any]:
    from orgflow.modules.accounts.interface import active_user_for_employee

    user = active_user_for_employee(claim.employee_id)
    return [user.pk] if user else []


def mark_approved(claim_id: str, request_id: str, *, by: Any = None) -> None:
    found = ExpenseClaim.objects.select_for_update().get(pk=claim_id)
    if found.status != Status.SUBMITTED:
        return
    found.status = Status.APPROVED
    found.approved_at = clock.now()
    items = list(found.items.select_related("category"))
    warnings = budget_flags(found, items)
    found.over_budget = bool(warnings)
    found.over_budget_detail = warnings
    found.save()
    base.record_history(base.CLAIM, found.pk, "approved", by=by, was="submitted")
    record(
        module=base.MODULE,
        action="expense_claim.approve",
        entity_type="expense_claim",
        entity_id=found.pk,
        actor=base.actor_of(by),
        before={"status": "submitted"},
        after={"status": "approved", "over_budget": found.over_budget},
        context={"approval_request": request_id},
    )
    notify(
        _users_who_may_pay(found),
        source_module=base.MODULE,
        kind="finance.claim_to_pay",
        title="An expense claim is approved and waits to be paid",
        body=f"{found.number}: {found.title} ({money_text(found)})"[:500],
        link="/finance/reimbursements",
        subject_type=base.CLAIM,
        subject_id=found.pk,
    )


def mark_rejected(claim_id: str, request_id: str, comment: str, *, by: Any = None) -> None:
    found = ExpenseClaim.objects.select_for_update().get(pk=claim_id)
    if found.status != Status.SUBMITTED:
        return
    found.status = Status.REJECTED
    found.save(update_fields=["status"])
    base.record_history(base.CLAIM, found.pk, "rejected", by=by, was="submitted", note=comment)
    record(
        module=base.MODULE,
        action="expense_claim.reject",
        entity_type="expense_claim",
        entity_id=found.pk,
        actor=base.actor_of(by),
        before={"status": "submitted"},
        after={"status": "rejected"},
        context={"approval_request": request_id},
    )


def mark_cancelled(claim_id: str, request_id: str, *, by: Any = None) -> None:
    """The request was withdrawn through the engine."""
    found = ExpenseClaim.objects.select_for_update().get(pk=claim_id)
    if found.status != Status.SUBMITTED:
        return
    found.status = Status.CANCELLED
    found.save(update_fields=["status"])
    base.record_history(base.CLAIM, found.pk, "cancelled", by=by, was="submitted")
    record(
        module=base.MODULE,
        action="expense_claim.cancel",
        entity_type="expense_claim",
        entity_id=found.pk,
        actor=base.actor_of(by),
        before={"status": "submitted"},
        after={"status": "cancelled"},
        context={"approval_request": request_id},
    )


def tell_claimant(claim: ExpenseClaim, kind: str, title: str) -> None:
    notify(
        _claimant_users(claim),
        source_module=base.MODULE,
        kind=kind,
        title=title,
        body=f"{claim.number}: {claim.title} ({money_text(claim)})"[:500],
        link=f"/finance/expenses/{claim.pk}",
        subject_type=base.CLAIM,
        subject_id=claim.pk,
    )
