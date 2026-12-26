"""Scope resolution (authorization-model.md sections 2 to 4) and the permission registry sync.

``resolve(user, code)`` returns the ``ScopeSet`` of records the user may touch with one permission:
the union over the user's active assignments of active roles that grant it (DR-10a), with
department ranges including sub-departments (10b), access targets bound to their own assignment
(10c) and transitive ``reports`` (10e). Results are cached on the user object, which lives for one
request, so changes apply on the next request.
"""

import logging
import time
import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Q

from orgflow.modules.accounts.baseline import (
    ADMINISTRATOR_BASELINE,
    ADMINISTRATOR_KEY,
    ADMINISTRATOR_NAME,
    MANAGEMENT_PERMISSIONS,
    OWNER_DESCRIPTION,
    OWNER_KEY,
    OWNER_NAME,
)
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.modules.interface import ModuleRegistry, current
from orgflow.modules.organization.interface import organization as current_organization
from orgflow.modules.organization.interface import subtree_ids
from orgflow.modules.people.interface import reports_of

security_log = logging.getLogger("orgflow.security")
_CACHE = "_orgflow_scope_cache"
_ASSIGNMENTS = "_orgflow_assignments"


@dataclass(frozen=True)
class ScopeSet:
    """Which records a permission reaches. ``all`` absorbs everything else (rule 4)."""

    all: bool = False
    own_user: bool = False
    employee_ids: frozenset[uuid.UUID] = field(default_factory=frozenset)
    department_ids: frozenset[uuid.UUID] = field(default_factory=frozenset)
    branch_ids: frozenset[uuid.UUID] = field(default_factory=frozenset)
    user_id: uuid.UUID | None = None

    @property
    def empty(self) -> bool:
        return not (
            self.all or self.own_user or self.employee_ids or self.department_ids or self.branch_ids
        )

    def employee_q(self, prefix: str = "") -> Q:
        """Predicate for employee records (or records owned by an employee via ``prefix``)."""
        if self.all:
            return Q()
        q = Q(pk__in=[])
        if self.employee_ids:
            q |= Q(**{f"{prefix}id__in" if prefix else "pk__in": self.employee_ids})
        if self.department_ids:
            q |= Q(**{f"{prefix}department_id__in": self.department_ids})
        if self.branch_ids:
            q |= Q(**{f"{prefix}branch_id__in": self.branch_ids})
        return q

    def user_q(self) -> Q:
        """Predicate for user accounts: one's own (``own``) or a linked employee in scope."""
        if self.all:
            return Q()
        q = Q(pk__in=[])
        if self.employee_ids or self.department_ids or self.branch_ids:
            q |= Q(employee__isnull=False) & self.employee_q("employee__")
        if self.own_user and self.user_id is not None:
            q |= Q(pk=self.user_id)
        return q

    def contains_employee(self, employee: Any) -> bool:
        return self.all or (
            employee.pk in self.employee_ids
            or employee.department_id in self.department_ids
            or employee.branch_id in self.branch_ids
        )

    def union(self, other: "ScopeSet") -> "ScopeSet":
        """Everything either set reaches (a screen that accepts two permissions as its key)."""
        return ScopeSet(
            all=self.all or other.all,
            own_user=self.own_user or other.own_user,
            employee_ids=self.employee_ids | other.employee_ids,
            department_ids=self.department_ids | other.department_ids,
            branch_ids=self.branch_ids | other.branch_ids,
            user_id=self.user_id or other.user_id,
        )

    def contains_department(self, department_id: uuid.UUID | None) -> bool:
        return self.all or (department_id is not None and department_id in self.department_ids)

    def contains_branch(self, branch_id: uuid.UUID | None) -> bool:
        return self.all or (branch_id is not None and branch_id in self.branch_ids)

    def as_dict(self) -> dict[str, Any]:
        return {
            "all": self.all,
            "own_account": self.own_user,
            "employee_ids": sorted(str(i) for i in self.employee_ids),
            "department_ids": sorted(str(i) for i in self.department_ids),
            "branch_ids": sorted(str(i) for i in self.branch_ids),
        }


EMPTY = ScopeSet()


@dataclass(frozen=True)
class _Grant:
    scope: str
    assignment_id: uuid.UUID
    target_departments: tuple[tuple[uuid.UUID, bool], ...]
    target_branches: tuple[uuid.UUID, ...]
    # Explicit targets replace the implicit range even when they point at inactive records, which
    # then contribute nothing (authorization-model.md 6).
    has_department_targets: bool
    has_branch_targets: bool


