"""What Leave tells Payroll: unpaid leave days in a month (PO decision: unpaid leave reduces
salary). Payroll never imports Leave; this is registered with the Payroll interface in
``apps.ready`` and asked only while Leave and its applications are enabled."""

import datetime as dt
import uuid
from collections.abc import Collection
from decimal import Decimal

from orgflow.modules.leave import services
from orgflow.modules.leave.models import LeaveApplication


def unpaid_leave_days(
    employee_ids: Collection[uuid.UUID], start: dt.date, end: dt.date
) -> dict[uuid.UUID, Decimal]:
    """Working days of approved unpaid leave that fall inside ``start`` to ``end``, per employee
    (weekly off days and holidays are not counted; a half day is 0.5)."""
    applications = LeaveApplication.objects.filter(
        employee_id__in=list(employee_ids),
        status=LeaveApplication.Status.APPROVED,
        leave_type__paid=False,
        start_date__lte=end,
        end_date__gte=start,
    )
    off = services.weekly_off_indexes()
    holidays = services.holiday_dates(start, end)
    totals: dict[uuid.UUID, Decimal] = {}
    for application in applications:
        counted = services.day_counts(
            max(application.start_date, start),
            min(application.end_date, end),
            half_day=application.half_day,
            off=off,
            holidays=holidays,
        )
        days = sum(counted.values(), Decimal(0))
        if days:
            totals[application.employee_id] = totals.get(application.employee_id, Decimal(0)) + days
    return totals
