"""The employee report (RPT-01): headcount, joiners and leavers, grouped by department, branch, job
title and, while HR is on, by employment type.

Everything counts only the employees the caller's ``people.report.view`` scope reaches. A module
that knows more about people (HR) registers a *dimension*; People asks it only while that module and
feature are enabled and never imports it. Joiners and leavers are grouped by where the person works
now. Headcount is the people who are active today.
"""

import csv
import datetime as dt
import io
import uuid
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass
from typing import Any

from django.db.models import Q

from orgflow.common.errors import InvalidFilter
from orgflow.common.tabular import csv_cell
from orgflow.modules.modules.interface import current
from orgflow.modules.organization.interface import subtree_ids
from orgflow.modules.people.models import Employee

# (employee ids, viewer) -> {employee id: (key, label)}, or None when the viewer may not see it.
DimensionProvider = Callable[
    [Collection[uuid.UUID], Any], "Mapping[uuid.UUID, tuple[str, str]] | None"
]
BUILT_IN = (
    ("department", "Department"),
    ("branch", "Branch"),
    ("job_title", "Job title"),
)
NO_VALUE = ("", "Not set")


@dataclass(frozen=True)
class _Dimension:
    key: str
    label: str
    module: str
    feature: str | None
    provider: DimensionProvider


_dimensions: dict[str, _Dimension] = {}


def register_dimension(
    key: str,
    label: str,
    provider: DimensionProvider,
    *,
    module: str,
    feature: str | None = None,
) -> None:
    """Add a way to group (and filter) the employee report; one per key."""
    if module not in current().registry:
        raise ValueError(f"module {module!r} is not registered")
    if key in dict(BUILT_IN):
        raise ValueError(f"dimension {key!r} is built in")
    _dimensions[key] = _Dimension(key, label, module, feature, provider)


def _active_dimensions() -> list[_Dimension]:
    state = current().state
    return [
        d
        for d in sorted(_dimensions.values(), key=lambda d: d.key)
        if state.is_module_enabled(d.module)
        and (d.feature is None or state.is_feature_enabled(d.feature))
    ]


def available_dimensions() -> list[dict[str, str]]:
    return [{"key": k, "label": label} for k, label in BUILT_IN] + [
        {"key": d.key, "label": d.label} for d in _active_dimensions()
    ]


def default_period(today: dt.date) -> tuple[dt.date, dt.date]:
    """Year to date."""
    return today.replace(month=1, day=1), today


def build(
    *,
    reach: Any,
    viewer: Any,
    start: dt.date,
    end: dt.date,
    department_id: uuid.UUID | None = None,
    branch_id: uuid.UUID | None = None,
    job_title: str = "",
    extra: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """The report for the people ``reach`` (the viewer's people.report.view scope) allows.

    ``extra`` filters by a registered dimension: ``{"employment_type": "contract"}``."""
    if end < start:
        raise InvalidFilter(
            details=[{"field": "to", "code": "INVALID", "message": "End is before the start."}]
        )
    active_extra = {d.key: d for d in _active_dimensions()}
    for key in extra or {}:
        if key not in active_extra:
            raise InvalidFilter(
                details=[{"field": key, "code": "INVALID", "message": "Unknown filter."}]
            )
    people = Employee.objects.filter(reach.employee_q())
    if department_id is not None:
        people = people.filter(department_id__in=subtree_ids(department_id, include_inactive=True))
    if branch_id is not None:
        people = people.filter(branch_id=branch_id)
    if job_title:
        people = people.filter(job_title__iexact=job_title)
    people = people.filter(
        Q(status=Employee.Status.ACTIVE)
        | Q(joined_on__gte=start, joined_on__lte=end)
        | Q(left_on__gte=start, left_on__lte=end)
    )
    rows = list(
        people.values_list(
            "id",
            "department_id",
            "department__name",
            "branch_id",
            "branch__name",
            "job_title",
            "status",
            "joined_on",
            "left_on",
        )
    )
    ids = [r[0] for r in rows]
    extra_values: dict[str, Mapping[uuid.UUID, tuple[str, str]] | None] = {}
    for dim in active_extra.values():
        extra_values[dim.key] = dim.provider(ids, viewer) if ids else {}
    for key, wanted in (extra or {}).items():
        values = extra_values.get(key)
        if values is None:
            raise InvalidFilter(
                details=[{"field": key, "code": "INVALID", "message": "Not available to you."}]
            )
        rows = [r for r in rows if values.get(r[0], NO_VALUE)[0] == wanted]

    groups: dict[str, dict[Any, dict[str, Any]]] = {
        "department": {},
        "branch": {},
        "job_title": {},
        **{k: {} for k, v in extra_values.items() if v is not None},
    }
    totals = {"headcount": 0, "joiners": 0, "leavers": 0}
    for eid, dept_id, dept, branch_id_, branch, title, status, joined, left in rows:
        flags = {
            "headcount": status == Employee.Status.ACTIVE,
            "joiners": joined is not None and start <= joined <= end,
            "leavers": left is not None and start <= left <= end,
        }
        places: list[tuple[str, Any, str]] = [
            ("department", dept_id, dept or "No department"),
            ("branch", branch_id_, branch or "No branch"),
            ("job_title", (title or "").lower(), title or "No job title"),
        ]
        for key, found in extra_values.items():
            if found is not None:
                value = found.get(eid, NO_VALUE)
                places.append((key, value[0], value[1]))
        for name, flag in flags.items():
            if flag:
                totals[name] += 1
        for group, ident, label in places:
            slot = groups[group].setdefault(
                ident,
                {
                    "key": str(ident or ""),
                    "label": label,
                    "headcount": 0,
                    "joiners": 0,
                    "leavers": 0,
                },
            )
            for name, flag in flags.items():
                if flag:
                    slot[name] += 1
    ordered = {
        group: sorted(
            (s for s in slots.values() if s["headcount"] or s["joiners"] or s["leavers"]),
            key=lambda s: (-s["headcount"], s["label"].lower()),
        )
        for group, slots in groups.items()
    }
    return {
        "from": start,
        "to": end,
        "totals": totals,
        "dimensions": [d for d in available_dimensions() if d["key"] in groups],
        "groups": ordered,
    }


def to_csv(report: Mapping[str, Any], group: str) -> str:
    """One grouping as a CSV, safe to open in a spreadsheet."""
    label = next((d["label"] for d in report["dimensions"] if d["key"] == group), group)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([label, "Headcount", "Joiners", "Leavers"])
    for row in report["groups"][group]:
        writer.writerow([csv_cell(row["label"]), row["headcount"], row["joiners"], row["leavers"]])
    t = report["totals"]
    writer.writerow(["Total", t["headcount"], t["joiners"], t["leavers"]])
    return buffer.getvalue()


__all__ = [
    "available_dimensions",
    "build",
    "default_period",
    "register_dimension",
    "to_csv",
]
