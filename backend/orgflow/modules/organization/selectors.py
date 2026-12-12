"""Read queries. Inactive records are excluded unless ``include_inactive`` is true.

Scope filtering by the caller's authorization arrives with the authorization engine (P1-F)."""

import uuid

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import connection
from django.db.models import QuerySet

from orgflow.modules.organization.models import Branch, Department, Organization


def organization() -> Organization | None:
    return Organization.objects.first()


def departments(*, include_inactive: bool = False) -> QuerySet[Department]:
    queryset = Department.objects.select_related("parent", "head")
    return queryset if include_inactive else queryset.filter(is_active=True)


def department(
    department_id: uuid.UUID | str, *, include_inactive: bool = False
) -> Department | None:
    return departments(include_inactive=include_inactive).filter(pk=department_id).first()


def branches(*, include_inactive: bool = False) -> QuerySet[Branch]:
    return Branch.objects.all() if include_inactive else Branch.objects.filter(is_active=True)


def branch(branch_id: uuid.UUID | str, *, include_inactive: bool = False) -> Branch | None:
    try:
        return branches(include_inactive=include_inactive).filter(pk=branch_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


_SUBTREE = """
    WITH RECURSIVE tree(id, depth) AS (
        SELECT id, 0 FROM organization_department WHERE id = %(root)s
            AND (is_active OR %(include_inactive)s)
        UNION
        SELECT d.id, tree.depth + 1 FROM organization_department d
        JOIN tree ON d.parent_id = tree.id
        WHERE tree.depth < 1000 AND (d.is_active OR %(include_inactive)s)
    )
    SELECT id FROM tree
"""


def subtree_ids(department_id: uuid.UUID, *, include_inactive: bool = False) -> list[uuid.UUID]:
    """The department and all its descendants in one recursive query (DR-10b: sub-departments are
    part of a department range). Cycle-safe through ``UNION`` and a depth limit."""
    with connection.cursor() as cursor:
        cursor.execute(_SUBTREE, {"root": department_id, "include_inactive": include_inactive})
        return [row[0] for row in cursor.fetchall()]
