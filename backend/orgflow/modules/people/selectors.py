"""Read queries for the employee directory. Inactive employees are excluded unless asked for.
Authorization scope filtering is applied by the API layer from P1-F."""

import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import connection
from django.db.models import Q, QuerySet

from orgflow.modules.organization.interface import subtree_ids
from orgflow.modules.people.models import Employee

MAX_DEPTH = 1000
_REPORTS = """
    WITH RECURSIVE subtree(id, depth) AS (
        SELECT e.id, 1 FROM people_employee e
        WHERE e.manager_id = %(manager)s AND (e.status = 'active' OR %(include_inactive)s)
        UNION
        SELECT e.id, s.depth + 1 FROM people_employee e
        JOIN subtree s ON e.manager_id = s.id
        WHERE s.depth < %(max_depth)s AND (e.status = 'active' OR %(include_inactive)s)
    )
    SELECT DISTINCT id FROM subtree
"""


def employees(
    *,
    q: str | None = None,
    department_id: uuid.UUID | None = None,
    include_sub_departments: bool = False,
    branch_id: uuid.UUID | None = None,
    include_inactive: bool = False,
) -> QuerySet[Employee]:
    queryset = Employee.objects.select_related("department", "branch", "manager")
    if not include_inactive:
        queryset = queryset.filter(status=Employee.Status.ACTIVE)
    if department_id is not None:
        if include_sub_departments:
            queryset = queryset.filter(
                department_id__in=subtree_ids(department_id, include_inactive=True)
            )
        else:
            queryset = queryset.filter(department_id=department_id)
    if branch_id is not None:
        queryset = queryset.filter(branch_id=branch_id)
    if q:
        term = q.strip()
        for word in term.split()[:5]:
            queryset = queryset.filter(
                Q(first_name__icontains=word)
                | Q(last_name__icontains=word)
                | Q(employee_code__icontains=word)
                | Q(job_title__icontains=word)
                | Q(work_email__icontains=word)
            )
    return queryset


def employee(employee_id: uuid.UUID | str, *, include_inactive: bool = False) -> Employee | None:
    try:
        return employees(include_inactive=include_inactive).filter(pk=employee_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def direct_reports(manager_id: uuid.UUID, *, include_inactive: bool = False) -> QuerySet[Employee]:
    return employees(include_inactive=include_inactive).filter(manager_id=manager_id)


def reports_of(
    manager_id: uuid.UUID, *, transitive: bool = True, include_inactive: bool = False
) -> list[uuid.UUID]:
    """IDs of the employees who report to ``manager_id``: direct reports, or the whole subtree when
    ``transitive`` (DR-10e). One recursive query; ``UNION`` and a depth limit make it cycle-safe.
    Inactive employees are skipped, and so is the part of the tree below them, unless
    ``include_inactive``."""
    if not transitive:
        return list(
            direct_reports(manager_id, include_inactive=include_inactive).values_list(
                "id", flat=True
            )
        )
    with connection.cursor() as cursor:
        cursor.execute(
            _REPORTS,
            {"manager": manager_id, "max_depth": MAX_DEPTH, "include_inactive": include_inactive},
        )
        return [row[0] for row in cursor.fetchall()]


def manager_chain(employee_id: uuid.UUID) -> list[uuid.UUID]:
    """IDs from the direct manager up to the top of the reporting tree (cycle-safe)."""
    with connection.cursor() as cursor:
        cursor.execute(
            """
            WITH RECURSIVE chain(id, manager_id, depth) AS (
                SELECT id, manager_id, 0 FROM people_employee WHERE id = %s
                UNION
                SELECT e.id, e.manager_id, c.depth + 1 FROM people_employee e
                JOIN chain c ON e.id = c.manager_id WHERE c.depth < %s
            )
            SELECT id FROM chain WHERE depth > 0 ORDER BY depth
            """,
            [employee_id, MAX_DEPTH],
        )
        return [row[0] for row in cursor.fetchall()]
