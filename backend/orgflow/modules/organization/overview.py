"""The company overview (leadership): builds the context for the providers the enabled modules
registered through ``modules.interface`` and checks the office and department filters.

Organization imports none of those modules. A filter naming an office or department the viewer's
rights do not reach (or that does not exist) answers "not found", like every other report.
"""

import datetime as dt
import uuid
from collections.abc import Mapping
from typing import Any
from urllib.parse import urlencode

from orgflow.common.errors import InvalidFilter, NotFound
from orgflow.modules.accounts.interface import resolve
from orgflow.modules.modules.interface import (
    OVERVIEW_PERIODS,
    OverviewContext,
    build_overview,
    contributing_permissions,
    month_bounds,
    previous_range,
)
from orgflow.modules.organization import department_report
from orgflow.modules.organization.selectors import branches, departments, subtree_ids

LABELS = {
    "month": "This month",
    "quarter": "This quarter",
    "year": "This year",
    "custom": "Chosen dates",
}


def _date(raw: str, name: str) -> dt.date:
    try:
        return dt.date.fromisoformat(raw)
    except ValueError as exc:
        raise InvalidFilter(
            details=[{"field": name, "code": "INVALID", "message": "Use YYYY-MM-DD."}]
        ) from exc


def period_range(
    period: str, today: dt.date, raw_from: str = "", raw_to: str = ""
) -> tuple[str, dt.date, dt.date]:
    """(period key, start, end). ``from`` and ``to`` together choose their own dates."""
    if raw_from or raw_to:
        if not (raw_from and raw_to):
            raise InvalidFilter(
                details=[
                    {
                        "field": "to" if raw_from else "from",
                        "code": "REQUIRED",
                        "message": "Give both dates.",
                    }
                ]
            )
        start, end = _date(raw_from, "from"), _date(raw_to, "to")
        if end < start:
            raise InvalidFilter(
                details=[{"field": "to", "code": "INVALID", "message": "End is before the start."}]
            )
        if (end - start).days > 366 * 5:
            raise InvalidFilter(
                details=[
                    {"field": "to", "code": "INVALID", "message": "Choose at most five years."}
                ]
            )
        return "custom", start, end
    key = period or "month"
    if key not in OVERVIEW_PERIODS:
        raise InvalidFilter(
            details=[
                {"field": "period", "code": "INVALID", "message": "Use month, quarter or year."}
            ]
        )
    if key == "month":
        start, end = month_bounds(today.year, today.month)
    elif key == "quarter":
        first = (today.month - 1) // 3 * 3 + 1
        start = dt.date(today.year, first, 1)
        end = month_bounds(today.year, first + 2)[1]
    else:
        start, end = dt.date(today.year, 1, 1), dt.date(today.year, 12, 31)
    return key, start, end


def _reaches(viewer: Any) -> list[Any]:
    return [resolve(viewer, code) for code in contributing_permissions(viewer)]


def _reachable_branch_ids(reaches: list[Any]) -> set[uuid.UUID] | None:
    """Offices the rights reach (``None`` = all): the named ones plus the offices of the active
    people reached."""
    from orgflow.modules.people.interface import Employee

    if any(r.all for r in reaches):
        return None
    found: set[uuid.UUID] = set()
    for reach in reaches:
        found |= set(reach.branch_ids)
        found |= set(
            Employee.objects.filter(reach.employee_q(), status="active", branch__isnull=False)
            .values_list("branch_id", flat=True)
            .distinct()
        )
    return found


def _reachable_department_ids(reaches: list[Any]) -> set[uuid.UUID] | None:
    if any(r.all for r in reaches):
        return None
    found: set[uuid.UUID] = set()
    for reach in reaches:
        found |= {d.pk for d in department_report.reachable(reach)}
    return found


def _choices(reaches: list[Any]) -> dict[str, Any]:
    """The offices and departments the viewer may filter by (the same reach the filters check)."""
    allowed_branches = _reachable_branch_ids(reaches)
    allowed_departments = _reachable_department_ids(reaches)
    office_rows = branches().order_by("name", "id")
    if allowed_branches is not None:
        office_rows = office_rows.filter(pk__in=allowed_branches)
    department_rows = departments().order_by("name", "id")
    if allowed_departments is not None:
        department_rows = department_rows.filter(pk__in=allowed_departments)
    return {
        "branches": [{"id": b.pk, "name": b.name} for b in office_rows],
        "departments": [
            {"id": d.pk, "name": d.name, "parent_id": d.parent_id} for d in department_rows
        ],
    }


def build(
    viewer: Any,
    query: Mapping[str, str],
    *,
    branch_id: uuid.UUID | None,
    department_id: uuid.UUID | None,
) -> dict[str, Any]:
    today = department_report.today()
    key, start, end = period_range(
        query.get("period", ""), today, query.get("from", ""), query.get("to", "")
    )
    reaches = _reaches(viewer)
    branch = None
    if branch_id is not None:
        allowed = _reachable_branch_ids(reaches)
        branch = branches().filter(pk=branch_id).first()
        if branch is None or (allowed is not None and branch.pk not in allowed):
            raise NotFound("Office not found.")
    department = None
    if department_id is not None:
        allowed_departments = _reachable_department_ids(reaches)
        department = departments().filter(pk=department_id).first()
        if department is None or (
            allowed_departments is not None and department.pk not in allowed_departments
        ):
            raise NotFound("Department not found.")
    pairs = {}
    if branch is not None:
        pairs["branch"] = str(branch.pk)
    if department is not None:
        pairs["department"] = str(department.pk)
    p_start, p_end = previous_range(start, end)
    ctx = OverviewContext(
        viewer=viewer,
        period=key,
        start=start,
        end=end,
        previous_start=p_start,
        previous_end=p_end,
        today=today,
        branch_ids=None if branch is None else frozenset({branch.pk}),
        department_ids=(None if department is None else frozenset(subtree_ids(department.pk))),
        filter_query=urlencode(pairs),
    )
    built = build_overview(ctx)
    return {
        "period": {"key": key, "label": LABELS[key], "from": start, "to": end},
        "previous_period": {"from": p_start, "to": p_end},
        "filters_applied": {
            "branch": None if branch is None else {"id": branch.pk, "name": branch.name},
            "department": (
                None if department is None else {"id": department.pk, "name": department.name}
            ),
        },
        "filter_choices": _choices(reaches),
        **built,
    }