def _grants_by_code(user: User) -> dict[str, list[_Grant]]:
    cached: dict[str, list[_Grant]] | None = getattr(user, _ASSIGNMENTS, None)
    if cached is not None:
        return cached
    assignments = list(
        UserRole.objects.filter(user=user, role__is_active=True)
        .select_related("role")
        .prefetch_related("role__grants__permission", "targets__department", "targets__branch")
    )
    by_code: dict[str, list[_Grant]] = {}
    if _left_employment(user, assignments):
        # A person whose employment ended holds no rights through their levels (F1): the account
        # stays only for the routes that answer to being a person (payslips, final settlement)
        # until it is switched off.
        setattr(user, _ASSIGNMENTS, by_code)
        return by_code
    for assignment in assignments:
        targets = list(assignment.targets.all())
        departments = tuple(
            (t.department.pk, t.include_descendants)
            for t in targets
            if t.kind == "department" and t.department is not None and t.department.is_active
        )
        branches = tuple(
            t.branch.pk
            for t in targets
            if t.kind == "branch" and t.branch is not None and t.branch.is_active
        )
        has_departments = any(t.kind == "department" for t in targets)
        has_branches = any(t.kind == "branch" for t in targets)
        for grant in assignment.role.grants.all():
            if grant.permission.is_registered:
                by_code.setdefault(grant.permission.code, []).append(
                    _Grant(
                        grant.scope,
                        assignment.pk,
                        departments,
                        branches,
                        has_departments,
                        has_branches,
                    )
                )
    setattr(user, _ASSIGNMENTS, by_code)
    return by_code


def _left_employment(user: User, assignments: list[UserRole]) -> bool:
    """True for an account linked to an employee whose employment ended. The built-in Owner and
    Administrator levels are exempt: their last holder cannot be deactivated (BR-25), and
    locking the installation out would be worse."""
    if getattr(user, "employee_id", None) is None:
        return False
    employee = getattr(user, "employee", None)
    if employee is None or employee.status == "active":
        return False
    return not any(a.role.system_key in ("owner", "administrator") for a in assignments)


def _employee(user: User) -> Any:
    employee = getattr(user, "employee", None)
    return employee if employee is not None and employee.status == "active" else None


def _compute(user: User, code: str) -> ScopeSet:
    if not getattr(user, "is_active", False) or not isinstance(user, User):
        return EMPTY
    runtime = current()
    if not runtime.registry.has_permission(code):
        return EMPTY
    module = runtime.registry.permission(code)[0].key
    if not runtime.state.is_module_enabled(module):
        return EMPTY
    scope = _scope_of(user, _grants_by_code(user).get(code, []))
    if code == DIRECTORY_FINDER:
        scope = _limit_directory(user, scope)
    return scope


DIRECTORY_FINDER = "people.directory.view"


def _limit_directory(user: User, scope: ScopeSet) -> ScopeSet:
    """The organization's "who employees can find by name" setting narrows a whole-company
    directory right (the one the Employee level holds) to the person's own office, department, or
    only their manager and reports. A right that is already narrower is left as it is. Every
    directory and search path reads this right through ``resolve``, so the limit holds there."""
    if not scope.all:
        return scope
    organization = current_organization()
    reach = getattr(organization, "directory_reach", "company")
    if reach == "company":
        return scope
    employee = _employee(user)
    own = {employee.pk} if employee is not None else set()
    if reach == "office" and employee is not None and employee.branch_id is not None:
        return ScopeSet(
            own_user=True,
            employee_ids=frozenset(own),
            branch_ids=frozenset({employee.branch_id}),
            user_id=user.pk,
        )
    if reach == "department" and employee is not None and employee.department_id is not None:
        return ScopeSet(
            own_user=True,
            employee_ids=frozenset(own),
            department_ids=frozenset({employee.department_id}),
            user_id=user.pk,
        )
    # "nobody" (and an office or department the person has none of): people they work with.
    if employee is not None:
        own |= set(reports_of(employee.pk))
        if employee.manager_id is not None:
            own.add(employee.manager_id)
    return ScopeSet(own_user=True, employee_ids=frozenset(own), user_id=user.pk)


