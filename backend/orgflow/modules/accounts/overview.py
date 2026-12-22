"""Everything one person can do, and where each right comes from (access step 3, 2026-12-22).

Read-only. It lists, for every permission the person holds through an active access level, the
widest reach and each *source*: the level, the scope that level gives and the limits (offices or
departments) of that particular assignment. It also names, in plain words, what a person may do
without any permission: their own records, and what a position in the reporting line allows.
Nothing here is used to enforce access; enforcement is ``authorization.resolve``.
"""

import uuid
from typing import Any

from orgflow.modules.accounts.authorization import SCOPE_LEVEL
from orgflow.modules.accounts.models import User, UserRole
from orgflow.modules.modules.interface import current
from orgflow.modules.people.interface import reports_of


def assignment_limits(assignment: UserRole, scope: str | None = None) -> list[dict[str, Any]]:
    """The departments or branches an assignment is limited to (empty: no limit set, so the
    person's own office or department applies, or everything for ``organization``). With
    ``scope`` only the limits that apply to a grant of that scope."""
    if scope is not None and scope not in ("department", "branch"):
        return []
    out: list[dict[str, Any]] = []
    for target in sorted(assignment.targets.all(), key=lambda t: (t.kind, t.created_at)):
        if scope is not None and target.kind != scope:
            continue
        record = target.department if target.kind == "department" else target.branch
        out.append(
            {
                "kind": target.kind,
                "id": target.department_id or target.branch_id,
                "name": record.name if record is not None else "",
                "include_descendants": target.include_descendants,
            }
        )
    return out


def permissions_overview(user: User) -> list[dict[str, Any]]:
    runtime = current()
    declared: dict[str, tuple[str, str, str, str, bool]] = {}
    for manifest in runtime.registry:
        for spec in manifest.permissions:
            declared[spec.code] = (
                manifest.key,
                manifest.name,
                spec.label or spec.code,
                spec.description,
                spec.sensitive,
            )
    assignments = list(
        UserRole.objects.filter(user=user, role__is_active=True)
        .select_related("role")
        .prefetch_related("role__grants__permission", "targets__department", "targets__branch")
        .order_by("role__name")
    )
    by_code: dict[str, list[dict[str, Any]]] = {}
    for assignment in assignments:
        for grant in assignment.role.grants.all():
            code = grant.permission.code
            if code not in declared:
                continue
            by_code.setdefault(code, []).append(
                {
                    "role_id": assignment.role_id,
                    "role_name": assignment.role.name,
                    "system_key": assignment.role.system_key,
                    "scope": grant.scope,
                    "limits": assignment_limits(assignment, grant.scope),
                }
            )
    rows: list[dict[str, Any]] = []
    for position, manifest in enumerate(runtime.registry):
        for spec_position, spec in enumerate(manifest.permissions):
            sources = by_code.get(spec.code)
            if not sources:
                continue
            sources.sort(key=lambda s: (-SCOPE_LEVEL[s["scope"]], s["role_name"]))
            rows.append(
                {
                    "code": spec.code,
                    "label": spec.label or spec.code,
                    "description": spec.description,
                    "module": manifest.key,
                    "module_label": manifest.name,
                    "sensitive": spec.sensitive,
                    "reach": sources[0]["scope"],
                    "module_enabled": runtime.state.is_module_enabled(manifest.key),
                    "sources": sources,
                    "order": position * 1000 + spec_position,
                }
            )
    return rows


def implicit_rights(user: User) -> list[dict[str, str]]:
    """What the person may do without holding any permission, in plain words."""
    employee = user.employee
    if employee is None or employee.status != "active":
        return []
    state = current().state
    items: list[dict[str, str]] = [
        {
            "key": "own_requests",
            "text": "Sees the requests they have made and can withdraw them.",
        }
    ]
    if state.is_module_enabled("payroll"):
        items.append({"key": "own_payslips", "text": "Reads their own payslips."})
    if state.is_module_enabled("hr"):
        items.append(
            {
                "key": "own_hr",
                "text": "Sees their own HR record, documents and onboarding tasks, "
                "and answers requests from HR.",
            }
        )
    reports: set[uuid.UUID] = set(reports_of(employee.pk))
    if reports:
        items.append(
            {
                "key": "approves_reports",
                "text": "Approves requests of the people who report to them, "
                "when the level before has no one to decide.",
            }
        )
        if state.is_module_enabled("hr"):
            items.append(
                {
                    "key": "notes_reports",
                    "text": "Reads and adds notes about the people below them in the "
                    "reporting line.",
                }
            )
    return items
