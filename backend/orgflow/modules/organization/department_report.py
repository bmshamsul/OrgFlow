"""The department report (RPT-10): one department at a glance, built only from what the enabled
modules offer through ``modules.interface`` (department providers). Organization imports none of
those modules, and a module that is off simply has no section.

The report covers the department and its sub-departments and only the people the viewer's
``organization.report.view`` scope reaches. Figures are totals; a section never lists a person.
"""

import csv
import datetime as dt
import io
from collections.abc import Mapping
from typing import Any
from zoneinfo import ZoneInfo

from orgflow.common import clock
from orgflow.common.errors import InvalidFilter
from orgflow.common.tabular import csv_cell
from orgflow.modules.modules.interface import (
    DepartmentContext,
    Section,
    department_sections,
    month_bounds,
)
from orgflow.modules.organization.models import Department
from orgflow.modules.organization.selectors import departments, subtree_ids
from orgflow.modules.organization.services import get_organization


def today() -> dt.date:
    try:
        zone = ZoneInfo(get_organization().timezone)
    except Exception:
        zone = ZoneInfo("UTC")
    return clock.now().astimezone(zone).date()


def parse_month(raw: str, current: dt.date) -> tuple[int, int]:
    if not raw:
        return current.year, current.month
    try:
        year_text, month_text = raw.split("-")
        year, month = int(year_text), int(month_text)
        dt.date(year, month, 1)
    except ValueError as exc:
        raise InvalidFilter(
            details=[{"field": "month", "code": "INVALID", "message": "Use YYYY-MM."}]
        ) from exc
    return year, month


def _people(reach: Any) -> Any:
    from orgflow.modules.people.interface import Employee

    return Employee.objects.filter(reach.employee_q())


def reachable(reach: Any) -> list[Department]:
    """The active departments the permission reaches: its department range plus every department
    in which it reaches at least one active person (a branch or reports scope)."""
    if reach.all:
        return list(departments().order_by("name", "id"))
    ids = set(reach.department_ids)
    ids |= {
        d
        for d in _people(reach)
        .filter(status="active", department__isnull=False)
        .values_list("department_id", flat=True)
        .distinct()
    }
    return list(departments().filter(pk__in=ids).order_by("name", "id"))


def build(
    department: Department, *, reach: Any, viewer: Any, month: tuple[int, int]
) -> dict[str, Any]:
    start, end = month_bounds(*month)
    tree = subtree_ids(department.pk)
    people = (
        _people(reach).filter(status="active", department_id__in=tree).values_list("id", flat=True)
    )
    ctx = DepartmentContext(
        department_id=department.pk,
        department_ids=frozenset(tree),
        employee_ids=frozenset(people),
        start=start,
        end=end,
        today=today(),
        viewer=viewer,
        reach=reach,
    )
    sections, failed = department_sections(ctx)
    head = department.head
    return {
        "department": {
            "id": department.pk,
            "name": department.name,
            "code": department.code,
            "parent_id": department.parent_id,
            "head": (
                {"id": head.pk, "employee_code": head.employee_code, "full_name": head.full_name}
                if head is not None
                else None
            ),
        },
        "month": start.strftime("%Y-%m"),
        "from": start,
        "to": end,
        "includes_sub_departments": len(tree) > 1,
        "sections": [section_body(s) for s in sections],
        "unavailable": failed,
    }


def section_body(section: Section) -> dict[str, Any]:
    return {
        "module": section.module,
        "key": section.key,
        "title": section.title,
        "note": section.note,
        "path": section.path,
        "figures": [
            {
                "key": f.key,
                "label": f.label,
                "value": None if f.value is None else str(f.value),
                "unit": f.unit,
                "currency": f.currency,
            }
            for f in section.figures
        ],
    }


def to_csv(report: Mapping[str, Any]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["Department", csv_cell(report["department"]["name"]), report["month"]])
    writer.writerow(["Section", "Figure", "Value", "Unit", "Currency"])
    for section in report["sections"]:
        for figure in section["figures"]:
            writer.writerow(
                [
                    csv_cell(section["title"]),
                    csv_cell(figure["label"]),
                    figure["value"] if figure["value"] is not None else "",
                    figure["unit"],
                    figure["currency"],
                ]
            )
    return buffer.getvalue()
