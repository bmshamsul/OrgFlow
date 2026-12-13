"""Authorization matrix for every route (P1-F.2; testing-strategy.md 3; authorization-model.md 9).

``MATRIX`` has one entry per (method, route). The meta-test fails if a route is missing. Each entry
is run for: anonymous, authenticated without permission, wrong scope (record routes: 404), in scope
(success, plus an audit entry for writes), deactivated (401) and module disabled (403).
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import pytest
from django.urls import URLPattern, URLResolver, get_resolver
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import administrator_role
from orgflow.modules.accounts.interface import deactivate_user
from orgflow.modules.accounts.models import Role, RoleAssignmentTarget, User
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import override
from orgflow.modules.people import interface as people
from tests.authz_world import World, build_world, give, make_role

pytestmark = pytest.mark.django_db
ORG = "organization"


@dataclass
class Ctx:
    w: World
    target: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class Spec:
    """How a route is exercised.

    ``kind``: public | authenticated | org (permission at organization scope) | record (department
    scope; in-scope and out-of-scope targets) | record-branch (branch scope) | list | skip
    (covered elsewhere, reason given)."""

    kind: str
    permission: str = ""
    extra: tuple[str, ...] = ()
    path: Callable[[Ctx, bool], str] = lambda c, inside: ""
    data: Callable[[Ctx, bool], Any] = lambda c, inside: None
    ok: int = 200
    writes: bool = False
    reason: str = ""


def emp(c: Ctx, inside: bool) -> Any:
    return c.target["hana"] if inside else c.w.employees["carol"]


def user_of(c: Ctx, inside: bool) -> Any:
    return c.target["hana_user"] if inside else c.w.users["carol"]


def dept(c: Ctx, inside: bool) -> Any:
    return c.w.departments["HR"] if inside else c.w.departments["Finance"]


def branch(c: Ctx, inside: bool) -> Any:
    return c.w.branches["HQ"] if inside else c.w.branches["Plant"]


def pick(c: Ctx, inside: bool, target: str, outside: Any) -> Any:
    return (c.target[target] if inside else outside(c)).pk


def FINANCE(c: Ctx) -> Any:  # noqa: N802
    return c.w.departments["Finance"]


def PLANT(c: Ctx) -> Any:  # noqa: N802
    return c.w.branches["Plant"]


AUTH = "covered by test_auth_web.py, test_auth_mobile.py and test_auth_accounts.py"
V = "/api/v1/"
MATRIX: dict[tuple[str, str], Spec] = {
    ("GET", "api/v1/health"): Spec("public", path=lambda c, i: V + "health"),
    ("GET", "api/v1/system/info"): Spec("public", path=lambda c, i: V + "system/info"),
    **{
        (m, f"api/v1/{p}"): Spec("skip", reason=AUTH)
        for m, p in (
            ("GET", "auth/csrf"),
            ("POST", "auth/login"),
            ("POST", "auth/logout"),
            ("POST", "auth/logout-all"),
            ("POST", "auth/token"),
            ("POST", "auth/token/refresh"),
            ("POST", "auth/password/change"),
            ("POST", "auth/password/reset-request"),
            ("POST", "auth/password/reset-confirm"),
        )
    },
    ("GET", "api/v1/me"): Spec("authenticated", path=lambda c, i: V + "me"),
    # users
    ("GET", "api/v1/users"): Spec("org", "accounts.user.view", path=lambda c, i: V + "users"),
    ("POST", "api/v1/users"): Spec(
        "org",
        "accounts.user.create",
        path=lambda c, i: V + "users",
        data=lambda c, i: {"email": "new@example.invalid"},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/users/<str:user_id>"): Spec(
        "record",
        "accounts.user.view",
        extra=("people.employee.view",),
        path=lambda c, i: f"{V}users/{user_of(c, i).pk}",
    ),
    ("PATCH", "api/v1/users/<str:user_id>"): Spec(
        "record",
        "accounts.user.update",
        extra=("accounts.user.view",),
        path=lambda c, i: f"{V}users/{user_of(c, i).pk}",
        data=lambda c, i: {"display_name": "X"},
        writes=True,
    ),
    ("POST", "api/v1/users/<str:user_id>/deactivate"): Spec(
        "record",
        "accounts.user.activate",
        extra=("accounts.user.view",),
        path=lambda c, i: f"{V}users/{user_of(c, i).pk}/deactivate",
        writes=True,
    ),
    ("POST", "api/v1/users/<str:user_id>/activate"): Spec(
        "record",
        "accounts.user.activate",
        extra=("accounts.user.view",),
        path=lambda c, i: (
            f"{V}users/{c.target['inactive_user'].pk if i else c.w.users['carol'].pk}/activate"
        ),
        writes=True,
    ),
    ("POST", "api/v1/users/<str:user_id>/reset-password"): Spec(
        "record",
        "accounts.user.reset_password",
        extra=("accounts.user.view",),
        path=lambda c, i: f"{V}users/{user_of(c, i).pk}/reset-password",
        writes=True,
    ),
    ("POST", "api/v1/users/<str:user_id>/link-employee"): Spec(
        "record",
        "accounts.user.link_employee",
        extra=("accounts.user.view", "people.employee.view"),
        path=lambda c, i: f"{V}users/{user_of(c, i).pk}/link-employee",
        data=lambda c, i: {"employee_id": None},
        writes=True,
    ),
    ("POST", "api/v1/users/<str:user_id>/revoke-sessions"): Spec(
        "record",
        "accounts.session.revoke",
        extra=("accounts.user.view",),
        path=lambda c, i: f"{V}users/{user_of(c, i).pk}/revoke-sessions",
        writes=True,
    ),
    ("GET", "api/v1/users/<str:user_id>/effective-access"): Spec(
        "org",
        "accounts.role.view",
        path=lambda c, i: (
            f"{V}users/{c.w.users['bob'].pk}/effective-access?permission=people.employee.view"
        ),
    ),
    # roles
    ("GET", "api/v1/permissions"): Spec(
        "org", "accounts.role.view", path=lambda c, i: V + "permissions"
    ),
    ("GET", "api/v1/roles"): Spec("org", "accounts.role.view", path=lambda c, i: V + "roles"),
    ("POST", "api/v1/roles"): Spec(
        "org",
        "accounts.role.manage",
        path=lambda c, i: V + "roles",
        data=lambda c, i: {"name": "Matrix role"},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/roles/<str:role_id>"): Spec(
        "org", "accounts.role.view", path=lambda c, i: f"{V}roles/{c.target['role'].pk}"
    ),
    ("PATCH", "api/v1/roles/<str:role_id>"): Spec(
        "org",
        "accounts.role.manage",
        path=lambda c, i: f"{V}roles/{c.target['role'].pk}",
        data=lambda c, i: {"description": "x"},
        writes=True,
    ),
    ("DELETE", "api/v1/roles/<str:role_id>"): Spec(
        "org",
        "accounts.role.manage",
        path=lambda c, i: f"{V}roles/{c.target['role'].pk}",
        ok=204,
        writes=True,
    ),
    ("POST", "api/v1/roles/<str:role_id>/deactivate"): Spec(
        "org",
        "accounts.role.manage",
        path=lambda c, i: f"{V}roles/{c.target['role'].pk}/deactivate",
        writes=True,
    ),
    ("POST", "api/v1/roles/<str:role_id>/reactivate"): Spec(
        "org",
        "accounts.role.manage",
        path=lambda c, i: f"{V}roles/{c.target['inactive_role'].pk}/reactivate",
        writes=True,
    ),
    ("GET", "api/v1/role-assignments"): Spec(
        "org", "accounts.role.view", path=lambda c, i: V + "role-assignments"
    ),
    ("POST", "api/v1/role-assignments"): Spec(
        "org",
        "accounts.user.assign_role",
        path=lambda c, i: V + "role-assignments",
        data=lambda c, i: {
            "user_id": str(c.w.users["dina"].pk),
            "role_id": str(c.target["role"].pk),
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/role-assignments/<str:assignment_id>"): Spec(
        "org",
        "accounts.role.view",
        path=lambda c, i: f"{V}role-assignments/{c.target['assignment'].pk}",
    ),
    ("DELETE", "api/v1/role-assignments/<str:assignment_id>"): Spec(
        "org",
        "accounts.user.assign_role",
        path=lambda c, i: f"{V}role-assignments/{c.target['assignment'].pk}",
        ok=204,
        writes=True,
    ),
    ("POST", "api/v1/role-assignments/<str:assignment_id>/targets"): Spec(
        "org",
        "accounts.user.assign_role",
        path=lambda c, i: f"{V}role-assignments/{c.target['assignment'].pk}/targets",
        data=lambda c, i: {"targets": [{"kind": "branch", "id": str(c.w.branches["Plant"].pk)}]},
        writes=True,
    ),
    ("DELETE", "api/v1/role-assignments/<str:assignment_id>/targets/<str:target_id>"): Spec(
        "org",
        "accounts.user.assign_role",
        path=lambda c, i: (
            f"{V}role-assignments/{c.target['assignment'].pk}/targets/{c.target['target'].pk}"
        ),
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/sensitive-access"): Spec(
        "org", "accounts.sensitive_access.view", path=lambda c, i: V + "sensitive-access"
    ),
    # organization
    ("GET", "api/v1/organization"): Spec(
        "org", "organization.profile.view", path=lambda c, i: V + "organization"
    ),
    ("PATCH", "api/v1/organization"): Spec(
        "org",
        "organization.profile.update",
        path=lambda c, i: V + "organization",
        data=lambda c, i: {"name": "Renamed"},
        writes=True,
    ),
    ("GET", "api/v1/departments"): Spec("authenticated", path=lambda c, i: V + "departments"),
    ("GET", "api/v1/reference-data"): Spec("authenticated", path=lambda c, i: V + "reference-data"),
    ("POST", "api/v1/departments"): Spec(
        "record",
        "organization.department.manage",
        path=lambda c, i: V + "departments",
        data=lambda c, i: {"name": "New team", "parent_id": str(dept(c, i).pk)},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/departments/<str:department_id>"): Spec(
        "authenticated", path=lambda c, i: f"{V}departments/{c.w.departments['HR'].pk}"
    ),
    ("PATCH", "api/v1/departments/<str:department_id>"): Spec(
        "record",
        "organization.department.manage",
        path=lambda c, i: f"{V}departments/{dept(c, i).pk}",
        data=lambda c, i: {"description": "x"},
        writes=True,
    ),
    ("POST", "api/v1/departments/<str:department_id>/deactivate"): Spec(
        "record",
        "organization.department.manage",
        path=lambda c, i: f"{V}departments/{pick(c, i, 'empty_dept', FINANCE)}/deactivate",
        writes=True,
    ),
    ("POST", "api/v1/departments/<str:department_id>/reactivate"): Spec(
        "record",
        "organization.department.manage",
        path=lambda c, i: f"{V}departments/{pick(c, i, 'inactive_dept', FINANCE)}/reactivate",
        writes=True,
    ),
    ("GET", "api/v1/branches"): Spec("authenticated", path=lambda c, i: V + "branches"),
    ("POST", "api/v1/branches"): Spec(
        "org",
        "organization.branch.manage",
        path=lambda c, i: V + "branches",
        data=lambda c, i: {"name": "Depot"},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/branches/<str:branch_id>"): Spec(
        "authenticated", path=lambda c, i: f"{V}branches/{c.w.branches['HQ'].pk}"
    ),
    ("PATCH", "api/v1/branches/<str:branch_id>"): Spec(
        "record-branch",
        "organization.branch.manage",
        path=lambda c, i: f"{V}branches/{branch(c, i).pk}",
        data=lambda c, i: {"city": "X"},
        writes=True,
    ),
    ("POST", "api/v1/branches/<str:branch_id>/deactivate"): Spec(
        "record-branch",
        "organization.branch.manage",
        path=lambda c, i: f"{V}branches/{pick(c, i, 'empty_branch', PLANT)}/deactivate",
        writes=True,
    ),
    ("POST", "api/v1/branches/<str:branch_id>/reactivate"): Spec(
        "org",
        "organization.branch.manage",
        path=lambda c, i: f"{V}branches/{c.target['inactive_branch'].pk}/reactivate",
        writes=True,
    ),
    # people
    ("GET", "api/v1/employees"): Spec(
        "list", "people.employee.view", path=lambda c, i: V + "employees"
    ),
    ("GET", "api/v1/employees/summary"): Spec(
        "list", "people.employee.view", path=lambda c, i: V + "employees/summary"
    ),
    ("GET", "api/v1/employees/next-code"): Spec(
        "list", "people.employee.create", path=lambda c, i: V + "employees/next-code"
    ),
    ("GET", "api/v1/job-titles"): Spec(
        "list", "people.employee.view", path=lambda c, i: V + "job-titles"
    ),
    ("GET", "api/v1/employees/manager-suggestions"): Spec(
        "list",
        "people.employee.view",
        path=lambda c, i: (
            f"{V}employees/manager-suggestions?department={c.w.departments['HR'].pk}"
            f"&branch={c.w.branches['HQ'].pk}"
        ),
    ),
    ("POST", "api/v1/employees"): Spec(
        "record",
        "people.employee.create",
        extra=("people.employee.view",),
        path=lambda c, i: V + "employees",
        data=lambda c, i: {
            "employee_code": "N1",
            "first_name": "New",
            "department_id": str(dept(c, i).pk),
            "branch_id": str(c.w.branches["Plant"].pk),
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/employees/<str:employee_id>"): Spec(
        "record", "people.employee.view", path=lambda c, i: f"{V}employees/{emp(c, i).pk}"
    ),
    ("PATCH", "api/v1/employees/<str:employee_id>"): Spec(
        "record",
        "people.employee.update",
        extra=("people.employee.view",),
        path=lambda c, i: f"{V}employees/{emp(c, i).pk}",
        data=lambda c, i: {"job_title": "Lead"},
        writes=True,
    ),
    ("POST", "api/v1/employees/<str:employee_id>/transfer"): Spec(
        "record",
        "people.employee.transfer",
        extra=("people.employee.view",),
        path=lambda c, i: f"{V}employees/{emp(c, i).pk}/transfer",
        data=lambda c, i: {"branch_id": str(c.w.branches["Plant"].pk)},
        writes=True,
    ),
    ("POST", "api/v1/employees/<str:employee_id>/deactivate"): Spec(
        "record",
        "people.employee.deactivate",
        extra=("people.employee.view",),
        path=lambda c, i: f"{V}employees/{emp(c, i).pk}/deactivate",
        data=lambda c, i: {},
        writes=True,
    ),
    ("POST", "api/v1/employees/<str:employee_id>/reactivate"): Spec(
        "record",
        "people.employee.deactivate",
        extra=("people.employee.view",),
        path=lambda c, i: (
            f"{V}employees/{c.target['gone'].pk if i else c.w.employees['carol'].pk}/reactivate"
        ),
        writes=True,
    ),
    # module configuration (notifications.push is the configurable feature that exists in Phase 1)
    ("GET", "api/v1/modules"): Spec(
        "org", "modules.config.manage", path=lambda c, i: V + "modules"
    ),
    ("POST", "api/v1/features/<str:key>/disable"): Spec(
        "org",
        "modules.config.manage",
        path=lambda c, i: V + "features/notifications.push/disable",
        writes=True,
    ),
    ("POST", "api/v1/features/<str:key>/enable"): Spec(
        "org",
        "modules.config.manage",
        path=lambda c, i: V + "features/notifications.push/enable",
        ok=409,
    ),
    ("POST", "api/v1/modules/<str:key>/enable"): Spec(
        "org", "modules.config.manage", path=lambda c, i: V + "modules/tasks/enable", ok=409
    ),
    ("POST", "api/v1/modules/<str:key>/disable"): Spec(
        "org", "modules.config.manage", path=lambda c, i: V + "modules/tasks/disable", ok=409
    ),
    # audit
    ("GET", "api/v1/audit-entries"): Spec(
        "org", "audit.log.view", path=lambda c, i: V + "audit-entries"
    ),
    ("GET", "api/v1/login-events"): Spec(
        "org", "audit.login_history.view", path=lambda c, i: V + "login-events"
    ),
}


def _walk(patterns: Any, prefix: str = "") -> Any:
    for entry in patterns:
        if isinstance(entry, URLResolver):
            yield from _walk(entry.url_patterns, prefix + str(entry.pattern))
        elif isinstance(entry, URLPattern):
            yield prefix + str(entry.pattern), entry


def routes() -> list[tuple[str, str]]:
    found = []
    for route, pattern in _walk(get_resolver("orgflow.urls").url_patterns):
        view = pattern.callback.cls
        for method in ("GET", "POST", "PUT", "PATCH", "DELETE"):
            if hasattr(view, method.lower()):
                found.append((method, route))
    return found


def test_matrix_covers_every_route() -> None:
    assert set(routes()) == set(MATRIX), {
        "missing": sorted(set(routes()) - set(MATRIX)),
        "stale": sorted(set(MATRIX) - set(routes())),
    }


# --- scenario runner ----------------------------------------------------------------------------


def _ctx() -> Ctx:
    from orgflow.modules.organization import interface as org

    org.create_organization({"name": "Example"})
    w = build_world()
    c = Ctx(w)
    hr, hq = w.departments["HR"].pk, w.branches["HQ"].pk

    def person(code: str, name: str) -> Any:
        return people.create_employee(
            {"employee_code": code, "first_name": name, "department_id": hr, "branch_id": hq}
        )

    c.target["hana"] = person("E9", "Hana")
    c.target["hana_user"] = User.objects.create(
        email="hana@example.invalid", employee=c.target["hana"]
    )
    c.target["inactive_user"] = User.objects.create(
        email="off@example.invalid", employee=person("E10", "Off"), is_active=False
    )
    c.target["role"] = make_role("Target role", ("people.employee.view", "own"))
    c.target["inactive_role"] = make_role("Inactive role")
    Role.objects.filter(pk=c.target["inactive_role"].pk).update(is_active=False)
    c.target["assignment"] = give(
        w.users["alice"], make_role("Assigned", ("people.employee.view", "own"))
    )
    c.target["target"] = RoleAssignmentTarget.objects.create(
        assignment=c.target["assignment"], kind="branch", branch=w.branches["HQ"]
    )
    c.target["empty_dept"] = org.create_department({"name": "Empty", "parent_id": hr})
    c.target["inactive_dept"] = org.create_department({"name": "Old", "parent_id": hr})
    org.deactivate_department(c.target["inactive_dept"].pk)
    c.target["empty_branch"] = org.create_branch({"name": "Kiosk"})
    c.target["inactive_branch"] = org.create_branch({"name": "Closed"})
    org.deactivate_branch(c.target["inactive_branch"].pk)
    c.target["gone"] = person("E11", "Gone")
    people.deactivate_employee(c.target["gone"].pk)
    return c


def _holder(c: Ctx, spec: Spec) -> User:
    """Bob (employee in HR, HQ) with one role granting the route's permission and its supporting
    permissions. Department routes: department scope (implicit: HR and below). Branch routes:
    branch scope with targets HQ and Kiosk. Org routes: organization scope."""
    bob = c.w.users["bob"]
    scope = {"record": "department", "list": "department", "record-branch": "branch"}.get(
        spec.kind, "organization"
    )
    role = make_role("Holder grants", *[(code, scope) for code in (spec.permission, *spec.extra)])
    targets = (
        [("branch", c.w.branches["HQ"], False), ("branch", c.target["empty_branch"], False)]
        if spec.kind == "record-branch"
        else []
    )
    give(bob, role, *targets)
    return User.objects.get(pk=bob.pk)


def _client(user: User | None) -> APIClient:
    client = APIClient()
    if user is not None:
        pair = sessions.start_token_family(user)
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
    return client


def _call(client: APIClient, spec: Spec, c: Ctx, inside: bool) -> Any:
    method = next(m for (m, r), s in MATRIX.items() if s is spec)
    return getattr(client, method.lower())(
        spec.path(c, inside), spec.data(c, inside), format="json"
    )


RUNNABLE = sorted(k for k, s in MATRIX.items() if s.kind != "skip")


@pytest.mark.parametrize("key", RUNNABLE, ids=[f"{m} /{r}" for m, r in RUNNABLE])
def test_anonymous(key: tuple[str, str]) -> None:
    spec, c = MATRIX[key], _ctx()
    response = _call(_client(None), spec, c, True)
    if spec.kind == "public":
        assert response.status_code == 200
    else:
        assert (
            response.status_code == 401 and response.json()["error"]["code"] == "NOT_AUTHENTICATED"
        )


@pytest.mark.parametrize("key", RUNNABLE, ids=[f"{m} /{r}" for m, r in RUNNABLE])
def test_without_permission(key: tuple[str, str]) -> None:
    spec, c = MATRIX[key], _ctx()
    nobody = User.objects.create(email="nobody@example.invalid")
    response = _call(_client(nobody), spec, c, True)
    if spec.kind in ("public", "authenticated"):
        assert response.status_code == 200, response.content
    else:
        assert (
            response.status_code == 403 and response.json()["error"]["code"] == "PERMISSION_DENIED"
        ), response.content


SCOPED = sorted(k for k, s in MATRIX.items() if s.kind in ("record", "record-branch"))


@pytest.mark.parametrize("key", SCOPED, ids=[f"{m} /{r}" for m, r in SCOPED])
def test_wrong_scope(key: tuple[str, str]) -> None:
    spec, c = MATRIX[key], _ctx()
    response = _call(_client(_holder(c, spec)), spec, c, False)
    if key == ("POST", "api/v1/departments") or key == ("POST", "api/v1/employees"):
        assert response.status_code == 400, response.content  # write reference out of scope
    else:
        assert response.status_code == 404 and response.json()["error"]["code"] == "NOT_FOUND", (
            response.content
        )


PERMISSIONED = sorted(
    k for k, s in MATRIX.items() if s.kind in ("org", "record", "record-branch", "list")
)


@pytest.mark.parametrize("key", PERMISSIONED, ids=[f"{m} /{r}" for m, r in PERMISSIONED])
def test_in_scope_succeeds_and_writes_audit(key: tuple[str, str]) -> None:
    spec, c = MATRIX[key], _ctx()
    holder = _holder(c, spec)
    before = AuditEntry.objects.count()
    response = _call(_client(holder), spec, c, True)
    assert response.status_code == spec.ok, response.content
    if spec.writes:
        new = AuditEntry.objects.order_by("-at")[: AuditEntry.objects.count() - before]
        assert new and all(e.actor_user_id == holder.pk for e in new)


@pytest.mark.parametrize("key", PERMISSIONED, ids=[f"{m} /{r}" for m, r in PERMISSIONED])
def test_deactivated_user_gets_401(key: tuple[str, str]) -> None:
    spec, c = MATRIX[key], _ctx()
    holder = _holder(c, spec)
    client = _client(holder)
    deactivate_user(holder.pk)
    response = _call(client, spec, c, True)
    assert response.status_code == 401 and response.json()["error"]["code"] == "SESSION_REVOKED"


class _Off:
    def is_module_enabled(self, key: str) -> bool:
        return False

    def is_feature_enabled(self, key: str) -> bool:
        return False


GATED = sorted(k for k, s in MATRIX.items() if s.kind not in ("skip", "public"))


@pytest.mark.parametrize("key", GATED, ids=[f"{m} /{r}" for m, r in GATED])
def test_module_disabled(key: tuple[str, str]) -> None:
    spec, c = MATRIX[key], _ctx()
    client = _client(
        _holder(c, spec) if spec.permission else User.objects.create(email="u@example.invalid")
    )
    with override(state=_Off()):
        response = _call(client, spec, c, True)
    assert response.status_code == 403 and response.json()["error"]["code"] == "MODULE_DISABLED"


def test_administrator_can_read_every_management_route() -> None:
    c = _ctx()
    admin = c.w.users["dan"]
    for key in PERMISSIONED:
        spec = MATRIX[key]
        if spec.writes:
            continue
        response = _call(_client(User.objects.get(pk=admin.pk)), spec, c, True)
        assert response.status_code == spec.ok, (key, response.content)
    assert administrator_role().assignments.filter(user=admin).exists()
