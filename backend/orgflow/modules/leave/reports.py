"""The leave report (RPT-03): days per department and leave type in a period."""

import csv
import datetime as dt
import io
from decimal import Decimal
from typing import Any

from django.db.models import QuerySet

from orgflow.modules.leave import services
from orgflow.modules.leave.models import LeaveApplication

_DANGEROUS = ("=", "+", "-", "@", "\t", "\r")


def summary(
    queryset: QuerySet[LeaveApplication], start: dt.date, end: dt.date, status: str
) -> dict[str, Any]:
    """Days taken inside ``start``..``end``. An application inside the period counts the days
    stored on it; one that straddles the period counts only its days inside it (counted again).
    ``status`` is approved, pending or all."""
    statuses = {"approved": ["approved"], "pending": ["pending"], "all": ["approved", "pending"]}[
        status
    ]
    rows = queryset.filter(
        status__in=statuses, start_date__lte=end, end_date__gte=start
    ).select_related("employee__department", "leave_type")
    off = services.weekly_off_indexes()
    holidays = services.holiday_dates(start, end)
    grouped: dict[tuple[Any, Any], dict[str, Any]] = {}
    for application in rows:
        if application.start_date >= start and application.end_date <= end:
            # Inside the period: the days the application was approved and reserved with. A later
            # change of holidays or weekly days does not change what was granted.
            days = application.days
        else:
            # Straddles the period: only the days inside it, counted again.
            counts = services.day_counts(
                max(application.start_date, start),
                min(application.end_date, end),
                half_day=application.half_day,
                off=off,
                holidays=holidays,
            )
            days = sum(counts.values(), Decimal("0"))
        if days <= 0:
            continue
        department = application.employee.department
        key = (department.pk if department else None, application.leave_type_id)
        row = grouped.setdefault(
            key,
            {
                "department": {"id": department.pk, "name": department.name}
                if department
                else None,
                "leave_type": {
                    "id": application.leave_type_id,
                    "name": application.leave_type.name,
                    "color": application.leave_type.color,
                },
                "days": Decimal("0"),
                "applications": 0,
            },
        )
        row["days"] += days
        row["applications"] += 1
    result = sorted(
        grouped.values(),
        key=lambda r: ((r["department"] or {}).get("name", ""), r["leave_type"]["name"]),
    )
    for row in result:
        row["days"] = services.q2(row["days"])
    return {
        "from": start,
        "to": end,
        "status": status,
        "rows": result,
        "total_days": services.q2(sum((r["days"] for r in result), Decimal("0"))),
    }


def _cell(value: Any) -> str:
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_DANGEROUS) else text


def to_csv(report: dict[str, Any]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["Department", "Leave type", "Days", "Applications"])
    for row in report["rows"]:
        writer.writerow(
            [
                _cell(row["department"]["name"] if row["department"] else "No department"),
                _cell(row["leave_type"]["name"]),
                row["days"],
                row["applications"],
            ]
        )
    writer.writerow(["Total", "", report["total_days"], ""])
    return buffer.getvalue()