def _scope_of(user: User, grants: list[_Grant]) -> ScopeSet:
    """The scope a list of grants (all for one permission) gives ``user``."""
    if not grants:
        return EMPTY
    if any(g.scope == "organization" for g in grants):
        return ScopeSet(all=True, user_id=user.pk)
    employee = _employee(user)
    own_user = False
    employees: set[uuid.UUID] = set()
    departments: set[uuid.UUID] = set()
    branches: set[uuid.UUID] = set()
    for grant in grants:
        if grant.scope == "own":
            own_user = True
            if employee is not None:
                employees.add(employee.pk)
        elif grant.scope == "reports" and employee is not None:
            employees.update(reports_of(employee.pk))
        elif grant.scope == "department":
            if grant.has_department_targets:
                for department_id, descendants in grant.target_departments:
                    departments.update(
                        subtree_ids(department_id) if descendants else [department_id]
                    )
            elif employee is not None and employee.department_id is not None:
                departments.update(subtree_ids(employee.department_id))
        elif grant.scope == "branch":
            if grant.has_branch_targets:
                branches.update(grant.target_branches)
            elif employee is not None and employee.branch_id is not None:
                branches.add(employee.branch_id)
    return ScopeSet(
        own_user=own_user,
        employee_ids=frozenset(employees),
        department_ids=frozenset(departments),
        branch_ids=frozenset(branches),
        user_id=user.pk,
    )


def resolve(user: Any, code: str) -> ScopeSet:
    if not isinstance(user, User):
        return EMPTY
    cache: dict[str, ScopeSet] | None = getattr(user, _CACHE, None)
    if cache is None:
        cache = {}
        setattr(user, _CACHE, cache)
    if code not in cache:
        cache[code] = _compute(user, code)
    return cache[code]


def _targets_reach(assignment: UserRole, employee: Any) -> bool:
    """An assignment without targets reaches everyone its grants reach; with targets, the employee
    must be inside one of them (a department, with sub-departments when asked, or a branch)."""
    targets = list(assignment.targets.all())
    if not targets:
        return True
    if employee is None:
        return False
    for target in targets:
        if target.kind == "department" and target.department is not None:
            if not target.department.is_active:
                continue
            if employee.department_id == target.department_id or (
                target.include_descendants
                and target.department_id is not None
                and employee.department_id in subtree_ids(target.department_id)
            ):
                return True
        elif target.kind == "branch" and target.branch is not None and target.branch.is_active:
            if employee.branch_id == target.branch_id:
                return True
    return False


def holders_reaching(role_id: Any, code: str | None, employee: Any) -> list[User]:
    """Active accounts holding the active role ``role_id`` whose assignment reaches ``employee``.

    Used to resolve approvers by role: the holder's assignment must have no access targets or a
    target containing the employee's department or branch, and (when ``code`` is given) the
    role's grant of that permission must reach the employee under its own scope."""
    try:
        assignments = list(
            UserRole.objects.filter(role_id=role_id, role__is_active=True, user__is_active=True)
            .select_related("user", "user__employee")
            .prefetch_related("targets__department", "targets__branch")
            .order_by("user__email")
        )
    except (ValueError, TypeError, DjangoValidationError):
        return []
    found: dict[uuid.UUID, User] = {}
    for assignment in assignments:
        user = assignment.user
        if user.pk in found or not _targets_reach(assignment, employee):
            continue
        if code is not None:
            runtime = current()
            if not runtime.registry.has_permission(code) or not runtime.state.is_module_enabled(
                runtime.registry.permission(code)[0].key
            ):
                continue
            grants = [
                g for g in _grants_by_code(user).get(code, []) if g.assignment_id == assignment.pk
            ]
            scope = _scope_of(user, grants)
            if employee is None:
                if not scope.all:
                    continue
            elif not scope.contains_employee(employee):
                continue
        found[user.pk] = user
    return list(found.values())


SCOPE_LEVEL = {"own": 0, "reports": 1, "department": 2, "branch": 3, "organization": 4}


