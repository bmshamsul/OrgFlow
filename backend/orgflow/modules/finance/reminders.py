"""Reminders of Finance (notifications only): overdue advances and budget thresholds.

Each kind keeps its own memory so a repeated run never repeats a message: an advance counts its
reminders and remembers when the last one went (at most four, a week apart); a budget line
remembers the thresholds it was reported at, and forgets one when the line falls below it again
(then a later crossing is reported again).
"""

import datetime as dt
from typing import Any

from django.db import transaction
from django.db.models import Q

from orgflow.common import clock
from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.interface import active_user_for_employee, resolve
from orgflow.modules.finance import advances, base, budgets
from orgflow.modules.finance.models import Advance, Budget, BudgetAlert, BudgetLine
from orgflow.modules.notifications.interface import notify

BATCH = 500


# --- overdue advances -------------------------------------------------------------------------


def remind_overdue_advances() -> int:
    day = base.today()
    now = clock.now()
    base_query = (
        Advance.objects.filter(
            status__in=[s.value for s in advances.OUTSTANDING],
            expected_settlement_on__lt=day,
            reminders_sent__lt=advances.MAX_REMINDERS,
        )
        .filter(
            Q(last_reminded_at__isnull=True) | Q(last_reminded_at__lte=now - advances.REMINDER_GAP)
        )
        .order_by("expected_settlement_on", "id")
    )
    sent = 0
    after: tuple[Any, Any] | None = None
    while True:
        queryset = base_query
        if after is not None:
            queryset = queryset.filter(
                Q(expected_settlement_on__gt=after[0])
                | Q(expected_settlement_on=after[0], id__gt=after[1])
            )
        batch = list(queryset.values_list("id", "expected_settlement_on")[:BATCH])
        if not batch:
            return sent
        after = (batch[-1][1], batch[-1][0])
        for pk, _due in batch:
            sent += _remind_advance(pk, day, now)


def _remind_advance(pk: Any, day: dt.date, now: dt.datetime) -> int:
    with transaction.atomic():
        advance = (
            Advance.objects.select_for_update(skip_locked=True, of=("self",))
            .select_related("employee")
            .filter(pk=pk, status__in=[s.value for s in advances.OUTSTANDING])
            .first()
        )
        if (
            advance is None
            or advance.expected_settlement_on >= day
            or advance.reminders_sent >= advances.MAX_REMINDERS
            or (
                advance.last_reminded_at is not None
                and advance.last_reminded_at > now - advances.REMINDER_GAP
            )
        ):
            return 0
        left = advances.outstanding_of(advance)
        user = active_user_for_employee(advance.employee_id)
        if left <= 0 or user is None:
            return 0
        try:
            created = notify(
                [user],
                source_module=base.MODULE,
                kind="finance.advance_overdue",
                title="An advance is overdue for settlement",
                body=(
                    f"{advance.number}: {left:,.2f} {advance.currency} outstanding, "
                    f"due {advance.expected_settlement_on:%d %b %Y}"
                )[:500],
                link=f"/finance/advances/{advance.pk}",
                subject_type=base.ADVANCE,
                subject_id=advance.pk,
            )
        except (ModuleDisabled, FeatureDisabled):
            return 0  # nothing is sent while notifications are off; the next run tries again
        if not created:
            return 0
        advance.reminders_sent += 1
        advance.last_reminded_at = now
        advance.updated_at = now
        advance.save(update_fields=["reminders_sent", "last_reminded_at"])
        return 1


# --- budget thresholds ------------------------------------------------------------------------


def _owner_user(budget: Budget) -> Any:
    owner_id = budget.owner_id or budget.department.head_id
    return active_user_for_employee(owner_id)


def check_budget_thresholds() -> int:
    """Tell each budget owner once when a line of an active budget reaches 80% and again at 100%
    of its allocation spent (approved and reimbursed claims)."""
    active = list(
        Budget.objects.filter(status=Budget.Status.ACTIVE, start_date__lte=base.today())
        .select_related("department")
        .prefetch_related("lines__category", "lines__alerts")
    )
    if not active:
        return 0
    use = budgets.utilization_many(active)
    sent = 0
    for budget in active:
        lines = {line.pk: line for line in budget.lines.all()}
        for row in use[budget.pk]["lines"]:
            line = lines[row["id"]]
            reached = {t for t in budgets.THRESHOLDS if _reached(row["spent"], row["allocated"], t)}
            known = {a.threshold for a in line.alerts.all()}
            stale = known - reached
            if stale:
                BudgetAlert.objects.filter(line=line, threshold__in=stale).delete()
            fresh = sorted(reached - known)
            # Every threshold now reached is remembered, but the owner hears about the highest
            # only (a jump past 100% is one message, not two).
            for threshold in fresh[:-1]:
                BudgetAlert.objects.get_or_create(line=line, threshold=threshold)
            if fresh:
                sent += _alert(budget, line, row, fresh[-1])
    return sent


def _reached(spent: Any, allocated: Any, threshold: int) -> bool:
    if allocated == 0:
        return bool(spent > 0)
    return bool(spent * 100 >= allocated * threshold)


def _alert(budget: Budget, line: BudgetLine, row: dict[str, Any], threshold: int) -> int:
    user = _owner_user(budget)
    if user is None:
        return 0  # nobody to tell yet; the next run tries again
    over = threshold >= budgets.THRESHOLDS[1]
    what = row["category_name"] or "Overall"
    link = ""
    may_view = resolve(user, "finance.budget.view").contains_department(budget.department_id)
    if may_view:
        link = f"/finance/budgets/{budget.pk}"
    with transaction.atomic():
        _, created = BudgetAlert.objects.get_or_create(line=line, threshold=threshold)
        if not created:
            return 0
        try:
            notify(
                [user],
                source_module=base.MODULE,
                kind="finance.budget_over" if over else "finance.budget_warning",
                title=(
                    "A budget line is over its allocation"
                    if over
                    else f"A budget line reached {threshold}%"
                ),
                # Figures only for an owner who may see budgets (BR-99).
                body=(
                    f"{budget.name}, {what}: {row['spent']:,.2f} of {row['allocated']:,.2f} "
                    f"{budget.currency} spent"
                    if may_view
                    else f"{budget.name}, {what}"
                )[:500],
                link=link,
                subject_type="finance.budget",
                subject_id=budget.pk,
            )
        except (ModuleDisabled, FeatureDisabled):
            transaction.set_rollback(True)
            return 0
    return 1
