"""Finance's part of the department report: the month's expenses and budget use."""

from decimal import Decimal

from django.db.models import Count, Sum

from orgflow.modules.finance import budgets as budget_rules
from orgflow.modules.finance.models import Budget, ExpenseClaim, ExpenseItem
from orgflow.modules.modules.interface import DepartmentContext, Figure, Section, current
from orgflow.modules.organization.interface import get_organization

ZERO = Decimal("0.00")


def _budgets_visible(ctx: DepartmentContext) -> bool:
    """Budgets follow the Budgets feature and Finance's own reach rule: a department is a budget's
    owner, so only a viewer whose scope names the department (or everything) sees its budget. A
    branch scope reaches people of a department, not its budget."""
    if not current().state.is_feature_enabled("finance.budgets"):
        return False
    return bool(ctx.reach.all or ctx.department_id in ctx.reach.department_ids)


def _budgets(ctx: DepartmentContext) -> list[Budget]:
    # A budget belongs to one department: each must be inside the viewer's own reach, so a target
    # without sub-departments never shows the budgets of the departments below.
    ids = set(ctx.department_ids)
    if not ctx.reach.all:
        ids &= set(ctx.reach.department_ids)
    return list(
        Budget.objects.filter(
            department_id__in=ids,
            status=Budget.Status.ACTIVE,
            start_date__lte=ctx.end,
            end_date__gte=ctx.start,
        ).prefetch_related("lines__category")
    )


def provider(ctx: DepartmentContext) -> Section:
    try:
        currency = get_organization().base_currency
    except Exception:
        currency = ""
    items = ExpenseItem.objects.filter(
        ctx.reach.employee_q("claim__employee__"),
        claim__department_id__in=ctx.department_ids,
        date__gte=ctx.start,
        date__lte=ctx.end,
    )
    approved = items.filter(claim__status__in=budget_rules.SPENT_STATUSES).aggregate(
        total=Sum("amount")
    )["total"]
    waiting = items.filter(claim__status=ExpenseClaim.Status.SUBMITTED).aggregate(
        claims=Count("claim", distinct=True), total=Sum("amount")
    )
    budgets = _budgets(ctx) if _budgets_visible(ctx) else None
    used = budget_rules.utilization_many(budgets or [])
    allocated = sum((u["allocated"] for u in used.values()), ZERO)
    spent = sum((u["spent"] for u in used.values()), ZERO)
    figures = [
        Figure("expenses", "Approved expenses", approved or ZERO, "money", currency),
        Figure("waiting_claims", "Claims waiting for approval", waiting["claims"] or 0),
        Figure("waiting_amount", "Amount waiting", waiting["total"] or ZERO, "money", currency),
    ]
    if budgets:
        figures += [
            Figure("budget", "Budget", allocated, "money", currency),
            Figure("budget_spent", "Budget spent", spent, "money", currency),
            Figure(
                "budget_percent", "Budget used", budget_rules.percent(spent, allocated), "percent"
            ),
        ]
    return Section(
        module="finance",
        key="finance",
        title="Expenses and budget",
        figures=tuple(figures),
        note=""
        if budgets is None or budgets
        else "No active budget for this department in this month.",
        path="/finance/reports",
    )