def responsible_holders(
    code: str,
    employee: Any,
    *,
    view_code: str | None = None,
    exclude: Iterable[Any] = (),
) -> list[uuid.UUID]:
    """The accounts that are *responsible* for ``employee`` under permission ``code``: among the
    active holders whose scope contains the employee, only those whose narrowest granting scope is
    the narrowest level present (own < reports < department < branch < organization). A department
    head is told before the branch manager, and the Owner or any organization-wide holder only when
    nobody narrower holds the permission. The employee themself is never returned.

    ``view_code`` adds a filter: the holder must also reach the employee with that permission (so
    the notification link opens). It is applied before choosing the level. ``exclude`` lists user
    ids never returned (the requester's account). Without an employee only organization-wide
    holders count (permissions that belong to no person, such as managing workflows)."""
    skip = {str(x) for x in exclude}
    runtime = current()
    if not runtime.registry.has_permission(code) or not runtime.state.is_module_enabled(
        runtime.registry.permission(code)[0].key
    ):
        return []
    candidates = list(
        User.objects.filter(
            is_active=True,
            role_assignments__role__is_active=True,
            role_assignments__role__grants__permission__code=code,
        )
        .distinct()
        .select_related("employee")
        .order_by("email")
    )
    levels: dict[uuid.UUID, int] = {}
    for user in candidates:
        if str(user.pk) in skip:
            continue
        if employee is not None and getattr(user, "employee_id", None) == employee.pk:
            continue
        if (
            view_code is not None
            and employee is not None
            and not resolve(user, view_code).contains_employee(employee)
        ):
            continue
        best: int | None = None
        for grant in _grants_by_code(user).get(code, []):
            scope = _scope_of(user, [grant])
            if scope.all if employee is None else scope.contains_employee(employee):
                level = SCOPE_LEVEL.get(grant.scope, 4)
                best = level if best is None else min(best, level)
        if best is not None:
            levels[user.pk] = best
    if not levels:
        return []
    narrowest = min(levels.values())
    return [pk for pk, level in levels.items() if level == narrowest]


def forget(user: User) -> None:
    """Drop the per-request cache (after a change made within the same request)."""
    for name in (_CACHE, _ASSIGNMENTS):
        if hasattr(user, name):
            delattr(user, name)


_last_denial: dict[tuple[str, str], float] = {}
DENIAL_LOG_INTERVAL = 60.0


def log_sensitive_denial(user: Any, code: str) -> None:
    """Denials of sensitive permissions go to the security log, at most once a minute per user and
    permission (authorization-model.md 7)."""
    key = (str(getattr(user, "pk", "")), code)
    now = time.monotonic()
    if now - _last_denial.get(key, -DENIAL_LOG_INTERVAL) >= DENIAL_LOG_INTERVAL:
        _last_denial[key] = now
        security_log.warning(
            "sensitive permission denied", extra={"user_id": key[0], "permission": code}
        )


class ScopePermissionChecker:
    """The API gate's permission check: the user holds the permission with a non-empty scope."""

    def has_permission(self, user: Any, code: str) -> bool:
        allowed = not resolve(user, code).empty
        if not allowed and is_sensitive(code):
            log_sensitive_denial(user, code)
        return allowed

    def holds(self, user: Any, code: str) -> bool:
        """The same answer without a denial entry in the security log: for screens that only
        ask what to show (the reports hub), where "no" is the normal case."""
        return not resolve(user, code).empty


def is_sensitive(code: str) -> bool:
    registry = current().registry
    return registry.has_permission(code) and registry.permission(code)[1].sensitive


# --- registry sync and the Administrator system role (6a R1, R2, R9) ----------------------------


def management_problems(registry: ModuleRegistry) -> list[str]:
    """Scenario 23: a permission marked ``management`` must be on the reviewed list."""
    problems = []
    for manifest in registry:
        for spec in manifest.permissions:
            if spec.category == "management" and spec.code not in MANAGEMENT_PERMISSIONS:
                problems.append(
                    f"{spec.code} is marked management but is not on the reviewed management list"
                )
            if spec.category == "management" and spec.sensitive:
                problems.append(f"{spec.code} is both management and a sensitive data permission")
    missing = [code for code in ADMINISTRATOR_BASELINE if not registry.has_permission(code)]
    problems.extend(f"baseline permission {code} is not registered" for code in missing)
    return problems


