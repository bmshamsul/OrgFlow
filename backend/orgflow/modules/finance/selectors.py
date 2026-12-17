"""Read queries for Finance. Scope filtering is applied here from the caller's scope set."""

from typing import Any

from django.db.models import BooleanField, Exists, ExpressionWrapper, OuterRef, Q, QuerySet, Sum

from orgflow.modules.finance.models import (
    Advance,
    Budget,
    BudgetLine,
    BudgetRevision,
    ExpenseCategory,
    ExpenseClaim,
    ExpenseItem,
    Reimbursement,
)


def categories(*, include_inactive: bool) -> QuerySet[ExpenseCategory]:
    found = ExpenseCategory.objects.annotate(
        used_by_item=Exists(ExpenseItem.objects.filter(category_id=OuterRef("pk"))),
        used_by_line=Exists(BudgetLine.objects.filter(category_id=OuterRef("pk"))),
        used_by_revision=Exists(BudgetRevision.objects.filter(category_id=OuterRef("pk"))),
    ).annotate(
        in_use_flag=ExpressionWrapper(
            Q(used_by_item=True) | Q(used_by_line=True) | Q(used_by_revision=True),
            output_field=BooleanField(),
        )
    )
    return found if include_inactive else found.filter(is_active=True)


def claims() -> QuerySet[ExpenseClaim]:
    return ExpenseClaim.objects.select_related(
        "employee", "employee__department", "employee__branch", "department", "branch"
    ).prefetch_related("items__category")


def scoped_claims(queryset: QuerySet[ExpenseClaim], scope: Any) -> QuerySet[ExpenseClaim]:
    """Submitted claims (never drafts) of the people the scope reaches."""
    queryset = queryset.exclude(status=ExpenseClaim.Status.DRAFT)
    return queryset if scope.all else queryset.filter(scope.employee_q("employee__"))


def advances() -> QuerySet[Advance]:
    return (
        Advance.objects.select_related(
            "employee", "employee__department", "employee__branch", "department", "branch"
        )
        .annotate(repaid=Sum("repayments__amount"))
        .order_by("-created_at", "-id")
    )


def scoped_advances(queryset: QuerySet[Advance], scope: Any) -> QuerySet[Advance]:
    return queryset if scope.all else queryset.filter(scope.employee_q("employee__"))


def budgets() -> QuerySet[Budget]:
    return Budget.objects.select_related("department", "owner").prefetch_related("lines__category")


def scoped_budgets(queryset: QuerySet[Budget], scope: Any) -> QuerySet[Budget]:
    """Budgets belong to departments: a scope reaches them through its departments (a branch or
    a team scope reaches none)."""
    if scope.all:
        return queryset
    return queryset.filter(department_id__in=list(scope.department_ids))


def reimbursements() -> QuerySet[Reimbursement]:
    return Reimbursement.objects.prefetch_related(
        "lines__claim__employee", "lines__claim__employee__department"
    )
