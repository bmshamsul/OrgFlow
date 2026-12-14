"""Read queries for leave. Scope filtering is applied by the API layer."""

import datetime as dt
from typing import Any

from django.db.models import QuerySet

from orgflow.modules.leave.models import Holiday, LeaveApplication, LeaveType


def applications() -> QuerySet[LeaveApplication]:
    return LeaveApplication.objects.select_related(
        "employee", "employee__department", "employee__branch", "leave_type"
    )


def leave_types(*, include_inactive: bool) -> QuerySet[LeaveType]:
    queryset = LeaveType.objects.all()
    return queryset if include_inactive else queryset.filter(is_active=True)


def holidays(year: int | None = None) -> QuerySet[Holiday]:
    queryset = Holiday.objects.all()
    return queryset.filter(date__year=year) if year else queryset


def overlapping(
    queryset: QuerySet[LeaveApplication], start: dt.date | None, end: dt.date | None
) -> QuerySet[LeaveApplication]:
    if start is not None:
        queryset = queryset.filter(end_date__gte=start)
    if end is not None:
        queryset = queryset.filter(start_date__lte=end)
    return queryset


def scoped(queryset: QuerySet[LeaveApplication], scope: Any) -> QuerySet[LeaveApplication]:
    return queryset if scope.all else queryset.filter(scope.employee_q("employee__"))