@transaction.atomic
def sync_permissions(registry: ModuleRegistry | None = None) -> dict[str, int]:
    """Create or update a ``Permission`` row per manifest permission (no grants are created) and
    re-seed the Administrator role from the baseline and the Owner role with every registered
    permission. Custom roles are never touched."""
    registry = registry or current().registry
    specs = {
        spec.code: (manifest.key, spec) for manifest in registry for spec in manifest.permissions
    }
    existing = {p.code: p for p in Permission.objects.select_for_update()}
    created = updated = 0
    for code, (module, spec) in specs.items():
        values = {
            "module": module,
            "description": spec.description[:300],
            "category": spec.category,
            "sensitive": spec.sensitive,
            "is_registered": True,
        }
        row = existing.get(code)
        if row is None:
            Permission.objects.create(code=code, **values)
            created += 1
        elif any(getattr(row, k) != v for k, v in values.items()):
            for k, v in values.items():
                setattr(row, k, v)
            row.save()
            updated += 1
    gone = Permission.objects.filter(is_registered=True).exclude(code__in=specs)
    retired = gone.update(is_registered=False)
    role, _ = Role.objects.get_or_create(
        system_key=ADMINISTRATOR_KEY,
        defaults={"name": ADMINISTRATOR_NAME, "description": "Installation management only."},
    )
    _reseed_grants(role, set(ADMINISTRATOR_BASELINE) & set(specs))
    _free_owner_name()
    owner, _ = Role.objects.get_or_create(
        system_key=OWNER_KEY,
        defaults={"name": OWNER_NAME, "description": OWNER_DESCRIPTION},
    )
    _reseed_grants(owner, set(specs))
    return {"created": created, "updated": updated, "retired": retired}


def _free_owner_name() -> None:
    """A custom level that already carries the name "Owner" (any letter case) would collide with
    the built-in one (unique name, case-insensitive). Rename it so the upgrade cannot fail."""
    if Role.objects.filter(system_key=OWNER_KEY).exists():
        return
    from orgflow.modules.audit.interface import SYSTEM_ACTOR, record

    for role in list(Role.objects.filter(name__iexact=OWNER_NAME)):
        old_name = role.name
        new_name = f"{old_name} (custom)"
        counter = 2
        while Role.objects.filter(name__iexact=new_name).exists():
            new_name = f"{old_name} (custom {counter})"
            counter += 1
        role.name = new_name
        role.save(update_fields=["name"])
        record(
            module="accounts",
            action="role.rename",
            entity_type="accounts.role",
            entity_id=role.pk,
            actor=SYSTEM_ACTOR,
            before={"name": old_name},
            after={"name": new_name},
            context={"reason": "name reserved for the built-in Owner level"},
            security=True,
        )


def _reseed_grants(role: Role, wanted: set[str]) -> None:
    """Make ``role`` hold exactly ``wanted`` at organization scope."""
    current_grants = {
        (g.permission.code, g.scope): g for g in role.grants.select_related("permission")
    }
    for (code, scope), grant in current_grants.items():
        if code not in wanted or scope != "organization":
            grant.delete()
    have = {code for code, scope in current_grants if scope == "organization" and code in wanted}
    permissions = {p.code: p for p in Permission.objects.filter(code__in=wanted - have)}
    RolePermission.objects.bulk_create(
        [
            RolePermission(role=role, permission=permissions[c], scope="organization")
            for c in sorted(wanted - have)
        ]
    )


def administrator_role() -> Role:
    return Role.objects.get(system_key=ADMINISTRATOR_KEY)


def owner_role() -> Role:
    return Role.objects.get(system_key=OWNER_KEY)


def users_holding(codes: Iterable[str]) -> dict[str, list[uuid.UUID]]:
    """Active users holding each permission through any active role (``GET /sensitive-access``)."""
    result: dict[str, set[uuid.UUID]] = {code: set() for code in codes}
    rows = UserRole.objects.filter(
        role__is_active=True, user__is_active=True, role__grants__permission__code__in=list(result)
    ).values_list("role__grants__permission__code", "user_id")
    for code, user_id in rows:
        result[code].add(user_id)
    return {code: sorted(ids, key=str) for code, ids in result.items()}


def effective_permissions(user: Any) -> dict[str, list[str]]:
    """Permission code -> scopes held, for permissions of enabled modules (``/me``). Usability
    only: the server checks every request again."""
    if not isinstance(user, User) or not user.is_active:
        return {}
    runtime = current()
    result: dict[str, list[str]] = {}
    for code, grants in _grants_by_code(user).items():
        if not runtime.registry.has_permission(code):
            continue
        if not runtime.state.is_module_enabled(runtime.registry.permission(code)[0].key):
            continue
        scopes = {g.scope for g in grants}
        result[code] = ["organization"] if "organization" in scopes else sorted(scopes)
    return dict(sorted(result.items()))


def role_names(user: Any) -> list[dict[str, Any]]:
    if not isinstance(user, User):
        return []
    rows = (
        UserRole.objects.filter(user=user, role__is_active=True)
        .select_related("role")
        .order_by("role__name")
    )
    return [
        {
            "id": a.role.pk,
            "name": a.role.name,
            "is_system": a.role.is_system,
            "system_key": a.role.system_key,
        }
        for a in rows
    ]
