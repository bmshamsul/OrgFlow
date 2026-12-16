"""The requisition report (RPT-06): count and amount by type, department, status or month."""

import csv
import datetime as dt
import io
from decimal import Decimal
from typing import Any

from django.db.models import QuerySet

from orgflow.common.tabular import csv_cell
from orgflow.modules.requisitions.models import Requisition

GROUPS = ("type", "department", "status", "month")


def summary(
    queryset: QuerySet[Requisition], start: dt.date, end: dt.date, group: str
) -> dict[str, Any]:
    """Requisitions submitted between ``start`` and ``end`` (both included), grouped."""
    rows = queryset.exclude(status=Requisition.Status.DRAFT).filter(
        submitted_at__date__gte=start, submitted_at__date__lte=end
    )
    grouped: dict[Any, dict[str, Any]] = {}
    key: Any
    label: str
    for item in rows.select_related("requisition_type", "department"):
        if group == "type":
            key, label = item.requisition_type_id, item.requisition_type.name
        elif group == "department":
            key = item.department_id
            label = item.department.name if item.department else "No department"
        elif group == "status":
            key, label = item.status, Requisition.Status(item.status).label
        else:
            key = label = f"{item.submitted_at:%Y-%m}" if item.submitted_at else ""
        row = grouped.setdefault(
            key, {"key": str(key) if key is not None else "", "label": label, "count": 0}
        )
        row["count"] += 1
        row["amount"] = row.get("amount", Decimal("0")) + (item.amount or Decimal("0"))
    result = sorted(grouped.values(), key=lambda r: r["label"])
    for row in result:
        row["amount"] = row.get("amount", Decimal("0")).quantize(Decimal("0.01"))
    return {
        "from": start,
        "to": end,
        "group": group,
        "rows": result,
        "total_count": sum(r["count"] for r in result),
        "total_amount": sum((r["amount"] for r in result), Decimal("0.00")).quantize(
            Decimal("0.01")
        ),
    }


def to_csv(report: dict[str, Any]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([report["group"].capitalize(), "Requisitions", "Estimated amount"])
    for row in report["rows"]:
        writer.writerow([csv_cell(row["label"]), row["count"], row["amount"]])
    writer.writerow(["Total", report["total_count"], report["total_amount"]])
    return buffer.getvalue()
