"""Read queries for requisitions. Scope filtering is applied by the API layer."""

from typing import Any

from django.db.models import Count, QuerySet

from orgflow.modules.requisitions.models import Requisition, RequisitionType


def requisitions() -> QuerySet[Requisition]:
    return Requisition.objects.select_related(
        "requisition_type",
        "requester",
        "requester__department",
        "requester__branch",
        "department",
        "branch",
    )


def types(*, include_inactive: bool) -> QuerySet[RequisitionType]:
    queryset = RequisitionType.objects.annotate(used=Count("requisitions"))
    return queryset if include_inactive else queryset.filter(is_active=True)


def scoped(queryset: QuerySet[Requisition], scope: Any) -> QuerySet[Requisition]:
    """Submitted requisitions (never drafts) of the people the scope reaches."""
    queryset = queryset.exclude(status=Requisition.Status.DRAFT)
    return queryset if scope.all else queryset.filter(scope.employee_q("requester__"))
