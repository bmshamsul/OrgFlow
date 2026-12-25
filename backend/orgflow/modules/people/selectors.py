"""Read queries for the employee directory. Inactive employees are excluded unless asked for.
Authorization scope filtering is applied by the API layer from P1-F."""

import re
import uuid
from dataclasses import dataclass

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import connection
from django.db.models import Count, Q, QuerySet
from django.db.models.functions import Lower

from orgflow.modules.organization.interface import ancestor_ids, branch, department, subtree_ids
from orgflow.modules.people.models import Employee, JobTitle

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
    queryset = Employee.objects.select_related(
        "department", "branch", "manager", "dotted_line_manager"
    )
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


def employee_by_email(email: str) -> Employee | None:
    """The employee (active or not) whose work or personal e-mail address is ``email``, ignoring
    case; ``None`` when nobody has it. Used to refuse a second record for the same person."""
    wanted = (email or "").strip().lower()
    if not wanted:
        return None
    return (
        Employee.objects.filter(Q(work_email__iexact=wanted) | Q(personal_email__iexact=wanted))
        .order_by("created_at")
        .first()
    )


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


_CODE = re.compile(r"^(.*?)(\d+)$")


def next_employee_code() -> str:
    """The next code in the organization's own sequence: the most used prefix, its highest number
    plus one, padded to the same width (E00009 -> E00010). ``E00001`` when there is none yet."""
    counts: dict[str, int] = {}
    best: dict[str, tuple[int, int]] = {}  # prefix -> (highest number, digit width)
    for code in Employee.objects.values_list("employee_code", flat=True):
        match = _CODE.match(code)
        if not match:
            continue
        prefix, digits = match.group(1), match.group(2)
        counts[prefix] = counts.get(prefix, 0) + 1
        number = int(digits)
        if prefix not in best or number > best[prefix][0]:
            best[prefix] = (number, len(digits))
    if not counts:
        return "E00001"
    prefix = max(counts, key=lambda p: (counts[p], best[p][0]))
    number, width = best[prefix]
    return f"{prefix}{number + 1:0{width}d}"


def job_titles(q: str | None = None) -> QuerySet[JobTitle]:
    queryset = JobTitle.objects.all()
    if q:
        queryset = queryset.filter(name__icontains=q.strip())
    return queryset.order_by(Lower("name"))


# --- manager suggestions (hierarchy) -----------------------------------------------------------
# Reasons, in the order a line manager is looked for. The same order is used by every client.
TEAM_MANAGER = "team_manager"  # most of the same department in the same branch report to them
DEPARTMENT_HEAD_HERE = "department_head_here"  # head of the department, in the same branch
BRANCH_HEAD = "branch_head"  # head of the branch
DEPARTMENT_HEAD = "department_head"  # head of the department, in another branch (functional)
PARENT_DEPARTMENT_HEAD = "parent_department_head"  # head of a parent department


@dataclass(frozen=True)
class ManagerSuggestions:
    line: list[tuple[Employee, str]]
    dotted_line: list[tuple[Employee, str]]
    recommended: dict[str, uuid.UUID | None] | None


def manager_suggestions(
    *,
    department_id: uuid.UUID,
    branch_id: uuid.UUID,
    employee_id: uuid.UUID | None = None,
    visible: Q | None = None,
) -> ManagerSuggestions:
    """Who an employee placed in ``department_id`` at ``branch_id`` should report to.

    Line manager, first match wins: the person most of the team (same department and branch)
    reports to; the department head when they work in the same branch; the branch head; the
    department head in another branch; the heads of the parent departments, nearest first.

    Dotted line: when the line manager is outside the department (typically the branch head of a
    branch office), the department head is recommended as the dotted-line manager so the functional
    link to head office is kept. Example: a Chittagong sales manager reports to the Chittagong
    branch head, dotted line to the head-office sales manager.

    Only active employees in ``visible`` (the caller's view scope) are offered; the employee
    themselves and anyone who reports to them (a cycle) never are.
    """
    dept = department(department_id)
    place = branch(branch_id)
    if dept is None or place is None:
        return ManagerSuggestions([], [], None)
    excluded: set[uuid.UUID] = set()
    if employee_id is not None:
        excluded = {employee_id, *reports_of(employee_id)}
    pool = Employee.objects.filter(status=Employee.Status.ACTIVE).exclude(pk__in=excluded)
    if visible is not None:
        pool = pool.filter(visible)

    line: list[tuple[Employee, str]] = []
    seen: set[uuid.UUID] = set()

    def add(person_id: uuid.UUID | None, reason: str) -> None:
        if person_id is None or person_id in seen:
            return
        # Name the role when the person holds one (a team often reports to its branch head).
        if reason == TEAM_MANAGER and person_id == place.head_id:
            reason = BRANCH_HEAD
        elif reason == TEAM_MANAGER and person_id == dept.head_id:
            reason = DEPARTMENT_HEAD_HERE
        person = pool.select_related("department", "branch").filter(pk=person_id).first()
        if person is not None:
            seen.add(person.pk)
            line.append((person, reason))

    team = (
        Employee.objects.filter(
            department_id=department_id,
            branch_id=branch_id,
            status=Employee.Status.ACTIVE,
            manager__isnull=False,
        )
        .exclude(pk__in=excluded)
        .values("manager_id")
        .annotate(n=Count("id"))
        .order_by("-n", "manager_id")
    )
    for row in team[:3]:
        add(row["manager_id"], TEAM_MANAGER)
    head = Employee.objects.filter(pk=dept.head_id).first() if dept.head_id else None
    if head is not None and head.branch_id == branch_id:
        add(head.pk, DEPARTMENT_HEAD_HERE)
    add(place.head_id, BRANCH_HEAD)
    if head is not None:
        add(head.pk, DEPARTMENT_HEAD)
    for parent_id in ancestor_ids(department_id):
        parent = department(parent_id)
        if parent is not None:
            add(parent.head_id, PARENT_DEPARTMENT_HEAD)

    recommended: dict[str, uuid.UUID | None] | None = None
    dotted: list[tuple[Employee, str]] = []
    if line:
        first, _ = line[0]
        dotted_id: uuid.UUID | None = None
        if first.department_id != department_id:
            dotted = [(p, r) for p, r in line[1:] if p.department_id == department_id]
            dotted += [
                (p, r) for p, r in line[1:] if r == PARENT_DEPARTMENT_HEAD and (p, r) not in dotted
            ]
            dotted_id = dotted[0][0].pk if dotted else None
        recommended = {"manager_id": first.pk, "dotted_line_manager_id": dotted_id}
    return ManagerSuggestions(line, dotted, recommended)
