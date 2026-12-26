"""Authorization matrix for every route (P1-F.2; testing-strategy.md 3; authorization-model.md 9).

``MATRIX`` has one entry per (method, route). The meta-test fails if a route is missing. Each entry
is run for: anonymous, authenticated without permission, wrong scope (record routes: 404), in scope
(success, plus an audit entry for writes), deactivated (401) and module disabled (403).
"""

import datetime as dt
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
PUSH = "covered by test_push.py (own devices only; registering needs notifications.push)"
NOTES = "covered by test_notifications.py (own notifications only; others get 404)"
FILES = "covered by test_files.py (multipart upload; download follows the owner's policy)"
APPROVALS = "covered by test_approvals_api.py (participants only; everyone else gets 404)"
SELF_EDIT = "own record only, 400 NO_EMPLOYEE without one; test_people_self_edit.py"
HR = "covered by test_hr_values.py, test_hr_documents.py and test_hr_onboarding.py"
V = "/api/v1/"


def leave_dates(c: Ctx, weeks_ahead: int) -> dict[str, str]:
    """A Monday-to-Tuesday range some weeks ahead (distinct ranges never overlap)."""
    monday = dt.date.today() + dt.timedelta(days=(7 - dt.date.today().weekday()) % 7 or 7)
    start = monday + dt.timedelta(weeks=weeks_ahead)
    return {"start_date": start.isoformat(), "end_date": (start + dt.timedelta(days=1)).isoformat()}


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
            ("POST", "auth/two-step/verify"),
        )
    },
    **{
        (m, f"api/v1/{p}"): Spec(
            "skip", reason="own account only, any signed-in person: tests/test_two_step.py"
        )
        for m, p in (
            ("GET", "auth/two-step"),
            ("POST", "auth/two-step/start"),
            ("POST", "auth/two-step/confirm"),
            ("POST", "auth/two-step/disable"),
            ("POST", "auth/two-step/recovery-codes"),
        )
    },
    ("POST", "api/v1/users/<str:user_id>/two-step/reset"): Spec(
        "skip", reason="Owner-only check in the handler: tests/test_two_step.py"
    ),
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
    ("GET", "api/v1/users/<str:user_id>/access-overview"): Spec(
        "org",
        "accounts.role.view",
        extra=("accounts.user.view",),
        path=lambda c, i: f"{V}users/{c.w.users['bob'].pk}/access-overview",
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
    ("GET", "api/v1/roles/templates"): Spec(
        "org", "accounts.role.view", path=lambda c, i: V + "roles/templates"
    ),
    ("POST", "api/v1/roles/from-template"): Spec(
        "org",
        "accounts.role.manage",
        path=lambda c, i: V + "roles/from-template",
        data=lambda c, i: {"template": "employee", "name": "Matrix employee"},
        ok=201,
        writes=True,
    ),
    ("POST", "api/v1/roles/<str:role_id>/copy"): Spec(
        "org",
        "accounts.role.manage",
        path=lambda c, i: f"{V}roles/{c.target['role'].pk}/copy",
        data=lambda c, i: {"name": "Matrix copy"},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/roles/<str:role_id>/holders"): Spec(
        "org",
        "accounts.role.view",
        path=lambda c, i: f"{V}roles/{c.target['role'].pk}/holders",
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
    ("GET", "api/v1/me/contact"): Spec("skip", reason=SELF_EDIT),
    ("PATCH", "api/v1/me/contact"): Spec("skip", reason="covered by test_people_self_edit.py"),
    ("GET", "api/v1/employees"): Spec(
        "list", "people.employee.view", path=lambda c, i: V + "employees"
    ),
    ("GET", "api/v1/employees/summary"): Spec(
        "list", "people.employee.view", path=lambda c, i: V + "employees/summary"
    ),
    ("GET", "api/v1/reports"): Spec("authenticated", path=lambda c, i: V + "reports"),
    ("GET", "api/v1/reports/overview"): Spec(
        "skip",
        reason="open to any holder of a right that feeds the overview (403 for everybody else, "
        "the Administrator included); tests/test_company_overview.py covers it",
    ),
    ("GET", "api/v1/reports/employees"): Spec(
        "list", "people.report.view", path=lambda c, i: V + "reports/employees"
    ),
    ("GET", "api/v1/reports/employees/export"): Spec(
        "list", "people.report.view", path=lambda c, i: V + "reports/employees/export"
    ),
    ("GET", "api/v1/reports/departments"): Spec(
        "list", "organization.report.view", path=lambda c, i: V + "reports/departments"
    ),
    ("GET", "api/v1/reports/departments/<str:department_id>"): Spec(
        "record",
        "organization.report.view",
        path=lambda c, i: f"{V}reports/departments/{dept(c, i).pk}",
    ),
    ("GET", "api/v1/reports/departments/<str:department_id>/export"): Spec(
        "record",
        "organization.report.view",
        path=lambda c, i: f"{V}reports/departments/{dept(c, i).pk}/export",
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
    # jobs
    ("GET", "api/v1/jobs/failed"): Spec(
        "org", "jobs.failed.view", path=lambda c, i: V + "jobs/failed"
    ),
    ("POST", "api/v1/jobs/failed/<str:job_id>/retry"): Spec(
        "org",
        "jobs.failed.retry",
        path=lambda c, i: f"{V}jobs/failed/{c.target['failed_job'].pk}/retry",
        writes=True,
    ),
    # printing (the company print design; samples only)
    ("GET", "api/v1/printing/design"): Spec(
        "org", "printing.design.manage", path=lambda c, i: V + "printing/design"
    ),
    ("PUT", "api/v1/printing/design"): Spec(
        "org",
        "printing.design.manage",
        path=lambda c, i: V + "printing/design",
        data=lambda c, i: {"settings": {"accent_color": "#0F766E"}},
        writes=True,
    ),
    ("POST", "api/v1/printing/design/reset"): Spec(
        "org",
        "printing.design.manage",
        path=lambda c, i: V + "printing/design/reset",
        data=lambda c, i: {},
        writes=False,
    ),
    ("POST", "api/v1/printing/design/logo"): Spec(
        "skip", reason="multipart upload: tests/test_printing.py covers the logo routes"
    ),
    ("DELETE", "api/v1/printing/design/logo"): Spec(
        "org", "printing.design.manage", path=lambda c, i: V + "printing/design/logo"
    ),
    ("GET", "api/v1/printing/design/versions"): Spec(
        "org", "printing.design.manage", path=lambda c, i: V + "printing/design/versions"
    ),
    ("GET", "api/v1/printing/kinds"): Spec(
        "org", "printing.design.manage", path=lambda c, i: V + "printing/kinds"
    ),
    ("GET", "api/v1/printing/preview"): Spec(
        "org",
        "printing.design.manage",
        path=lambda c, i: V + "printing/preview?kind=sales.invoice",
    ),
    ("POST", "api/v1/printing/preview"): Spec(
        "org",
        "printing.design.manage",
        path=lambda c, i: V + "printing/preview",
        data=lambda c, i: {"kind": "sales.invoice", "settings": {"accent_color": "#0F766E"}},
    ),
    ("GET", "api/v1/audit-entries"): Spec(
        "org", "audit.log.view", path=lambda c, i: V + "audit-entries"
    ),
    ("GET", "api/v1/login-events"): Spec(
        "org", "audit.login_history.view", path=lambda c, i: V + "login-events"
    ),
    # notifications (own items only; the generic runner has no notification to address)
    ("GET", "api/v1/notifications"): Spec("authenticated", path=lambda c, i: V + "notifications"),
    ("GET", "api/v1/notifications/unread-count"): Spec(
        "authenticated", path=lambda c, i: V + "notifications/unread-count"
    ),
    ("POST", "api/v1/notifications/read-all"): Spec(
        "authenticated", path=lambda c, i: V + "notifications/read-all"
    ),
    ("POST", "api/v1/notifications/<str:notification_id>/read"): Spec("skip", reason=NOTES),
    # push devices (own devices only; covered by test_push.py)
    ("POST", "api/v1/notifications/devices"): Spec("skip", reason=PUSH),
    ("DELETE", "api/v1/notifications/devices/<str:device_id>"): Spec("skip", reason=PUSH),
    # files
    ("POST", "api/v1/files"): Spec("skip", reason=FILES),
    ("GET", "api/v1/files/<str:file_id>"): Spec("skip", reason=FILES),
    ("GET", "api/v1/files/<str:file_id>/view"): Spec("skip", reason=FILES),
    # approvals
    ("GET", "api/v1/approvals/inbox"): Spec(
        "authenticated", path=lambda c, i: V + "approvals/inbox"
    ),
    ("GET", "api/v1/approvals/history"): Spec(
        "authenticated", path=lambda c, i: V + "approvals/history"
    ),
    ("GET", "api/v1/approvals/requests/<str:request_id>"): Spec("skip", reason=APPROVALS),
    ("POST", "api/v1/approvals/requests/<str:request_id>/approve"): Spec("skip", reason=APPROVALS),
    ("POST", "api/v1/approvals/requests/<str:request_id>/reject"): Spec("skip", reason=APPROVALS),
    ("POST", "api/v1/approvals/requests/<str:request_id>/cancel"): Spec("skip", reason=APPROVALS),
    ("POST", "api/v1/approvals/requests/<str:request_id>/comments"): Spec("skip", reason=APPROVALS),
    ("GET", "api/v1/approvals/workflows"): Spec(
        "org", "approvals.workflow.manage", path=lambda c, i: V + "approvals/workflows"
    ),
    ("GET", "api/v1/approvals/workflows/<str:key>"): Spec(
        "org",
        "approvals.workflow.manage",
        path=lambda c, i: V + "approvals/workflows/leave.application",
    ),
    ("PUT", "api/v1/approvals/workflows/<str:key>"): Spec(
        "org",
        "approvals.workflow.manage",
        path=lambda c, i: V + "approvals/workflows/leave.application",
        data=lambda c, i: {
            "name": "Leave approval",
            "levels": [{"approver_rule": "line_manager"}, {"approver_rule": "department_head"}],
        },
        writes=True,
    ),
    # leave types and holidays
    ("GET", "api/v1/leave/types"): Spec("authenticated", path=lambda c, i: V + "leave/types"),
    ("POST", "api/v1/leave/types"): Spec(
        "org",
        "leave.type.manage",
        path=lambda c, i: V + "leave/types",
        data=lambda c, i: {"name": "Study", "code": "STU", "annual_days": "5"},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/leave/types/<str:type_id>"): Spec(
        "authenticated", path=lambda c, i: f"{V}leave/types/{c.target['leave_type'].pk}"
    ),
    ("PATCH", "api/v1/leave/types/<str:type_id>"): Spec(
        "org",
        "leave.type.manage",
        path=lambda c, i: f"{V}leave/types/{c.target['leave_type'].pk}",
        data=lambda c, i: {"annual_days": "20"},
        writes=True,
    ),
    ("DELETE", "api/v1/leave/types/<str:type_id>"): Spec(
        "org",
        "leave.type.manage",
        path=lambda c, i: f"{V}leave/types/{c.target['spare_type'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/leave/holidays"): Spec("authenticated", path=lambda c, i: V + "leave/holidays"),
    ("POST", "api/v1/leave/holidays"): Spec(
        "org",
        "leave.type.manage",
        path=lambda c, i: V + "leave/holidays",
        data=lambda c, i: {"date": "2031-12-25", "name": "Winter break"},
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/leave/holidays/<str:holiday_id>"): Spec(
        "org",
        "leave.type.manage",
        path=lambda c, i: f"{V}leave/holidays/{c.target['holiday'].pk}",
        data=lambda c, i: {"name": "Founders day"},
        writes=True,
    ),
    ("DELETE", "api/v1/leave/holidays/<str:holiday_id>"): Spec(
        "org",
        "leave.type.manage",
        path=lambda c, i: f"{V}leave/holidays/{c.target['holiday'].pk}",
        ok=204,
        writes=True,
    ),
    # my leave (Bob is the holder; the routes act on his own employee record)
    ("GET", "api/v1/leave/me/balances"): Spec(
        "org", "leave.application.apply", path=lambda c, i: V + "leave/me/balances"
    ),
    ("GET", "api/v1/leave/me/applications"): Spec(
        "org", "leave.application.apply", path=lambda c, i: V + "leave/me/applications"
    ),
    ("POST", "api/v1/leave/me/applications"): Spec(
        "org",
        "leave.application.apply",
        path=lambda c, i: V + "leave/me/applications",
        data=lambda c, i: {**leave_dates(c, 9), "leave_type_id": str(c.target["leave_type"].pk)},
        ok=201,
        writes=True,
    ),
    ("POST", "api/v1/leave/me/applications/preview"): Spec(
        "org",
        "leave.application.apply",
        path=lambda c, i: V + "leave/me/applications/preview",
        data=lambda c, i: {**leave_dates(c, 9), "leave_type_id": str(c.target["leave_type"].pk)},
    ),
    ("GET", "api/v1/leave/me/applications/<str:application_id>"): Spec(
        "org",
        "leave.application.apply",
        path=lambda c, i: f"{V}leave/me/applications/{c.target['bob_app'].pk}",
    ),
    ("GET", "api/v1/leave/me/applications/<str:application_id>/pdf"): Spec(
        "org",
        "leave.application.apply",
        path=lambda c, i: f"{V}leave/me/applications/{c.target['bob_app'].pk}/pdf",
    ),
    ("POST", "api/v1/leave/me/applications/<str:application_id>/cancel"): Spec(
        "org",
        "leave.application.apply",
        path=lambda c, i: f"{V}leave/me/applications/{c.target['bob_app'].pk}/cancel",
        writes=True,
    ),
    ("POST", "api/v1/leave/me/applications/<str:application_id>/resubmit"): Spec(
        "org",
        "leave.application.apply",
        path=lambda c, i: f"{V}leave/me/applications/{c.target['bob_rejected'].pk}/resubmit",
        ok=201,
        writes=True,
    ),
    # leave applications, balances and reports in scope
    ("GET", "api/v1/leave/applications"): Spec(
        "list", "leave.application.view", path=lambda c, i: V + "leave/applications"
    ),
    ("POST", "api/v1/leave/applications"): Spec(
        "record",
        "leave.application.manage",
        path=lambda c, i: V + "leave/applications",
        data=lambda c, i: {
            **leave_dates(c, 11),
            "leave_type_id": str(c.target["leave_type"].pk),
            "employee_id": str(emp(c, i).pk),
        },
        ok=201,
        writes=True,
    ),
    ("POST", "api/v1/leave/applications/preview"): Spec(
        "record",
        "leave.application.manage",
        path=lambda c, i: V + "leave/applications/preview",
        data=lambda c, i: {
            **leave_dates(c, 11),
            "leave_type_id": str(c.target["leave_type"].pk),
            "employee_id": str(emp(c, i).pk),
        },
    ),
    ("GET", "api/v1/leave/applications/<str:application_id>"): Spec(
        "record",
        "leave.application.view",
        path=lambda c, i: f"{V}leave/applications/{c.target['hana_app' if i else 'carol_app'].pk}",
    ),
    ("GET", "api/v1/leave/applications/<str:application_id>/pdf"): Spec(
        "record",
        "leave.application.view",
        path=lambda c, i: (
            f"{V}leave/applications/{c.target['hana_app' if i else 'carol_app'].pk}/pdf"
        ),
    ),
    ("POST", "api/v1/leave/applications/<str:application_id>/cancel"): Spec(
        "record",
        "leave.application.manage",
        path=lambda c, i: (
            f"{V}leave/applications/{c.target['hana_app' if i else 'carol_app'].pk}/cancel"
        ),
        writes=True,
    ),
    ("GET", "api/v1/leave/calendar"): Spec(
        "list",
        "leave.application.view",
        path=lambda c, i: (
            f"{V}leave/calendar?from={leave_dates(c, 0)['start_date']}"
            f"&to={leave_dates(c, 8)['end_date']}"
        ),
    ),
    ("GET", "api/v1/leave/employees/<str:employee_id>/balances"): Spec(
        "record",
        "leave.balance.view",
        path=lambda c, i: f"{V}leave/employees/{emp(c, i).pk}/balances",
    ),
    ("GET", "api/v1/leave/employees/<str:employee_id>/ledger"): Spec(
        "record",
        "leave.balance.view",
        path=lambda c, i: f"{V}leave/employees/{emp(c, i).pk}/ledger",
    ),
    ("POST", "api/v1/leave/employees/<str:employee_id>/adjustments"): Spec(
        "record",
        "leave.balance.adjust",
        path=lambda c, i: f"{V}leave/employees/{emp(c, i).pk}/adjustments",
        data=lambda c, i: {
            "leave_type_id": str(c.target["leave_type"].pk),
            "year": dt.date.today().year,
            "days": "1",
            "note": "Correction",
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/leave/reports/summary"): Spec(
        "list", "leave.report.view", path=lambda c, i: V + "leave/reports/summary"
    ),
    ("GET", "api/v1/leave/reports/summary/export"): Spec(
        "list", "leave.report.view", path=lambda c, i: V + "leave/reports/summary/export"
    ),
    # HR records (P2-B)
    ("GET", "api/v1/hr/fields"): Spec("authenticated", path=lambda c, i: V + "hr/fields"),
    ("POST", "api/v1/hr/fields"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: V + "hr/fields",
        data=lambda c, i: {
            "label": "Hobby",
            "field_type": "text",
            "section_id": str(c.target["hr_section"].pk),
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/hr/fields/types"): Spec(
        "authenticated", path=lambda c, i: V + "hr/fields/types"
    ),
    ("POST", "api/v1/hr/fields/reorder"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: V + "hr/fields/reorder",
        data=lambda c, i: {
            "section_id": str(c.target["hr_section"].pk),
            "ids": [str(c.target["hr_field"].pk), str(c.target["hr_spare_field"].pk)],
        },
        writes=True,
    ),
    ("GET", "api/v1/hr/fields/<str:field_id>"): Spec(
        "org", "hr.field.manage", path=lambda c, i: f"{V}hr/fields/{c.target['hr_field'].pk}"
    ),
    ("PATCH", "api/v1/hr/fields/<str:field_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/fields/{c.target['hr_field'].pk}",
        data=lambda c, i: {"label": "Blood group type"},
        writes=True,
    ),
    ("DELETE", "api/v1/hr/fields/<str:field_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/fields/{c.target['hr_spare_field'].pk}",
        ok=204,
        writes=True,
    ),
    ("POST", "api/v1/hr/sections"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: V + "hr/sections",
        data=lambda c, i: {"name": "Skills"},
        ok=201,
        writes=True,
    ),
    ("POST", "api/v1/hr/sections/reorder"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: V + "hr/sections/reorder",
        data=lambda c, i: {"ids": c.target["hr_section_order"]()},
        writes=True,
    ),
    ("PATCH", "api/v1/hr/sections/<str:section_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/sections/{c.target['hr_section'].pk}",
        data=lambda c, i: {"name": "Health"},
        writes=True,
    ),
    ("DELETE", "api/v1/hr/sections/<str:section_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/sections/{c.target['hr_empty_section'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/hr/document-types"): Spec(
        "authenticated", path=lambda c, i: V + "hr/document-types"
    ),
    ("POST", "api/v1/hr/document-types"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: V + "hr/document-types",
        data=lambda c, i: {"name": "Visa"},
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/hr/document-types/<str:type_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/document-types/{c.target['hr_doctype'].pk}",
        data=lambda c, i: {"private": True},
        writes=True,
    ),
    ("DELETE", "api/v1/hr/document-types/<str:type_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/document-types/{c.target['hr_spare_doctype'].pk}",
        ok=204,
        writes=True,
    ),
    ("POST", "api/v1/hr/values/validate"): Spec(
        "org",
        "hr.profile.update",
        path=lambda c, i: V + "hr/values/validate",
        data=lambda c, i: {"values": {"blood_group": "O+"}},
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/profile"): Spec(
        "record",
        "hr.profile.view",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/profile",
    ),
    ("PUT", "api/v1/hr/employees/<str:employee_id>/values"): Spec(
        "record",
        "hr.profile.update",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/values",
        data=lambda c, i: {"values": {"blood_group": "O+"}},
        writes=True,
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/requests"): Spec(
        "record",
        "hr.profile.view",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/requests",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/requests"): Spec(
        "record",
        "hr.profile.update",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/requests",
        data=lambda c, i: {"fields": ["blood_group"], "note": "Please fill in"},
        ok=201,
        writes=True,
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/requests/<str:request_id>/cancel"): Spec(
        "record",
        "hr.profile.update",
        path=lambda c, i: (
            f"{V}hr/employees/{emp(c, i).pk}/requests/"
            f"{c.target['hana_request' if i else 'carol_request'].pk}/cancel"
        ),
        writes=True,
    ),
    ("GET", "api/v1/hr/me/requests"): Spec("authenticated", path=lambda c, i: V + "hr/me/requests"),
    ("POST", "api/v1/hr/me/documents"): Spec("skip", reason="covered by test_hr_requests.py"),
    ("GET", "api/v1/hr/me/profile"): Spec("authenticated", path=lambda c, i: V + "hr/me/profile"),
    ("PUT", "api/v1/hr/me/values"): Spec("skip", reason=HR),
    ("GET", "api/v1/hr/employees/<str:employee_id>/documents"): Spec(
        "record",
        "hr.document.view",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/documents",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/documents"): Spec("skip", reason=HR),
    ("GET", "api/v1/hr/documents/expiring"): Spec(
        "list", "hr.document.view", path=lambda c, i: V + "hr/documents/expiring"
    ),
    ("PATCH", "api/v1/hr/documents/<str:document_id>"): Spec(
        "record",
        "hr.document.manage",
        path=lambda c, i: f"{V}hr/documents/{c.target['hana_doc' if i else 'carol_doc'].pk}",
        data=lambda c, i: {"title": "Updated"},
        writes=True,
    ),
    ("DELETE", "api/v1/hr/documents/<str:document_id>"): Spec(
        "record",
        "hr.document.manage",
        path=lambda c, i: f"{V}hr/documents/{c.target['hana_doc' if i else 'carol_doc'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/hr/me/documents"): Spec(
        "authenticated", path=lambda c, i: V + "hr/me/documents"
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/equipment"): Spec(
        "record",
        "hr.equipment.view",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/equipment",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/equipment"): Spec(
        "record",
        "hr.equipment.manage",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/equipment",
        data=lambda c, i: {
            "kind": "phone",
            "make_model": "Pixel",
            "serial_or_tag": f"PX-{'IN' if i else 'OUT'}",
            "issued_on": "2031-01-02",
        },
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/hr/employees/<str:employee_id>/equipment/<str:equipment_id>"): Spec(
        "record",
        "hr.equipment.manage",
        path=lambda c, i: (
            f"{V}hr/employees/{emp(c, i).pk}/equipment/"
            f"{c.target['hana_equipment' if i else 'carol_equipment'].pk}"
        ),
        data=lambda c, i: {"note": "Checked"},
        writes=True,
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/notes"): Spec(
        "skip",
        reason="read by hr.note.manage in scope OR the people above the employee: test_hr_notes.py",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/notes"): Spec(
        "skip", reason="same rule as the list: test_hr_notes.py"
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/notes/rights"): Spec(
        "skip", reason="test_hr_notes.py"
    ),
    ("GET", "api/v1/hr/exit-types"): Spec(
        "org", "hr.exit.manage", path=lambda c, i: V + "hr/exit-types"
    ),
    ("POST", "api/v1/hr/exit-types"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: V + "hr/exit-types",
        data=lambda c, i: {"name": "Abandonment"},
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/hr/exit-types/<str:type_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/exit-types/{c.target['hr_exit_type'].pk}",
        data=lambda c, i: {"name": "Resigned"},
        writes=True,
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/exit"): Spec(
        "skip",
        reason="answers status none until an exit exists; scope, Administrator and privacy: "
        "test_hr_exits.py",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/exit"): Spec(
        "skip",
        reason="starts the one exit an employee may have: test_hr_exits.py covers permission, "
        "scope (404) and the Administrator (403)",
    ),
    ("PATCH", "api/v1/hr/employees/<str:employee_id>/exit"): Spec(
        "skip",
        reason="needs an exit and, for the private text, hr.private.update: test_hr_exits.py",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/exit/cancel"): Spec(
        "skip", reason="needs a planned exit: test_hr_exits.py"
    ),
    ("GET", "api/v1/hr/me/equipment"): Spec(
        "authenticated", path=lambda c, i: V + "hr/me/equipment"
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/history"): Spec(
        "record",
        "hr.history.view",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/history",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/history"): Spec(
        "record",
        "hr.history.manage",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/history",
        data=lambda c, i: {"kind": "note", "text": "Good start"},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/hr/me/history"): Spec("authenticated", path=lambda c, i: V + "hr/me/history"),
    ("GET", "api/v1/hr/onboarding/templates"): Spec(
        "org", "hr.onboarding.view", path=lambda c, i: V + "hr/onboarding/templates"
    ),
    ("POST", "api/v1/hr/onboarding/templates"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: V + "hr/onboarding/templates",
        data=lambda c, i: {
            "name": "Sales starter",
            "tasks": [{"title": "Meet the team", "assignee_rule": "line_manager"}],
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/hr/onboarding/templates/<str:template_id>"): Spec(
        "org",
        "hr.onboarding.view",
        path=lambda c, i: f"{V}hr/onboarding/templates/{c.target['hr_template'].pk}",
    ),
    ("PATCH", "api/v1/hr/onboarding/templates/<str:template_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/onboarding/templates/{c.target['hr_template'].pk}",
        data=lambda c, i: {"name": "Standard starter"},
        writes=True,
    ),
    ("DELETE", "api/v1/hr/onboarding/templates/<str:template_id>"): Spec(
        "org",
        "hr.field.manage",
        path=lambda c, i: f"{V}hr/onboarding/templates/{c.target['hr_spare_template'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/hr/employees/<str:employee_id>/onboarding"): Spec(
        "record",
        "hr.onboarding.view",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/onboarding",
    ),
    ("POST", "api/v1/hr/employees/<str:employee_id>/onboarding"): Spec(
        "record",
        "hr.onboarding.manage",
        path=lambda c, i: f"{V}hr/employees/{emp(c, i).pk}/onboarding",
        data=lambda c, i: {"template_id": str(c.target["hr_spare_template"].pk)},
        ok=201,
        writes=True,
    ),
    ("POST", "api/v1/hr/onboarding/checklists/<str:checklist_id>/cancel"): Spec(
        "record",
        "hr.onboarding.manage",
        path=lambda c, i: (
            f"{V}hr/onboarding/checklists/"
            f"{c.target['hana_checklist' if i else 'carol_checklist'].pk}/cancel"
        ),
        writes=True,
    ),
    ("PATCH", "api/v1/hr/onboarding/tasks/<str:task_id>"): Spec("skip", reason=HR),
    ("GET", "api/v1/hr/me/onboarding/tasks"): Spec(
        "authenticated", path=lambda c, i: V + "hr/me/onboarding/tasks"
    ),
    # Attendance (P2-D)
    ("GET", "api/v1/attendance/me/today"): Spec(
        "org", "attendance.record.checkin", path=lambda c, i: V + "attendance/me/today"
    ),
    ("POST", "api/v1/attendance/me/check-in"): Spec(
        "org",
        "attendance.record.checkin",
        path=lambda c, i: V + "attendance/me/check-in",
        data=lambda c, i: _bob_open(c, False),
        ok=201,
        reason="routine check-ins are not audited: the record is the trail",
    ),
    ("POST", "api/v1/attendance/me/check-out"): Spec(
        "org",
        "attendance.record.checkin",
        path=lambda c, i: V + "attendance/me/check-out",
        data=lambda c, i: _bob_open(c, True),
    ),
    ("GET", "api/v1/attendance/me/history"): Spec(
        "org", "attendance.record.checkin", path=lambda c, i: V + "attendance/me/history"
    ),
    ("GET", "api/v1/attendance/me/corrections"): Spec(
        "org", "attendance.correction.request", path=lambda c, i: V + "attendance/me/corrections"
    ),
    ("POST", "api/v1/attendance/me/corrections"): Spec(
        "org",
        "attendance.correction.request",
        path=lambda c, i: V + "attendance/me/corrections",
        data=lambda c, i: _correction_data(10),
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/attendance/me/corrections/<str:correction_id>"): Spec(
        "org",
        "attendance.correction.request",
        path=lambda c, i: f"{V}attendance/me/corrections/{c.target['bob_corr'].pk}",
    ),
    ("POST", "api/v1/attendance/me/corrections/<str:correction_id>/cancel"): Spec(
        "org",
        "attendance.correction.request",
        path=lambda c, i: f"{V}attendance/me/corrections/{c.target['bob_corr2'].pk}/cancel",
        writes=True,
    ),
    ("GET", "api/v1/attendance/board"): Spec(
        "list", "attendance.record.view", path=lambda c, i: V + "attendance/board"
    ),
    ("GET", "api/v1/attendance/employees/<str:employee_id>/history"): Spec(
        "record",
        "attendance.record.view",
        path=lambda c, i: f"{V}attendance/employees/{emp(c, i).pk}/history",
    ),
    ("POST", "api/v1/attendance/employees/<str:employee_id>/records"): Spec(
        "record",
        "attendance.record.manage",
        path=lambda c, i: f"{V}attendance/employees/{emp(c, i).pk}/records",
        data=lambda c, i: {
            "check_in_at": _days_ago(1, "09:00"),
            "check_out_at": _days_ago(1, "17:00"),
            "note": "No phone",
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/attendance/corrections"): Spec(
        "list", "attendance.record.view", path=lambda c, i: V + "attendance/corrections"
    ),
    ("POST", "api/v1/attendance/corrections"): Spec(
        "record",
        "attendance.record.manage",
        path=lambda c, i: V + "attendance/corrections",
        data=lambda c, i: {**_correction_data(12), "employee_id": str(emp(c, i).pk)},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/attendance/corrections/<str:correction_id>"): Spec(
        "record",
        "attendance.record.view",
        path=lambda c, i: (
            f"{V}attendance/corrections/{c.target['hana_corr' if i else 'carol_corr'].pk}"
        ),
    ),
    ("POST", "api/v1/attendance/corrections/<str:correction_id>/cancel"): Spec(
        "record",
        "attendance.record.manage",
        path=lambda c, i: (
            f"{V}attendance/corrections/{c.target['hana_corr' if i else 'carol_corr'].pk}/cancel"
        ),
        writes=True,
    ),
    ("GET", "api/v1/attendance/shifts"): Spec(
        "org", "attendance.shift.manage", path=lambda c, i: V + "attendance/shifts"
    ),
    ("POST", "api/v1/attendance/shifts"): Spec(
        "org",
        "attendance.shift.manage",
        path=lambda c, i: V + "attendance/shifts",
        data=lambda c, i: {"name": "Late", "start_time": "12:00", "end_time": "20:00"},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/attendance/shifts/<str:shift_id>"): Spec(
        "org",
        "attendance.shift.manage",
        path=lambda c, i: f"{V}attendance/shifts/{c.target['shift'].pk}",
    ),
    ("PATCH", "api/v1/attendance/shifts/<str:shift_id>"): Spec(
        "org",
        "attendance.shift.manage",
        path=lambda c, i: f"{V}attendance/shifts/{c.target['shift'].pk}",
        data=lambda c, i: {"break_minutes": 30},
        writes=True,
    ),
    ("DELETE", "api/v1/attendance/shifts/<str:shift_id>"): Spec(
        "org",
        "attendance.shift.manage",
        path=lambda c, i: f"{V}attendance/shifts/{c.target['spare_shift'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/attendance/shift-assignments"): Spec(
        "org", "attendance.shift.manage", path=lambda c, i: V + "attendance/shift-assignments"
    ),
    ("POST", "api/v1/attendance/shift-assignments"): Spec(
        "org",
        "attendance.shift.manage",
        path=lambda c, i: V + "attendance/shift-assignments",
        data=lambda c, i: {
            "employee_ids": [str(c.w.employees["carol"].pk)],
            "shift_id": str(c.target["shift"].pk),
            "valid_from": "2098-01-01",
        },
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/attendance/shift-assignments/<str:assignment_id>"): Spec(
        "org",
        "attendance.shift.manage",
        path=lambda c, i: f"{V}attendance/shift-assignments/{c.target['shift_assignment'].pk}",
        data=lambda c, i: {"valid_to": "2099-12-31"},
        writes=True,
    ),
    ("DELETE", "api/v1/attendance/shift-assignments/<str:assignment_id>"): Spec(
        "org",
        "attendance.shift.manage",
        path=lambda c, i: f"{V}attendance/shift-assignments/{c.target['shift_assignment'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/attendance/settings"): Spec(
        "org", "attendance.settings.manage", path=lambda c, i: V + "attendance/settings"
    ),
    ("PATCH", "api/v1/attendance/settings"): Spec(
        "org",
        "attendance.settings.manage",
        path=lambda c, i: V + "attendance/settings",
        data=lambda c, i: {"late_after_minutes": 10},
        writes=True,
    ),
    ("GET", "api/v1/attendance/policy"): Spec(
        "org", "attendance.settings.manage", path=lambda c, i: V + "attendance/policy"
    ),
    ("PUT", "api/v1/attendance/policy"): Spec(
        "org",
        "attendance.settings.manage",
        path=lambda c, i: V + "attendance/policy",
        data=lambda c, i: {"grace_minutes": 12},
        writes=True,
    ),
    ("GET", "api/v1/attendance/shifts/<str:shift_id>/policy"): Spec(
        "org",
        "attendance.settings.manage",
        path=lambda c, i: f"{V}attendance/shifts/{c.target['shift'].pk}/policy",
    ),
    ("PUT", "api/v1/attendance/shifts/<str:shift_id>/policy"): Spec(
        "org",
        "attendance.settings.manage",
        path=lambda c, i: f"{V}attendance/shifts/{c.target['shift'].pk}/policy",
        data=lambda c, i: {"grace_minutes": 12},
        writes=True,
    ),
    ("GET", "api/v1/attendance/me/explanations"): Spec(
        "authenticated", path=lambda c, i: V + "attendance/me/explanations"
    ),
    ("POST", "api/v1/attendance/me/explanations"): Spec(
        "skip", reason="own record only, any signed-in person: tests/test_attendance_policy.py"
    ),
    ("GET", "api/v1/attendance/explanations"): Spec(
        "list", "attendance.record.view", path=lambda c, i: V + "attendance/explanations"
    ),
    ("GET", "api/v1/attendance/geofences"): Spec(
        "org", "attendance.settings.manage", path=lambda c, i: V + "attendance/geofences"
    ),
    ("PUT", "api/v1/attendance/branches/<str:branch_id>/geofence"): Spec(
        "org",
        "attendance.settings.manage",
        path=lambda c, i: f"{V}attendance/branches/{c.w.branches['HQ'].pk}/geofence",
        data=lambda c, i: {"latitude": 23.78, "longitude": 90.41, "radius_m": 250},
        writes=True,
    ),
    ("DELETE", "api/v1/attendance/branches/<str:branch_id>/geofence"): Spec(
        "org",
        "attendance.settings.manage",
        path=lambda c, i: f"{V}attendance/branches/{c.w.branches['HQ'].pk}/geofence",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/attendance/reports/monthly"): Spec(
        "list", "attendance.report.view", path=lambda c, i: V + "attendance/reports/monthly"
    ),
    ("GET", "api/v1/attendance/reports/monthly/export"): Spec(
        "list",
        "attendance.report.view",
        path=lambda c, i: V + "attendance/reports/monthly/export",
    ),
    ("GET", "api/v1/attendance/inputs"): Spec(
        "list", "attendance.report.view", path=lambda c, i: V + "attendance/inputs"
    ),
    # payroll (Phase 3): sensitive; the Administrator holds none of these permissions
    **{
        (m, f"api/v1/{route}"): Spec("skip", reason=reason)
        for m, route, reason in (
            ("POST", "payroll/imports", "covered by test_payroll_imports.py (multipart upload)"),
            (
                "POST",
                "payroll/imports/<str:batch_id>/validate",
                "covered by test_payroll_imports.py (reads the stored file)",
            ),
            (
                "POST",
                "payroll/imports/<str:batch_id>/commit",
                "covered by test_payroll_imports.py (reads the stored file)",
            ),
            (
                "GET",
                "payroll/employees/<str:employee_id>/pf-ledger",
                "covered by test_payroll_statutory.py (own or scoped; others get 404)",
            ),
            (
                "GET",
                "payroll/employees/<str:employee_id>/payslips",
                "covered by test_payroll_payslips.py (own or scoped; others get 404)",
            ),
            (
                "GET",
                "payroll/payslips/<str:payslip_id>",
                "covered by test_payroll_payslips.py (own or scoped; others get 404)",
            ),
            (
                "GET",
                "payroll/payslips/<str:payslip_id>/download",
                "covered by test_payroll_payslips.py (needs a stored PDF)",
            ),
        )
    },
    ("GET", "api/v1/payroll/components"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/components"
    ),
    ("POST", "api/v1/payroll/components"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/components",
        data=lambda c, i: {
            "code": "NEW1",
            "name": "New",
            "kind": "earning",
            "calculation": "fixed",
            "default_amount": "10",
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/payroll/components/<str:component_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/components/{c.target['pay_component'].pk}",
    ),
    ("PATCH", "api/v1/payroll/components/<str:component_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/components/{c.target['pay_component'].pk}",
        data=lambda c, i: {"name": "Renamed"},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/components/<str:component_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/components/{c.target['pay_spare_component'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/settlement-settings"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/settlement-settings"
    ),
    ("PATCH", "api/v1/payroll/settlement-settings"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/settlement-settings",
        data=lambda c, i: {"notice_days": 21},
        writes=True,
    ),
    ("GET", "api/v1/payroll/settlements"): Spec(
        "skip",
        reason="the preparers (payroll.settlement.manage) and the approvers "
        "(payroll.salary.approve) decide in the handler, the Administrator gets 403: "
        "tests/test_payroll_settlement.py",
    ),
    ("POST", "api/v1/payroll/settlements"): Spec(
        "skip",
        reason="needs an employee with an exit; nobody prepares their own: "
        "tests/test_payroll_settlement.py covers permission, own record and the Administrator",
    ),
    ("GET", "api/v1/payroll/settlements/<str:settlement_id>"): Spec(
        "skip",
        reason="the preparer, an approver or the employee (once approved): "
        "tests/test_payroll_settlement.py",
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/calculate"): Spec(
        "skip", reason="needs a draft settlement: tests/test_payroll_settlement.py"
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/manual"): Spec(
        "skip", reason="needs a draft settlement: tests/test_payroll_settlement.py"
    ),
    ("DELETE", "api/v1/payroll/settlements/<str:settlement_id>/manual/<str:line_id>"): Spec(
        "skip", reason="needs a draft settlement: tests/test_payroll_settlement.py"
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/notice-waiver"): Spec(
        "skip", reason="needs a draft settlement: tests/test_payroll_settlement.py"
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/submit"): Spec(
        "skip", reason="needs a draft settlement: tests/test_payroll_settlement.py"
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/approve"): Spec(
        "skip",
        reason="needs a submitted settlement and a second person: "
        "tests/test_payroll_settlement.py (maker-checker, own record, permission)",
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/reject"): Spec(
        "skip",
        reason="needs a submitted settlement and a second person: test_payroll_settlement.py",
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/cancel"): Spec(
        "skip", reason="needs a draft settlement: tests/test_payroll_settlement.py"
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/pay"): Spec(
        "skip", reason="needs an approved settlement: tests/test_payroll_settlement.py"
    ),
    ("GET", "api/v1/payroll/settlements/<str:settlement_id>/pdf"): Spec(
        "skip", reason="same rule as the detail: tests/test_payroll_settlement.py"
    ),
    ("GET", "api/v1/payroll/settlements/<str:settlement_id>/payment-files"): Spec(
        "skip",
        reason="needs a settlement and payroll.payment_file.export: test_payroll_settlement.py",
    ),
    ("POST", "api/v1/payroll/settlements/<str:settlement_id>/payment-files"): Spec(
        "skip", reason="needs an approved settlement and a layout: test_payroll_settlement.py"
    ),
    (
        "GET",
        "api/v1/payroll/settlements/<str:settlement_id>/payment-files/<str:export_id>/download",
    ): Spec("skip", reason="needs a stored file and the export right: test_payroll_settlement.py"),
    ("GET", "api/v1/payroll/me/settlement"): Spec(
        "skip", reason="own record only, once approved (404 otherwise): test_payroll_settlement.py"
    ),
    ("GET", "api/v1/payroll/me/settlement/pdf"): Spec(
        "skip", reason="own record only, once approved (404 otherwise): test_payroll_settlement.py"
    ),
    ("GET", "api/v1/payroll/settings"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/settings"
    ),
    ("PUT", "api/v1/payroll/settings"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/settings",
        data=lambda c, i: {"overtime_method": "basic_ratio", "overtime_multiplier": "1.5"},
        writes=True,
    ),
    ("POST", "api/v1/payroll/settings/overtime-rules"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/settings/overtime-rules",
        data=lambda c, i: {"job_title": "New Position", "rate": "120"},
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/payroll/settings/overtime-rules/<str:rule_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/settings/overtime-rules/{c.target['pay_overtime_rule'].pk}",
        data=lambda c, i: {"multiplier": "2"},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/settings/overtime-rules/<str:rule_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: (
            f"{V}payroll/settings/overtime-rules/{c.target['pay_spare_overtime_rule'].pk}"
        ),
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/settings/statutory"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/settings/statutory"
    ),
    ("PUT", "api/v1/payroll/settings/statutory"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/settings/statutory",
        data=lambda c, i: {"gratuity": {"min_years": 6}},
        writes=True,
    ),
    ("GET", "api/v1/payroll/settings/attendance-effects"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/settings/attendance-effects",
    ),
    ("PUT", "api/v1/payroll/settings/attendance-effects"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/settings/attendance-effects",
        data=lambda c, i: {"late": {"free": 1}},
        writes=True,
    ),
    ("GET", "api/v1/payroll/tax-years"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/tax-years"
    ),
    ("POST", "api/v1/payroll/tax-years"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/tax-years",
        data=lambda c, i: {
            "label": "2040-41",
            "start_date": "2040-07-01",
            "end_date": "2041-06-30",
            "slabs": [{"up_to": "1000", "rate": "0"}, {"up_to": None, "rate": "5"}],
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/payroll/tax-years/<str:year_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/tax-years/{c.target['pay_tax_year'].pk}",
    ),
    ("PATCH", "api/v1/payroll/tax-years/<str:year_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/tax-years/{c.target['pay_tax_year'].pk}",
        data=lambda c, i: {"minimum_tax": "10"},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/tax-years/<str:year_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/tax-years/{c.target['pay_spare_tax_year'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/bonus-types"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/bonus-types"
    ),
    ("POST", "api/v1/payroll/bonus-types"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/bonus-types",
        data=lambda c, i: {"name": "Matrix bonus", "calculation": "fixed", "value": "10"},
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/payroll/bonus-types/<str:bonus_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/bonus-types/{c.target['pay_bonus_type'].pk}",
        data=lambda c, i: {"value": "20"},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/bonus-types/<str:bonus_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/bonus-types/{c.target['pay_spare_bonus_type'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/employees/<str:employee_id>/tax-declarations"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/employees/{c.target['hana'].pk}/tax-declarations",
    ),
    ("PUT", "api/v1/payroll/employees/<str:employee_id>/tax-declarations/<str:year_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: (
            f"{V}payroll/employees/{c.target['hana'].pk}"
            f"/tax-declarations/{c.target['pay_tax_year'].pk}"
        ),
        data=lambda c, i: {"investment": "100"},
        writes=True,
    ),
    ("GET", "api/v1/payroll/employees/<str:employee_id>/gratuity"): Spec(
        "record",
        "payroll.run.view",
        path=lambda c, i: f"{V}payroll/employees/{emp(c, i).pk}/gratuity",
    ),
    ("GET", "api/v1/payroll/gratuity"): Spec(
        "list", "payroll.run.view", path=lambda c, i: V + "payroll/gratuity"
    ),
    ("GET", "api/v1/payroll/structures"): Spec(
        "org", "payroll.structure.manage", path=lambda c, i: V + "payroll/structures"
    ),
    ("POST", "api/v1/payroll/structures"): Spec(
        "org",
        "payroll.structure.manage",
        path=lambda c, i: V + "payroll/structures",
        data=lambda c, i: {"name": "Second", "lines": []},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/payroll/structures/<str:structure_id>"): Spec(
        "org",
        "payroll.structure.manage",
        path=lambda c, i: f"{V}payroll/structures/{c.target['pay_structure'].pk}",
    ),
    ("PATCH", "api/v1/payroll/structures/<str:structure_id>"): Spec(
        "org",
        "payroll.structure.manage",
        path=lambda c, i: f"{V}payroll/structures/{c.target['pay_structure'].pk}",
        data=lambda c, i: {"description": "Updated"},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/structures/<str:structure_id>"): Spec(
        "org",
        "payroll.structure.manage",
        path=lambda c, i: f"{V}payroll/structures/{c.target['pay_spare_structure'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/salaries"): Spec(
        "list", "payroll.salary.view", path=lambda c, i: V + "payroll/salaries"
    ),
    ("GET", "api/v1/payroll/employees/<str:employee_id>/salary"): Spec(
        "record",
        "payroll.salary.view",
        path=lambda c, i: f"{V}payroll/employees/{emp(c, i).pk}/salary",
    ),
    ("POST", "api/v1/payroll/employees/<str:employee_id>/salary"): Spec(
        "record",
        "payroll.salary.manage",
        path=lambda c, i: f"{V}payroll/employees/{emp(c, i).pk}/salary",
        data=lambda c, i: {
            "structure_id": str(c.target["pay_structure"].pk),
            "basic": "1000",
            "effective_from": "2032-01-01",
            "reason": "Matrix check",
        },
        ok=202,
        writes=True,
    ),
    ("GET", "api/v1/payroll/salary-changes"): Spec(
        "authenticated", path=lambda c, i: V + "payroll/salary-changes"
    ),
    ("POST", "api/v1/payroll/salary-changes/<str:change_id>/approve"): Spec(
        "skip",
        reason="needs a pending change and a second person; tests/test_salary_changes.py covers "
        "the matrix (permission, scope, requester, own salary)",
    ),
    ("POST", "api/v1/payroll/salary-changes/<str:change_id>/reject"): Spec(
        "skip", reason="see the approve route: tests/test_salary_changes.py"
    ),
    ("POST", "api/v1/payroll/salary-changes/<str:change_id>/cancel"): Spec(
        "skip", reason="only the requester may withdraw: tests/test_salary_changes.py"
    ),
    ("GET", "api/v1/payroll/payment-institutions"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/payment-institutions"
    ),
    ("POST", "api/v1/payroll/payment-institutions"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/payment-institutions",
        data=lambda c, i: {"kind": "bank", "name": "Matrix Bank"},
        ok=201,
        writes=True,
    ),
    ("PATCH", "api/v1/payroll/payment-institutions/<str:institution_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/payment-institutions/{c.target['pay_institution'].pk}",
        data=lambda c, i: {"routing_number": "987654321"},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/payment-institutions/<str:institution_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/payment-institutions/{c.target['pay_spare_institution'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/payment-file-options"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/payment-file-options"
    ),
    ("GET", "api/v1/payroll/payment-layouts"): Spec(
        "org", "payroll.component.manage", path=lambda c, i: V + "payroll/payment-layouts"
    ),
    ("POST", "api/v1/payroll/payment-layouts"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/payment-layouts",
        data=lambda c, i: {
            "name": "Matrix layout",
            "applies_to": "bank",
            "spec": {"columns": [{"field": "amount"}]},
        },
        ok=201,
        writes=True,
    ),
    ("POST", "api/v1/payroll/payment-layouts/preview"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/payment-layouts/preview",
        data=lambda c, i: {"applies_to": "bank", "spec": {"columns": [{"field": "amount"}]}},
    ),
    ("POST", "api/v1/payroll/payment-layouts/examples"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: V + "payroll/payment-layouts/examples",
        writes=True,
    ),
    ("GET", "api/v1/payroll/payment-layouts/<str:layout_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/payment-layouts/{c.target['pay_layout'].pk}",
    ),
    ("PATCH", "api/v1/payroll/payment-layouts/<str:layout_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/payment-layouts/{c.target['pay_layout'].pk}",
        data=lambda c, i: {"is_active": True},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/payment-layouts/<str:layout_id>"): Spec(
        "org",
        "payroll.component.manage",
        path=lambda c, i: f"{V}payroll/payment-layouts/{c.target['pay_spare_layout'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/employees/<str:employee_id>/payment-method"): Spec(
        "record",
        "payroll.salary.view",
        path=lambda c, i: f"{V}payroll/employees/{emp(c, i).pk}/payment-method",
    ),
    ("POST", "api/v1/payroll/employees/<str:employee_id>/payment-method"): Spec(
        "record",
        "payroll.salary.manage",
        path=lambda c, i: f"{V}payroll/employees/{emp(c, i).pk}/payment-method",
        data=lambda c, i: {
            "kind": "cash",
            "effective_from": "2032-01-01",
            "reason": "Matrix check",
        },
        ok=202,
        writes=True,
    ),
    ("GET", "api/v1/payroll/me/payment-method"): Spec(
        "skip", reason="own record only (404 without an employee link): test_payment_files.py"
    ),
    ("GET", "api/v1/payroll/payment-method-changes"): Spec(
        "authenticated", path=lambda c, i: V + "payroll/payment-method-changes"
    ),
    ("POST", "api/v1/payroll/payment-method-changes/<str:change_id>/approve"): Spec(
        "skip",
        reason="needs a pending change and a second person; tests/test_payment_files.py covers "
        "the rules (permission, requester, own record)",
    ),
    ("POST", "api/v1/payroll/payment-method-changes/<str:change_id>/reject"): Spec(
        "skip", reason="see the approve route: tests/test_payment_files.py"
    ),
    ("POST", "api/v1/payroll/payment-method-changes/<str:change_id>/cancel"): Spec(
        "skip", reason="only the requester may withdraw: tests/test_payment_files.py"
    ),
    ("GET", "api/v1/payroll/runs/<str:run_id>/payment-files"): Spec(
        "org",
        "payroll.payment_file.export",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_final'].pk}/payment-files",
    ),
    ("POST", "api/v1/payroll/runs/<str:run_id>/payment-files"): Spec(
        "org",
        "payroll.payment_file.export",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_final'].pk}/payment-files",
        data=lambda c, i: {"layout_id": str(c.target["pay_layout"].pk)},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/payroll/runs/<str:run_id>/payment-files/<str:export_id>/download"): Spec(
        "skip", reason="needs a stored file and a person who made it: test_payment_files.py"
    ),
    ("GET", "api/v1/payroll/runs"): Spec(
        "org", "payroll.run.view", path=lambda c, i: V + "payroll/runs"
    ),
    ("POST", "api/v1/payroll/runs"): Spec(
        "org",
        "payroll.run.process",
        path=lambda c, i: V + "payroll/runs",
        data=lambda c, i: {"year": 2031, "month": 4},
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/payroll/runs/<str:run_id>"): Spec(
        "org",
        "payroll.run.view",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_run'].pk}",
    ),
    ("DELETE", "api/v1/payroll/runs/<str:run_id>"): Spec(
        "org",
        "payroll.run.process",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_run'].pk}",
        ok=204,
        writes=True,
    ),
    ("POST", "api/v1/payroll/runs/<str:run_id>/calculate"): Spec(
        "org",
        "payroll.run.process",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_run'].pk}/calculate",
        writes=True,
    ),
    ("POST", "api/v1/payroll/runs/<str:run_id>/finalize"): Spec(
        "org",
        "payroll.run.finalize",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_run'].pk}/finalize",
        data=lambda c, i: {},
        writes=True,
    ),
    ("POST", "api/v1/payroll/runs/<str:run_id>/publish"): Spec(
        "org",
        "payroll.run.finalize",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_final'].pk}/publish",
        ok=202,
        writes=True,
    ),
    ("GET", "api/v1/payroll/runs/<str:run_id>/lines"): Spec(
        "list",
        "payroll.run.view",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_run'].pk}/lines",
    ),
    ("GET", "api/v1/payroll/runs/<str:run_id>/lines/<str:line_id>"): Spec(
        "record",
        "payroll.run.view",
        path=lambda c, i: (
            f"{V}payroll/runs/{c.target['pay_run'].pk}/lines/"
            f"{c.target['pay_line_hana' if i else 'pay_line_carol'].pk}"
        ),
    ),
    ("GET", "api/v1/payroll/runs/<str:run_id>/adjustments"): Spec(
        "list",
        "payroll.run.view",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_run'].pk}/adjustments",
    ),
    ("POST", "api/v1/payroll/runs/<str:run_id>/adjustments"): Spec(
        "org",
        "payroll.run.process",
        path=lambda c, i: f"{V}payroll/runs/{c.target['pay_run'].pk}/adjustments",
        data=lambda c, i: {
            "employee_id": str(c.target["hana"].pk),
            "kind": "earning",
            "label": "Bonus",
            "amount": "100",
        },
        ok=201,
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/runs/<str:run_id>/adjustments/<str:adjustment_id>"): Spec(
        "org",
        "payroll.run.process",
        path=lambda c, i: (
            f"{V}payroll/runs/{c.target['pay_run'].pk}/adjustments/{c.target['pay_adjustment'].pk}"
        ),
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/periods/<str:month>/inputs"): Spec(
        "list", "payroll.input.manage", path=lambda c, i: V + "payroll/periods/2031-03/inputs"
    ),
    ("PUT", "api/v1/payroll/periods/<str:month>/inputs"): Spec(
        "record",
        "payroll.input.manage",
        path=lambda c, i: V + "payroll/periods/2031-03/inputs",
        data=lambda c, i: {"rows": [{"employee_id": str(emp(c, i).pk), "absent_days": "1"}]},
        writes=True,
    ),
    ("GET", "api/v1/payroll/import-fields"): Spec(
        "org", "payroll.import.manage", path=lambda c, i: V + "payroll/import-fields"
    ),
    ("GET", "api/v1/payroll/imports/sample"): Spec(
        "org",
        "payroll.import.manage",
        path=lambda c, i: V + "payroll/imports/sample?kind=attendance",
    ),
    ("GET", "api/v1/payroll/import-templates"): Spec(
        "org", "payroll.import.manage", path=lambda c, i: V + "payroll/import-templates"
    ),
    ("POST", "api/v1/payroll/import-templates"): Spec(
        "org",
        "payroll.import.manage",
        path=lambda c, i: V + "payroll/import-templates",
        data=lambda c, i: {
            "name": "Second template",
            "kind": "attendance",
            "column_mapping": {"employee_code": "Code", "present_days": "Present"},
        },
        ok=201,
        writes=True,
    ),
    ("GET", "api/v1/payroll/import-templates/<str:template_id>"): Spec(
        "org",
        "payroll.import.manage",
        path=lambda c, i: f"{V}payroll/import-templates/{c.target['pay_template'].pk}",
    ),
    ("PATCH", "api/v1/payroll/import-templates/<str:template_id>"): Spec(
        "org",
        "payroll.import.manage",
        path=lambda c, i: f"{V}payroll/import-templates/{c.target['pay_template'].pk}",
        data=lambda c, i: {"name": "Renamed template"},
        writes=True,
    ),
    ("DELETE", "api/v1/payroll/import-templates/<str:template_id>"): Spec(
        "org",
        "payroll.import.manage",
        path=lambda c, i: f"{V}payroll/import-templates/{c.target['pay_template'].pk}",
        ok=204,
        writes=True,
    ),
    ("GET", "api/v1/payroll/imports"): Spec(
        "org", "payroll.import.manage", path=lambda c, i: V + "payroll/imports"
    ),
    ("GET", "api/v1/payroll/imports/<str:batch_id>"): Spec(
        "org",
        "payroll.import.manage",
        path=lambda c, i: f"{V}payroll/imports/{c.target['pay_batch'].pk}",
    ),
    ("GET", "api/v1/payroll/me/payslips"): Spec(
        "authenticated", path=lambda c, i: V + "payroll/me/payslips"
    ),
    ("GET", "api/v1/payroll/reports/run-summary"): Spec(
        "list",
        "payroll.report.view",
        path=lambda c, i: f"{V}payroll/reports/run-summary?run={c.target['pay_run'].pk}",
    ),
    ("GET", "api/v1/payroll/reports/components"): Spec(
        "list",
        "payroll.report.view",
        path=lambda c, i: f"{V}payroll/reports/components?run={c.target['pay_run'].pk}",
    ),
    ("GET", "api/v1/payroll/reports/month-over-month"): Spec(
        "list", "payroll.report.view", path=lambda c, i: V + "payroll/reports/month-over-month"
    ),
    ("GET", "api/v1/payroll/reports/export"): Spec(
        "list",
        "payroll.report.view",
        path=lambda c, i: f"{V}payroll/reports/export?report=lines&run={c.target['pay_run'].pk}",
    ),
}


REQ = "covered by test_requisitions.py (multipart upload)"
OBJECT = (
    "covered by test_tasks.py, test_projects.py and test_forms.py (opened by id; creator, "
    "assignee, watcher, member or scope; everyone else gets 404)"
)


def _p4(
    method: str, route: str, kind: str, permission: str = "", **kw: Any
) -> tuple[tuple[str, str], Spec]:
    return (method, f"api/v1/{route}"), Spec(kind, permission, **kw)


def _phase4_specs() -> dict[tuple[str, str], Spec]:
    def t(c: Ctx, name: str) -> Any:
        return c.target[name].pk

    rows = [
        # requisitions: types
        _p4(
            "GET", "requisitions/types", "authenticated", path=lambda c, i: V + "requisitions/types"
        ),
        _p4(
            "POST",
            "requisitions/types",
            "org",
            "requisitions.type.manage",
            path=lambda c, i: V + "requisitions/types",
            data=lambda c, i: {"name": "Another"},
            ok=201,
            writes=True,
        ),
        _p4(
            "GET",
            "requisitions/types/<str:type_id>",
            "authenticated",
            path=lambda c, i: f"{V}requisitions/types/{t(c, 'req_type')}",
        ),
        _p4(
            "PATCH",
            "requisitions/types/<str:type_id>",
            "org",
            "requisitions.type.manage",
            path=lambda c, i: f"{V}requisitions/types/{t(c, 'req_type')}",
            data=lambda c, i: {"description": "Changed"},
            writes=True,
        ),
        _p4(
            "DELETE",
            "requisitions/types/<str:type_id>",
            "org",
            "requisitions.type.manage",
            path=lambda c, i: f"{V}requisitions/types/{t(c, 'req_spare_type')}",
            ok=204,
            writes=True,
        ),
        # requisitions: mine (Bob)
        _p4(
            "GET",
            "requisitions/me",
            "org",
            "requisitions.request.create",
            path=lambda c, i: V + "requisitions/me",
        ),
        _p4(
            "POST",
            "requisitions/me",
            "org",
            "requisitions.request.create",
            path=lambda c, i: V + "requisitions/me",
            data=lambda c, i: {"requisition_type_id": str(t(c, "req_type")), "title": "Chairs"},
            ok=201,
            writes=True,
        ),
        _p4(
            "GET",
            "requisitions/me/<str:requisition_id>",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_draft')}",
        ),
        _p4(
            "GET",
            "requisitions/me/<str:requisition_id>/pdf",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_draft')}/pdf",
        ),
        _p4(
            "PATCH",
            "requisitions/me/<str:requisition_id>",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_draft')}",
            data=lambda c, i: {"title": "Better chairs"},
            writes=True,
        ),
        _p4(
            "DELETE",
            "requisitions/me/<str:requisition_id>",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_draft')}",
            ok=204,
            writes=True,
        ),
        _p4(
            "POST",
            "requisitions/me/<str:requisition_id>/submit",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_draft')}/submit",
            writes=True,
        ),
        _p4(
            "POST",
            "requisitions/me/<str:requisition_id>/cancel",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_draft')}/cancel",
            writes=True,
        ),
        _p4(
            "POST",
            "requisitions/me/<str:requisition_id>/resubmit",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_rejected_req')}/resubmit",
            ok=201,
            writes=True,
        ),
        _p4("POST", "requisitions/me/<str:requisition_id>/attachments", "skip", reason=REQ),
        _p4(
            "POST",
            "requisitions/me/<str:requisition_id>/comments",
            "org",
            "requisitions.request.create",
            path=lambda c, i: f"{V}requisitions/me/{t(c, 'bob_sent_req')}/comments",
            data=lambda c, i: {"body": "Any news?"},
            ok=201,
            writes=True,
        ),
        # requisitions: in scope
        _p4(
            "GET",
            "requisitions/reports/summary",
            "list",
            "requisitions.report.view",
            path=lambda c, i: V + "requisitions/reports/summary",
        ),
        _p4(
            "GET",
            "requisitions/reports/summary/export",
            "list",
            "requisitions.report.view",
            path=lambda c, i: V + "requisitions/reports/summary/export",
        ),
        _p4(
            "GET",
            "requisitions",
            "list",
            "requisitions.request.view",
            path=lambda c, i: V + "requisitions",
        ),
        _p4(
            "GET",
            "requisitions/<str:requisition_id>",
            "record",
            "requisitions.request.view",
            path=lambda c, i: f"{V}requisitions/{t(c, 'hana_req' if i else 'carol_req')}",
        ),
        _p4(
            "GET",
            "requisitions/<str:requisition_id>/pdf",
            "record",
            "requisitions.request.view",
            path=lambda c, i: f"{V}requisitions/{t(c, 'hana_req' if i else 'carol_req')}/pdf",
        ),
        _p4(
            "POST",
            "requisitions/<str:requisition_id>/comments",
            "record",
            "requisitions.request.view",
            path=lambda c, i: f"{V}requisitions/{t(c, 'hana_req' if i else 'carol_req')}/comments",
            data=lambda c, i: {"body": "Noted"},
            ok=201,
            writes=True,
        ),
        _p4(
            "POST",
            "requisitions/<str:requisition_id>/fulfil",
            "record",
            "requisitions.request.fulfil",
            path=lambda c, i: (
                f"{V}requisitions/{t(c, 'hana_ok_req' if i else 'carol_ok_req')}/fulfil"
            ),
            writes=True,
        ),
        # tasks
        _p4("GET", "tasks", "list", "tasks.task.view", path=lambda c, i: V + "tasks"),
        _p4(
            "POST",
            "tasks",
            "org",
            "tasks.task.create",
            path=lambda c, i: V + "tasks",
            data=lambda c, i: {"title": "Water the plants"},
            ok=201,
            writes=True,
        ),
        _p4("GET", "tasks/me", "org", "tasks.task.create", path=lambda c, i: V + "tasks/me"),
        _p4(
            "GET",
            "tasks/assignable",
            "org",
            "tasks.task.create",
            path=lambda c, i: V + "tasks/assignable",
        ),
        _p4("GET", "tasks/lists", "org", "tasks.task.create", path=lambda c, i: V + "tasks/lists"),
        _p4(
            "POST",
            "tasks/lists",
            "org",
            "tasks.task.create",
            path=lambda c, i: V + "tasks/lists",
            data=lambda c, i: {"name": "Errands"},
            ok=201,
            writes=True,
        ),
        _p4(
            "PUT",
            "tasks/lists",
            "org",
            "tasks.task.create",
            path=lambda c, i: V + "tasks/lists",
            data=lambda c, i: {"list_ids": [str(t(c, "bob_list_spare")), str(t(c, "bob_list"))]},
            writes=True,
        ),
        _p4(
            "PATCH",
            "tasks/lists/<str:list_id>",
            "org",
            "tasks.task.create",
            path=lambda c, i: f"{V}tasks/lists/{t(c, 'bob_list')}",
            data=lambda c, i: {"name": "Renamed"},
            writes=True,
        ),
        _p4(
            "DELETE",
            "tasks/lists/<str:list_id>",
            "org",
            "tasks.task.create",
            path=lambda c, i: f"{V}tasks/lists/{t(c, 'bob_list_spare')}",
            ok=204,
            writes=True,
        ),
        _p4(
            "POST",
            "tasks/lists/<str:list_id>/items",
            "org",
            "tasks.task.create",
            path=lambda c, i: f"{V}tasks/lists/{t(c, 'bob_list_spare')}/items",
            data=lambda c, i: {"task_id": str(t(c, "bob_task"))},
            writes=True,
        ),
        _p4(
            "PUT",
            "tasks/lists/<str:list_id>/items",
            "org",
            "tasks.task.create",
            path=lambda c, i: f"{V}tasks/lists/{t(c, 'bob_list')}/items",
            data=lambda c, i: {"task_ids": [str(t(c, "bob_task"))]},
            ok=204,
            writes=True,
        ),
        _p4(
            "DELETE",
            "tasks/lists/<str:list_id>/items/<str:task_id>",
            "org",
            "tasks.task.create",
            path=lambda c, i: f"{V}tasks/lists/{t(c, 'bob_list')}/items/{t(c, 'bob_task')}",
            ok=204,
            writes=True,
        ),
        _p4(
            "GET",
            "tasks/reports/summary",
            "list",
            "tasks.report.view",
            path=lambda c, i: V + "tasks/reports/summary",
        ),
        _p4(
            "GET",
            "tasks/reports/summary/export",
            "list",
            "tasks.report.view",
            path=lambda c, i: V + "tasks/reports/summary/export",
        ),
        _p4("GET", "tasks/<str:task_id>", "skip", reason=OBJECT),
        _p4("PATCH", "tasks/<str:task_id>", "skip", reason=OBJECT),
        _p4("DELETE", "tasks/<str:task_id>", "skip", reason=OBJECT),
        _p4("POST", "tasks/<str:task_id>/comments", "skip", reason=OBJECT),
        _p4("POST", "tasks/<str:task_id>/attachments", "skip", reason=OBJECT),
        # projects
        _p4("GET", "projects", "authenticated", path=lambda c, i: V + "projects"),
        _p4(
            "POST",
            "projects",
            "org",
            "projects.project.create",
            path=lambda c, i: V + "projects",
            data=lambda c, i: {"name": "Launch"},
            ok=201,
            writes=True,
        ),
        _p4("GET", "projects/people", "authenticated", path=lambda c, i: V + "projects/people"),
        _p4(
            "GET",
            "projects/reports/summary",
            "list",
            "projects.report.view",
            path=lambda c, i: V + "projects/reports/summary",
        ),
        _p4(
            "GET",
            "projects/reports/summary/export",
            "list",
            "projects.report.view",
            path=lambda c, i: V + "projects/reports/summary/export",
        ),
        *[
            _p4(m, f"projects/<str:project_id>{tail}", "skip", reason=OBJECT)
            for m, tail in (
                ("GET", ""),
                ("PATCH", ""),
                ("DELETE", ""),
                ("POST", "/members"),
                ("PATCH", "/members/<str:employee_id>"),
                ("DELETE", "/members/<str:employee_id>"),
                ("POST", "/milestones"),
                ("PATCH", "/milestones/<str:milestone_id>"),
                ("DELETE", "/milestones/<str:milestone_id>"),
                ("GET", "/tasks"),
                ("POST", "/tasks"),
                ("GET", "/board"),
            )
        ],
        # forms
        _p4("GET", "forms", "org", "forms.form.manage", path=lambda c, i: V + "forms"),
        _p4(
            "POST",
            "forms",
            "org",
            "forms.form.manage",
            path=lambda c, i: V + "forms",
            data=lambda c, i: {"name": "Survey"},
            ok=201,
            writes=True,
        ),
        _p4(
            "GET",
            "forms/access-levels",
            "org",
            "forms.form.manage",
            path=lambda c, i: V + "forms/access-levels",
        ),
        _p4(
            "GET",
            "forms/<str:form_id>",
            "org",
            "forms.form.manage",
            path=lambda c, i: f"{V}forms/{t(c, 'form_open')}",
        ),
        _p4(
            "PATCH",
            "forms/<str:form_id>",
            "org",
            "forms.form.manage",
            path=lambda c, i: f"{V}forms/{t(c, 'form_open')}",
            data=lambda c, i: {"description": "Changed"},
            writes=True,
        ),
        _p4(
            "DELETE",
            "forms/<str:form_id>",
            "org",
            "forms.form.manage",
            path=lambda c, i: f"{V}forms/{t(c, 'form_spare')}",
            ok=204,
            writes=True,
        ),
        _p4(
            "GET",
            "forms/open",
            "org",
            "forms.submission.create",
            path=lambda c, i: V + "forms/open",
        ),
        _p4(
            "GET",
            "forms/open/<str:form_id>",
            "org",
            "forms.submission.create",
            path=lambda c, i: f"{V}forms/open/{t(c, 'form_open')}",
        ),
        _p4(
            "POST",
            "forms/open/<str:form_id>",
            "org",
            "forms.submission.create",
            path=lambda c, i: f"{V}forms/open/{t(c, 'form_open')}",
            data=lambda c, i: {"values": {"subject": "Hello"}},
            ok=201,
            writes=True,
        ),
        _p4(
            "GET",
            "forms/me/submissions",
            "org",
            "forms.submission.create",
            path=lambda c, i: V + "forms/me/submissions",
        ),
        _p4(
            "GET",
            "forms/me/submissions/<str:submission_id>",
            "org",
            "forms.submission.create",
            path=lambda c, i: f"{V}forms/me/submissions/{t(c, 'bob_sub')}",
        ),
        _p4(
            "POST",
            "forms/me/submissions/<str:submission_id>/cancel",
            "org",
            "forms.submission.create",
            path=lambda c, i: f"{V}forms/me/submissions/{t(c, 'bob_waiting_sub')}/cancel",
            writes=True,
        ),
        _p4(
            "GET",
            "forms/submissions",
            "list",
            "forms.submission.view",
            path=lambda c, i: V + "forms/submissions",
        ),
        _p4(
            "GET",
            "forms/submissions/export",
            "list",
            "forms.submission.view",
            path=lambda c, i: f"{V}forms/submissions/export?form={t(c, 'form_open')}",
        ),
        _p4(
            "GET",
            "forms/submissions/<str:submission_id>",
            "record",
            "forms.submission.view",
            path=lambda c, i: f"{V}forms/submissions/{t(c, 'hana_sub' if i else 'carol_sub')}",
        ),
    ]
    return dict(rows)


MATRIX.update(_phase4_specs())


def _finance_specs() -> dict[tuple[str, str], Spec]:
    def t(c: Ctx, name: str) -> Any:
        return c.target[name].pk

    def f(method: str, route: str, kind: str, permission: str = "", **kw: Any) -> Any:
        return _p4(method, f"finance/{route}", kind, permission, **kw)

    def when(days: int) -> str:
        return (dt.date.today() + dt.timedelta(days=days)).isoformat()

    def item(c: Ctx) -> dict[str, Any]:
        return {
            "date": when(-1),
            "category_id": str(t(c, "fin_category")),
            "description": "Taxi",
            "amount": "40",
        }

    def pick(c: Ctx, inside: bool, mine: str, other: str) -> Any:
        return t(c, mine if inside else other)

    rows = [
        # categories and settings
        f("GET", "categories", "authenticated", path=lambda c, i: V + "finance/categories"),
        f(
            "POST",
            "categories",
            "org",
            "finance.category.manage",
            path=lambda c, i: V + "finance/categories",
            data=lambda c, i: {"name": "Gifts", "code": "gifts"},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "categories/<str:category_id>",
            "authenticated",
            path=lambda c, i: f"{V}finance/categories/{t(c, 'fin_category')}",
        ),
        f(
            "PATCH",
            "categories/<str:category_id>",
            "org",
            "finance.category.manage",
            path=lambda c, i: f"{V}finance/categories/{t(c, 'fin_category')}",
            data=lambda c, i: {"daily_limit": "5000"},
            writes=True,
        ),
        f(
            "DELETE",
            "categories/<str:category_id>",
            "org",
            "finance.category.manage",
            path=lambda c, i: f"{V}finance/categories/{t(c, 'fin_unused_category')}",
            ok=204,
            writes=True,
        ),
        f(
            "GET",
            "settings",
            "org",
            "finance.category.manage",
            path=lambda c, i: V + "finance/settings",
        ),
        f(
            "PATCH",
            "settings",
            "org",
            "finance.category.manage",
            path=lambda c, i: V + "finance/settings",
            data=lambda c, i: {"large_claim_threshold": "20000"},
            writes=True,
        ),
        # my claims (Bob)
        f(
            "GET",
            "expenses/me",
            "org",
            "finance.expense.create",
            path=lambda c, i: V + "finance/expenses/me",
        ),
        f(
            "POST",
            "expenses/me",
            "org",
            "finance.expense.create",
            path=lambda c, i: V + "finance/expenses/me",
            data=lambda c, i: {"title": "Visit", "items": [item(c)]},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "expenses/me/<str:claim_id>",
            "org",
            "finance.expense.create",
            path=lambda c, i: f"{V}finance/expenses/me/{t(c, 'bob_fin_draft')}",
        ),
        f(
            "PATCH",
            "expenses/me/<str:claim_id>",
            "org",
            "finance.expense.create",
            path=lambda c, i: f"{V}finance/expenses/me/{t(c, 'bob_fin_draft')}",
            data=lambda c, i: {"title": "Changed"},
            writes=True,
        ),
        f(
            "DELETE",
            "expenses/me/<str:claim_id>",
            "org",
            "finance.expense.create",
            path=lambda c, i: f"{V}finance/expenses/me/{t(c, 'bob_fin_spare_draft')}",
            ok=204,
            writes=True,
        ),
        f(
            "POST",
            "expenses/me/<str:claim_id>/submit",
            "org",
            "finance.expense.create",
            path=lambda c, i: f"{V}finance/expenses/me/{t(c, 'bob_fin_draft')}/submit",
            writes=True,
        ),
        f(
            "POST",
            "expenses/me/<str:claim_id>/cancel",
            "org",
            "finance.expense.create",
            path=lambda c, i: f"{V}finance/expenses/me/{t(c, 'bob_fin_draft')}/cancel",
            writes=True,
        ),
        f(
            "POST",
            "expenses/me/<str:claim_id>/resubmit",
            "org",
            "finance.expense.create",
            path=lambda c, i: f"{V}finance/expenses/me/{t(c, 'bob_fin_rejected')}/resubmit",
            ok=201,
            writes=True,
        ),
        # claims in scope
        f(
            "GET",
            "expenses",
            "list",
            "finance.expense.view",
            path=lambda c, i: V + "finance/expenses",
        ),
        f(
            "GET",
            "expenses/<str:claim_id>",
            "record",
            "finance.expense.view",
            path=lambda c, i: (
                f"{V}finance/expenses/{pick(c, i, 'hana_fin_claim', 'carol_fin_claim')}"
            ),
        ),
        f(
            "GET",
            "expenses/me/<str:claim_id>/pdf",
            "org",
            "finance.expense.create",
            path=lambda c, i: f"{V}finance/expenses/me/{t(c, 'bob_fin_draft')}/pdf",
        ),
        f(
            "GET",
            "expenses/<str:claim_id>/pdf",
            "record",
            "finance.expense.view",
            path=lambda c, i: (
                f"{V}finance/expenses/{pick(c, i, 'hana_fin_claim', 'carol_fin_claim')}/pdf"
            ),
        ),
        # reimbursements
        f(
            "GET",
            "reimbursements/payable",
            "list",
            "finance.reimbursement.manage",
            path=lambda c, i: V + "finance/reimbursements/payable",
        ),
        f(
            "GET",
            "reimbursements",
            "list",
            "finance.reimbursement.manage",
            path=lambda c, i: V + "finance/reimbursements",
        ),
        f(
            "POST",
            "reimbursements",
            "record",
            "finance.reimbursement.manage",
            path=lambda c, i: V + "finance/reimbursements",
            data=lambda c, i: {
                "claim_ids": [str(pick(c, i, "hana_fin_ok", "carol_fin_ok"))],
                "method": "cash",
            },
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "reimbursements/<str:payment_id>",
            "record",
            "finance.reimbursement.manage",
            path=lambda c, i: (
                f"{V}finance/reimbursements/{pick(c, i, 'hana_fin_payment', 'carol_fin_payment')}"
            ),
        ),
        f(
            "GET",
            "reimbursements/<str:payment_id>/pdf",
            "record",
            "finance.reimbursement.manage",
            path=lambda c, i: (
                f"{V}finance/reimbursements/"
                f"{pick(c, i, 'hana_fin_payment', 'carol_fin_payment')}/pdf"
            ),
        ),
        # budgets
        f("GET", "budgets", "list", "finance.budget.view", path=lambda c, i: V + "finance/budgets"),
        f(
            "POST",
            "budgets",
            "org",
            "finance.budget.manage",
            path=lambda c, i: V + "finance/budgets",
            data=lambda c, i: {
                "name": "New one",
                "department_id": str(c.w.departments["HR"].pk),
                "year": 2040,
            },
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "budgets/<str:budget_id>",
            "record",
            "finance.budget.view",
            path=lambda c, i: f"{V}finance/budgets/{pick(c, i, 'fin_budget', 'fin_budget_out')}",
        ),
        f(
            "PATCH",
            "budgets/<str:budget_id>",
            "record",
            "finance.budget.manage",
            path=lambda c, i: f"{V}finance/budgets/{pick(c, i, 'fin_budget', 'fin_budget_out')}",
            data=lambda c, i: {"name": "Renamed"},
            writes=True,
        ),
        f(
            "POST",
            "budgets/<str:budget_id>/lines",
            "record",
            "finance.budget.manage",
            path=lambda c, i: (
                f"{V}finance/budgets/{pick(c, i, 'fin_budget', 'fin_budget_out')}/lines"
            ),
            data=lambda c, i: {
                "category_id": str(t(c, "fin_unused_category")),
                "allocated": "10",
                "reason": "More",
            },
            ok=201,
            writes=True,
        ),
        f(
            "PATCH",
            "budgets/<str:budget_id>/lines/<str:line_id>",
            "record",
            "finance.budget.manage",
            path=lambda c, i: (
                f"{V}finance/budgets/{pick(c, i, 'fin_budget', 'fin_budget_out')}/lines/"
                f"{pick(c, i, 'fin_line', 'fin_line_out')}"
            ),
            data=lambda c, i: {"allocated": "5", "reason": "Less"},
            writes=True,
        ),
        f(
            "DELETE",
            "budgets/<str:budget_id>/lines/<str:line_id>",
            "record",
            "finance.budget.manage",
            path=lambda c, i: (
                f"{V}finance/budgets/{pick(c, i, 'fin_budget', 'fin_budget_out')}/lines/"
                f"{pick(c, i, 'fin_spare_line', 'fin_spare_line_out')}"
            ),
            data=lambda c, i: {"reason": "Not needed"},
            writes=True,
        ),
        # my advances (Bob)
        f(
            "GET",
            "advances/me",
            "org",
            "finance.advance.create",
            path=lambda c, i: V + "finance/advances/me",
        ),
        f(
            "POST",
            "advances/me",
            "org",
            "finance.advance.create",
            path=lambda c, i: V + "finance/advances/me",
            data=lambda c, i: {
                "purpose": "Fair",
                "amount": "1000",
                "expected_settlement_on": when(10),
            },
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "advances/me/<str:advance_id>",
            "org",
            "finance.advance.create",
            path=lambda c, i: f"{V}finance/advances/me/{t(c, 'bob_fin_advance')}",
        ),
        f(
            "POST",
            "advances/me/<str:advance_id>/cancel",
            "org",
            "finance.advance.create",
            path=lambda c, i: f"{V}finance/advances/me/{t(c, 'bob_fin_advance')}/cancel",
            writes=True,
        ),
        f(
            "POST",
            "advances/me/<str:advance_id>/resubmit",
            "org",
            "finance.advance.create",
            path=lambda c, i: f"{V}finance/advances/me/{t(c, 'bob_fin_adv_rejected')}/resubmit",
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "advances/me/<str:advance_id>/pdf",
            "org",
            "finance.advance.create",
            path=lambda c, i: f"{V}finance/advances/me/{t(c, 'bob_fin_advance')}/pdf",
        ),
        # advances in scope
        f(
            "GET",
            "advances",
            "list",
            "finance.advance.view",
            path=lambda c, i: V + "finance/advances",
        ),
        f(
            "GET",
            "advances/<str:advance_id>",
            "record",
            "finance.advance.view",
            path=lambda c, i: (
                f"{V}finance/advances/{pick(c, i, 'hana_fin_adv_paid', 'carol_fin_adv_paid')}"
            ),
        ),
        f(
            "GET",
            "advances/<str:advance_id>/pdf",
            "record",
            "finance.advance.view",
            path=lambda c, i: (
                f"{V}finance/advances/{pick(c, i, 'hana_fin_adv_paid', 'carol_fin_adv_paid')}/pdf"
            ),
        ),
        f(
            "POST",
            "advances/<str:advance_id>/pay",
            "record",
            "finance.advance.manage",
            path=lambda c, i: (
                f"{V}finance/advances/{pick(c, i, 'hana_fin_adv_ok', 'carol_fin_adv_ok')}/pay"
            ),
            data=lambda c, i: {"method": "bank"},
            writes=True,
        ),
        f(
            "POST",
            "advances/<str:advance_id>/repayments",
            "record",
            "finance.advance.manage",
            path=lambda c, i: (
                f"{V}finance/advances/"
                f"{pick(c, i, 'hana_fin_adv_paid', 'carol_fin_adv_paid')}/repayments"
            ),
            data=lambda c, i: {"amount": "10", "method": "cash"},
            ok=201,
            writes=True,
        ),
        f(
            "POST",
            "advances/<str:advance_id>/settle",
            "record",
            "finance.advance.manage",
            path=lambda c, i: (
                f"{V}finance/advances/"
                f"{pick(c, i, 'hana_fin_adv_paid2', 'carol_fin_adv_paid')}/settle"
            ),
            data=lambda c, i: {"claim_id": str(t(c, "hana_fin_ok2"))},
            writes=True,
        ),
        # reports
        f(
            "GET",
            "reports/expenses",
            "list",
            "finance.report.view",
            path=lambda c, i: V + "finance/reports/expenses",
        ),
        f(
            "GET",
            "reports/unpaid",
            "list",
            "finance.report.view",
            path=lambda c, i: V + "finance/reports/unpaid",
        ),
        f(
            "GET",
            "reports/budgets",
            "list",
            "finance.report.view",
            path=lambda c, i: V + "finance/reports/budgets",
        ),
        f(
            "GET",
            "reports/advances",
            "list",
            "finance.report.view",
            path=lambda c, i: V + "finance/reports/advances",
        ),
        f(
            "GET",
            "reports/export",
            "list",
            "finance.report.view",
            path=lambda c, i: V + "finance/reports/export?report=unpaid",
        ),
    ]
    return dict(rows)


MATRIX.update(_finance_specs())


def _sales_specs() -> dict[tuple[str, str], Spec]:
    def t(c: Ctx, name: str) -> Any:
        return c.target[name].pk

    def f(method: str, route: str, kind: str, permission: str = "", **kw: Any) -> Any:
        return _p4(method, f"sales/{route}", kind, permission, **kw)

    def which(c: Ctx, inside: bool, name: str) -> Any:
        return t(c, f"sales_{name}_{'in' if inside else 'out'}")

    def quote(c: Ctx) -> dict[str, Any]:
        return {
            "party_id": str(t(c, "sales_party")),
            "lines": [{"description": "Work", "quantity": "1", "unit_price": "100"}],
        }

    QV, QM = "sales.quotation.view", "sales.quotation.manage"
    IV, IM = "sales.invoice.view", "sales.invoice.manage"
    rows = [
        f(
            "GET",
            "settings",
            "org",
            "sales.settings.manage",
            path=lambda c, i: V + "sales/settings",
        ),
        f(
            "PATCH",
            "settings",
            "org",
            "sales.settings.manage",
            path=lambda c, i: V + "sales/settings",
            data=lambda c, i: {"footer": "Thanks"},
            writes=True,
        ),
        f("GET", "tax-rates", "org", QM, path=lambda c, i: V + "sales/tax-rates"),
        f(
            "POST",
            "tax-rates",
            "org",
            "sales.tax.manage",
            path=lambda c, i: V + "sales/tax-rates",
            data=lambda c, i: {"name": "Zero", "percent": "0"},
            ok=201,
            writes=True,
        ),
        f(
            "PATCH",
            "tax-rates/<str:tax_id>",
            "org",
            "sales.tax.manage",
            path=lambda c, i: f"{V}sales/tax-rates/{t(c, 'sales_tax')}",
            data=lambda c, i: {"percent": "12"},
            writes=True,
        ),
        f(
            "DELETE",
            "tax-rates/<str:tax_id>",
            "org",
            "sales.tax.manage",
            path=lambda c, i: f"{V}sales/tax-rates/{t(c, 'sales_spare_tax')}",
            ok=204,
            writes=True,
        ),
        f("GET", "items", "org", QM, path=lambda c, i: V + "sales/items"),
        f(
            "POST",
            "items",
            "org",
            "sales.item.manage",
            path=lambda c, i: V + "sales/items",
            data=lambda c, i: {"name": "Widget", "unit_price": "10"},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "items/<str:item_id>",
            "org",
            QM,
            path=lambda c, i: f"{V}sales/items/{t(c, 'sales_item')}",
        ),
        f(
            "PATCH",
            "items/<str:item_id>",
            "org",
            "sales.item.manage",
            path=lambda c, i: f"{V}sales/items/{t(c, 'sales_item')}",
            data=lambda c, i: {"unit_price": "11"},
            writes=True,
        ),
        f(
            "DELETE",
            "items/<str:item_id>",
            "org",
            "sales.item.manage",
            path=lambda c, i: f"{V}sales/items/{t(c, 'sales_spare_item')}",
            ok=204,
            writes=True,
        ),
        # customers and vendors (organization-wide records)
        f("GET", "parties", "org", "sales.party.view", path=lambda c, i: V + "sales/parties"),
        f(
            "POST",
            "parties",
            "org",
            "sales.party.manage",
            path=lambda c, i: V + "sales/parties",
            data=lambda c, i: {"name": "New customer"},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "parties/<str:party_id>",
            "org",
            "sales.party.view",
            path=lambda c, i: f"{V}sales/parties/{t(c, 'sales_party')}",
        ),
        f(
            "PATCH",
            "parties/<str:party_id>",
            "org",
            "sales.party.manage",
            path=lambda c, i: f"{V}sales/parties/{t(c, 'sales_party')}",
            data=lambda c, i: {"website": "x.example"},
            writes=True,
        ),
        f(
            "POST",
            "parties/<str:party_id>/contacts",
            "org",
            "sales.party.manage",
            path=lambda c, i: f"{V}sales/parties/{t(c, 'sales_party')}/contacts",
            data=lambda c, i: {"name": "Rahim"},
            ok=201,
            writes=True,
        ),
        f(
            "PATCH",
            "parties/<str:party_id>/contacts/<str:contact_id>",
            "org",
            "sales.party.manage",
            path=lambda c, i: (
                f"{V}sales/parties/{t(c, 'sales_party')}/contacts/{t(c, 'sales_contact')}"
            ),
            data=lambda c, i: {"title": "Buyer"},
            writes=True,
        ),
        f(
            "DELETE",
            "parties/<str:party_id>/contacts/<str:contact_id>",
            "org",
            "sales.party.manage",
            path=lambda c, i: (
                f"{V}sales/parties/{t(c, 'sales_party')}/contacts/{t(c, 'sales_spare_contact')}"
            ),
            ok=204,
            writes=True,
        ),
        f(
            "GET",
            "parties/<str:party_id>/notes",
            "org",
            "sales.party.view",
            path=lambda c, i: f"{V}sales/parties/{t(c, 'sales_party')}/notes",
        ),
        f(
            "POST",
            "parties/<str:party_id>/notes",
            "org",
            "sales.party.manage",
            path=lambda c, i: f"{V}sales/parties/{t(c, 'sales_party')}/notes",
            data=lambda c, i: {"body": "Called"},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "parties/<str:party_id>/activity",
            "org",
            "sales.party.view",
            path=lambda c, i: f"{V}sales/parties/{t(c, 'sales_party')}/activity",
        ),
        f(
            "GET",
            "parties/<str:party_id>/documents",
            "org",
            "sales.party.view",
            path=lambda c, i: f"{V}sales/parties/{t(c, 'sales_party')}/documents",
        ),
        f(
            "POST",
            "parties/<str:party_id>/documents",
            "skip",
            reason="covered by test_sales_parties.py (upload, then attach)",
        ),
        f(
            "DELETE",
            "parties/<str:party_id>/documents/<str:file_id>",
            "org",
            "sales.party.manage",
            path=lambda c, i: (
                f"{V}sales/parties/{t(c, 'sales_party')}/documents/{t(c, 'sales_party_file')}"
            ),
            ok=204,
            writes=True,
        ),
        # quotations
        f("GET", "quotations", "list", QV, path=lambda c, i: V + "sales/quotations"),
        f(
            "POST",
            "quotations",
            "org",
            QM,
            path=lambda c, i: V + "sales/quotations",
            data=lambda c, i: quote(c),
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "quotations/<str:quotation_id>",
            "record",
            QV,
            path=lambda c, i: f"{V}sales/quotations/{which(c, i, 'q_draft')}",
        ),
        f(
            "PATCH",
            "quotations/<str:quotation_id>",
            "record",
            QM,
            path=lambda c, i: f"{V}sales/quotations/{which(c, i, 'q_draft')}",
            data=lambda c, i: {"notes": "Changed"},
            writes=True,
        ),
        f(
            "POST",
            "quotations/<str:quotation_id>/send",
            "record",
            QM,
            path=lambda c, i: f"{V}sales/quotations/{which(c, i, 'q_draft')}/send",
            writes=True,
        ),
    ]
    for action, status, ok in (
        ("accept", "q_sent", 200),
        ("decline", "q_sent", 200),
        ("cancel", "q_sent", 200),
        ("revise", "q_sent", 201),
    ):
        rows.append(
            f(
                "POST",
                f"quotations/<str:quotation_id>/{action}",
                "record",
                QM,
                path=lambda c, i, a=action, s=status: f"{V}sales/quotations/{which(c, i, s)}/{a}",
                ok=ok,
                writes=True,
            )
        )
    rows += [
        f(
            "POST",
            "quotations/<str:quotation_id>/convert",
            "record",
            IM,
            extra=(QM,),
            path=lambda c, i: f"{V}sales/quotations/{which(c, i, 'q_accepted')}/convert",
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "quotations/<str:quotation_id>/pdf",
            "record",
            QV,
            path=lambda c, i: f"{V}sales/quotations/{which(c, i, 'q_draft')}/pdf",
        ),
        f(
            "GET",
            "quotations/<str:quotation_id>/documents",
            "record",
            QV,
            path=lambda c, i: f"{V}sales/quotations/{which(c, i, 'q_draft')}/documents",
        ),
        f(
            "POST",
            "quotations/<str:quotation_id>/documents",
            "skip",
            reason="covered by test_sales_parties.py (upload, then attach)",
        ),
        f(
            "DELETE",
            "quotations/<str:quotation_id>/documents/<str:file_id>",
            "record",
            QM,
            path=lambda c, i: (
                f"{V}sales/quotations/{which(c, i, 'q_draft')}/documents/{which(c, i, 'q_file')}"
            ),
            ok=204,
            writes=True,
        ),
        # invoices
        f("GET", "invoices", "list", IV, path=lambda c, i: V + "sales/invoices"),
        f(
            "POST",
            "invoices",
            "org",
            IM,
            path=lambda c, i: V + "sales/invoices",
            data=lambda c, i: quote(c),
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "invoices/<str:invoice_id>",
            "record",
            IV,
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_draft')}",
        ),
        f(
            "PATCH",
            "invoices/<str:invoice_id>",
            "record",
            IM,
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_draft')}",
            data=lambda c, i: {"notes": "Changed"},
            writes=True,
        ),
        f(
            "DELETE",
            "invoices/<str:invoice_id>",
            "record",
            IM,
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_draft')}",
            ok=204,
            writes=True,
        ),
        f(
            "POST",
            "invoices/<str:invoice_id>/issue",
            "record",
            "sales.invoice.issue",
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_draft')}/issue",
            writes=True,
        ),
        f(
            "POST",
            "invoices/<str:invoice_id>/void",
            "record",
            "sales.invoice.void",
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_issued')}/void",
            data=lambda c, i: {"reason": "Wrong customer"},
            writes=True,
        ),
        f(
            "POST",
            "invoices/<str:invoice_id>/copy",
            "record",
            IM,
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_issued')}/copy",
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "invoices/<str:invoice_id>/payments",
            "record",
            IV,
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_paid')}/payments",
        ),
        f(
            "POST",
            "invoices/<str:invoice_id>/payments",
            "record",
            "sales.payment.record",
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_issued')}/payments",
            data=lambda c, i: {"amount": "10", "method": "cash"},
            ok=201,
            writes=True,
        ),
        f(
            "POST",
            "invoices/<str:invoice_id>/payments/<str:payment_id>/reverse",
            "record",
            "sales.payment.record",
            path=lambda c, i: (
                f"{V}sales/invoices/{which(c, i, 'inv_paid')}"
                f"/payments/{which(c, i, 'payment')}/reverse"
            ),
            data=lambda c, i: {"reason": "Bounced"},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "invoices/<str:invoice_id>/pdf",
            "record",
            IV,
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_issued')}/pdf",
        ),
        f(
            "GET",
            "invoices/<str:invoice_id>/documents",
            "record",
            IV,
            path=lambda c, i: f"{V}sales/invoices/{which(c, i, 'inv_issued')}/documents",
        ),
        f(
            "POST",
            "invoices/<str:invoice_id>/documents",
            "skip",
            reason="covered by test_sales_parties.py (upload, then attach)",
        ),
        f(
            "DELETE",
            "invoices/<str:invoice_id>/documents/<str:file_id>",
            "record",
            IM,
            path=lambda c, i: (
                f"{V}sales/invoices/{which(c, i, 'inv_issued')}/documents/{which(c, i, 'inv_file')}"
            ),
            ok=204,
            writes=True,
        ),
        # reports
        f(
            "GET",
            "reports/quotations",
            "list",
            "sales.report.view",
            path=lambda c, i: V + "sales/reports/quotations",
        ),
        f(
            "GET",
            "reports/invoices",
            "list",
            "sales.report.view",
            path=lambda c, i: V + "sales/reports/invoices",
        ),
        f(
            "GET",
            "reports/aging",
            "list",
            "sales.report.view",
            path=lambda c, i: V + "sales/reports/aging",
        ),
        f(
            "GET",
            "reports/sales",
            "list",
            "sales.report.view",
            path=lambda c, i: V + "sales/reports/sales",
        ),
        f(
            "GET",
            "reports/export",
            "list",
            "sales.report.view",
            path=lambda c, i: V + "sales/reports/export?report=invoices",
        ),
    ]
    return dict(rows)


MATRIX.update(_sales_specs())


COMM = "covered by test_announcements.py, test_messaging.py, test_documents.py and test_calendar.py"


def _comm_specs() -> dict[tuple[str, str], Spec]:
    """Phase 7 (Announcements, Messaging, Documents, Calendar). The routes that need no record are
    exercised here; the record routes (scopes, 404s, states) are covered by the module tests."""

    def f(method: str, route: str, kind: str, permission: str = "", **kw: Any) -> Any:
        return _p4(method, route, kind, permission, **kw)

    skipped = [
        ("GET", "announcements/<str:announcement_id>"),
        ("PATCH", "announcements/<str:announcement_id>"),
        ("DELETE", "announcements/<str:announcement_id>"),
        ("POST", "announcements/<str:announcement_id>/publish"),
        ("POST", "announcements/<str:announcement_id>/unschedule"),
        ("POST", "announcements/<str:announcement_id>/archive"),
        ("POST", "announcements/<str:announcement_id>/read"),
        ("POST", "announcements/<str:announcement_id>/acknowledge"),
        ("GET", "announcements/<str:announcement_id>/report"),
        ("GET", "announcements/<str:announcement_id>/readers"),
        ("GET", "announcements/<str:announcement_id>/attachments"),
        ("POST", "announcements/<str:announcement_id>/attachments"),
        ("DELETE", "announcements/<str:announcement_id>/attachments/<str:file_id>"),
        ("POST", "messaging/conversations"),
        ("GET", "messaging/conversations/<str:conversation_id>"),
        ("PATCH", "messaging/conversations/<str:conversation_id>"),
        ("POST", "messaging/conversations/<str:conversation_id>/archive"),
        ("POST", "messaging/conversations/<str:conversation_id>/leave"),
        ("POST", "messaging/conversations/<str:conversation_id>/read"),
        ("POST", "messaging/conversations/<str:conversation_id>/members"),
        ("PATCH", "messaging/conversations/<str:conversation_id>/members/<str:user_id>"),
        ("DELETE", "messaging/conversations/<str:conversation_id>/members/<str:user_id>"),
        ("GET", "messaging/conversations/<str:conversation_id>/messages"),
        ("POST", "messaging/conversations/<str:conversation_id>/messages"),
        ("PATCH", "messaging/messages/<str:message_id>"),
        ("DELETE", "messaging/messages/<str:message_id>"),
        ("GET", "messaging/messages/<str:message_id>/history"),
        ("POST", "messaging/messages/<str:message_id>/report"),
        ("POST", "messaging/messages/<str:message_id>/remove"),
        ("POST", "messaging/reports/<str:report_id>/dismiss"),
        ("GET", "documents/folders/<str:folder_id>"),
        ("PATCH", "documents/folders/<str:folder_id>"),
        ("DELETE", "documents/folders/<str:folder_id>"),
        ("PUT", "documents/folders/<str:folder_id>/access"),
        ("GET", "documents/folders/<str:folder_id>/documents"),
        ("POST", "documents/folders/<str:folder_id>/documents"),
        ("GET", "documents/documents/<str:document_id>"),
        ("PATCH", "documents/documents/<str:document_id>"),
        ("DELETE", "documents/documents/<str:document_id>"),
        ("POST", "documents/documents/<str:document_id>/versions"),
        ("GET", "documents/documents/<str:document_id>/download"),
        ("GET", "documents/documents/<str:document_id>/view"),
        ("GET", "calendar/events/<str:event_id>"),
        ("PATCH", "calendar/events/<str:event_id>"),
        ("DELETE", "calendar/events/<str:event_id>"),
        ("POST", "calendar/events/<str:event_id>/invitees"),
        ("DELETE", "calendar/events/<str:event_id>/invitees/<str:user_id>"),
        ("POST", "calendar/events/<str:event_id>/respond"),
    ]
    rows = [f(m, r, "skip", reason=COMM) for m, r in skipped]
    rows += [
        f("GET", "announcements", "authenticated", path=lambda c, i: V + "announcements"),
        f(
            "POST",
            "announcements",
            "org",
            "announcements.announcement.publish",
            path=lambda c, i: V + "announcements",
            data=lambda c, i: {"title": "Notice", "body": "Text of the notice."},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "announcements/summary",
            "authenticated",
            path=lambda c, i: V + "announcements/summary",
        ),
        f(
            "GET",
            "announcements/managed",
            "org",
            "announcements.announcement.publish",
            path=lambda c, i: V + "announcements/managed",
        ),
        f(
            "GET",
            "messaging/conversations",
            "org",
            "messaging.message.send",
            path=lambda c, i: V + "messaging/conversations",
        ),
        f(
            "GET",
            "messaging/summary",
            "org",
            "messaging.message.send",
            path=lambda c, i: V + "messaging/summary",
        ),
        f(
            "GET",
            "messaging/people",
            "org",
            "messaging.message.send",
            path=lambda c, i: V + "messaging/people",
        ),
        f(
            "GET",
            "messaging/search",
            "org",
            "messaging.message.send",
            path=lambda c, i: V + "messaging/search?q=hello",
        ),
        f(
            "GET",
            "messaging/reports",
            "org",
            "messaging.admin.moderate",
            path=lambda c, i: V + "messaging/reports",
        ),
        f("GET", "documents/folders", "authenticated", path=lambda c, i: V + "documents/folders"),
        f(
            "POST",
            "documents/folders",
            "org",
            "documents.folder.create",
            path=lambda c, i: V + "documents/folders",
            data=lambda c, i: {"name": "Policies"},
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "documents/search",
            "authenticated",
            path=lambda c, i: V + "documents/search?q=policy",
        ),
        f(
            "GET",
            "calendar/events",
            "authenticated",
            path=lambda c, i: V + "calendar/events?from=2031-03-01&to=2031-03-31",
        ),
        f(
            "POST",
            "calendar/events",
            "org",
            "calendar.event.create",
            path=lambda c, i: V + "calendar/events",
            data=lambda c, i: {
                "title": "Review",
                "start": "2031-03-10T09:00:00Z",
                "end": "2031-03-10T10:00:00Z",
            },
            ok=201,
            writes=True,
        ),
        f(
            "GET",
            "calendar/invitations",
            "authenticated",
            path=lambda c, i: V + "calendar/invitations",
        ),
        f("GET", "calendar/people", "authenticated", path=lambda c, i: V + "calendar/people"),
        f(
            "GET",
            "calendar/export.ics",
            "authenticated",
            path=lambda c, i: V + "calendar/export.ics",
        ),
    ]
    return dict(rows)


MATRIX.update(_comm_specs())


RECRUITMENT = (
    "covered by test_recruitment.py (permissions, scope and 404s), test_recruitment_public.py "
    "and test_recruitment_addon.py"
)


def _recruitment_specs() -> dict[tuple[str, str], Spec]:
    """Recruitment: the HR-only reads run in the matrix; every other route has its rule (a person's
    own request, an interviewer's own interviews, HR) tested in test_recruitment.py. The five
    careers routes are public by design and answer only to the add-on's key and allowed
    websites: test_recruitment_addon.py and test_recruitment_public.py."""
    manage = "recruitment.hiring.manage"
    runnable = {
        ("GET", "api/v1/recruitment/settings"): Spec(
            "org", manage, path=lambda c, i: V + "recruitment/settings"
        ),
        ("GET", "api/v1/recruitment/addon"): Spec(
            "org", "recruitment.addon.manage", path=lambda c, i: V + "recruitment/addon"
        ),
        ("PUT", "api/v1/recruitment/addon"): Spec(
            "org",
            "recruitment.addon.manage",
            path=lambda c, i: V + "recruitment/addon",
            data=lambda c, i: {"enabled": False},
            writes=True,
        ),
        ("POST", "api/v1/recruitment/addon/rotate-key"): Spec(
            "org",
            "recruitment.addon.manage",
            path=lambda c, i: V + "recruitment/addon/rotate-key",
            data=lambda c, i: {},
            writes=True,
        ),
        ("GET", "api/v1/recruitment/interviewers"): Spec(
            "org", manage, path=lambda c, i: V + "recruitment/interviewers"
        ),
        ("GET", "api/v1/recruitment/openings"): Spec(
            "org", manage, path=lambda c, i: V + "recruitment/openings"
        ),
    }
    skipped = {
        (m, f"api/v1/{p}"): Spec("skip", reason=RECRUITMENT)
        for m, p in (
            ("GET", "careers/addon.js"),
            ("GET", "careers/embed"),
            ("GET", "careers/openings"),
            ("GET", "careers/openings/<str:slug>"),
            ("POST", "careers/openings/<str:slug>/apply"),
            ("PUT", "recruitment/settings"),
            ("GET", "recruitment/positions"),
            ("POST", "recruitment/positions"),
            ("GET", "recruitment/positions/<str:position_id>"),
            ("POST", "recruitment/positions/<str:position_id>/cancel"),
            ("POST", "recruitment/openings"),
            ("GET", "recruitment/openings/<str:opening_id>"),
            ("PATCH", "recruitment/openings/<str:opening_id>"),
            ("DELETE", "recruitment/openings/<str:opening_id>"),
            ("POST", "recruitment/openings/<str:opening_id>/publish"),
            ("POST", "recruitment/openings/<str:opening_id>/unpublish"),
            ("POST", "recruitment/openings/<str:opening_id>/close"),
            ("POST", "recruitment/openings/<str:opening_id>/reopen"),
            ("PUT", "recruitment/openings/<str:opening_id>/stages"),
            ("GET", "recruitment/openings/<str:opening_id>/candidates"),
            ("GET", "recruitment/openings/<str:opening_id>/interviews"),
            ("POST", "recruitment/openings/<str:opening_id>/candidates"),
            ("GET", "recruitment/candidates"),
            ("GET", "recruitment/candidates/<str:candidate_id>"),
            ("PATCH", "recruitment/candidates/<str:candidate_id>"),
            ("POST", "recruitment/candidates/<str:candidate_id>/move"),
            ("POST", "recruitment/candidates/<str:candidate_id>/cv"),
            ("PUT", "recruitment/candidates/<str:candidate_id>/offer"),
            ("GET", "recruitment/candidates/<str:candidate_id>/offer/pdf"),
            ("POST", "recruitment/candidates/<str:candidate_id>/hire"),
            ("POST", "recruitment/candidates/<str:candidate_id>/interviews"),
            ("GET", "recruitment/interviews/mine"),
            ("GET", "recruitment/interviews/<str:interview_id>"),
            ("PATCH", "recruitment/interviews/<str:interview_id>"),
            ("DELETE", "recruitment/interviews/<str:interview_id>"),
            ("PUT", "recruitment/interviews/<str:interview_id>/scorecard"),
        )
    }
    return {**runnable, **skipped}


MATRIX.update(_recruitment_specs())


PERFORMANCE = (
    "covered by test_performance.py and test_performance_increments.py (the employee, the "
    "reviewers and view-all see a review; everyone else gets 404; HR rights, scope, state and "
    "the module gate)"
)


def _performance_specs() -> dict[tuple[str, str], Spec]:
    """Performance: the HR-only reads run in the matrix; a review is reached through the person's
    own part in it (employee, reviewer, view-all in scope), which the module's tests cover."""
    manage = "performance.cycle.manage"
    runnable = {
        ("GET", "api/v1/performance/cycles"): Spec(
            "org", manage, path=lambda c, i: V + "performance/cycles"
        ),
        ("GET", "api/v1/performance/reviewers"): Spec(
            "org", manage, path=lambda c, i: V + "performance/reviewers"
        ),
    }
    skipped = {
        (m, f"api/v1/{p}"): Spec("skip", reason=PERFORMANCE)
        for m, p in (
            ("POST", "performance/cycles"),
            ("GET", "performance/cycles/<str:cycle_id>"),
            ("PATCH", "performance/cycles/<str:cycle_id>"),
            ("DELETE", "performance/cycles/<str:cycle_id>"),
            ("POST", "performance/cycles/<str:cycle_id>/open"),
            ("POST", "performance/cycles/<str:cycle_id>/close"),
            ("POST", "performance/cycles/<str:cycle_id>/release"),
            ("GET", "performance/reviews"),
            ("GET", "performance/reviews/mine"),
            ("GET", "performance/reviews/assigned"),
            ("GET", "performance/reviews/<str:review_id>"),
            ("PUT", "performance/reviews/<str:review_id>/steps/<str:step>"),
            ("POST", "performance/reviews/<str:review_id>/steps/<str:step>"),
            ("POST", "performance/reviews/<str:review_id>/reviewer"),
            ("POST", "performance/reviews/<str:review_id>/release"),
            ("GET", "performance/reviews/<str:review_id>/increments"),
            ("POST", "performance/reviews/<str:review_id>/increments"),
        )
    }
    return {**runnable, **skipped}


MATRIX.update(_performance_specs())


TRAINING = (
    "covered by test_training.py, test_training_requests.py and test_training_report.py (the "
    "person, the people above them and HR in scope see a record; everyone else gets 404; the "
    "catalogue, enrolment and report rights; the module gate)"
)


def _training_specs() -> dict[tuple[str, str], Spec]:
    """Training: the lists everybody may open and the two report routes run in the matrix; a
    record is reached through the person's own part in it, which the module's tests cover."""
    report = "training.report.view"

    def listing(path: str) -> Spec:
        return Spec("authenticated", path=lambda c, i: V + path)

    runnable = {
        ("GET", f"api/v1/{p}"): listing(p)
        for p in (
            "training/courses",
            "training/sessions",
            "training/enrolments",
            "training/requests",
            "training/certificates",
        )
    }
    runnable[("GET", "api/v1/training/reports/summary")] = Spec(
        "org", report, path=lambda c, i: V + "training/reports/summary"
    )
    runnable[("GET", "api/v1/training/reports/summary/export")] = Spec(
        "org", report, path=lambda c, i: V + "training/reports/summary/export"
    )
    skipped = {
        (m, f"api/v1/{p}"): Spec("skip", reason=TRAINING)
        for m, p in (
            ("POST", "training/courses"),
            ("GET", "training/courses/<str:course_id>"),
            ("PATCH", "training/courses/<str:course_id>"),
            ("GET", "training/courses/<str:course_id>/sessions"),
            ("POST", "training/courses/<str:course_id>/sessions"),
            ("GET", "training/sessions/<str:session_id>"),
            ("PATCH", "training/sessions/<str:session_id>"),
            ("POST", "training/sessions/<str:session_id>/cancel"),
            ("POST", "training/sessions/<str:session_id>/complete"),
            ("GET", "training/sessions/<str:session_id>/enrolments"),
            ("POST", "training/sessions/<str:session_id>/enrolments"),
            ("GET", "training/enrolments/<str:enrolment_id>"),
            ("POST", "training/enrolments/<str:enrolment_id>/cancel"),
            ("PUT", "training/enrolments/<str:enrolment_id>/attendance"),
            ("PUT", "training/enrolments/<str:enrolment_id>/completion"),
            ("POST", "training/requests"),
            ("GET", "training/requests/<str:request_id>"),
            ("POST", "training/requests/<str:request_id>/cancel"),
            ("POST", "training/certificates/<str:certificate_id>/file"),
            ("GET", "training/employees/<str:employee_id>/history"),
        )
    }
    return {**runnable, **skipped}


MATRIX.update(_training_specs())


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
    _leave_setup(c)
    _hr_setup(c)
    _attendance_setup(c)
    _payroll_setup(c)
    _phase4_setup(c)
    _finance_setup(c)
    _sales_setup(c)
    _comm_setup(c)
    _recruitment_setup(c)
    _performance_setup(c)
    _training_setup(c)
    c.target["failed_job"] = _failed_job()
    return c


def _training_setup(c: Ctx) -> None:
    """Training enabled with a held session (three people completed it, one certificate runs out
    within 30 days) and an upcoming one with a seat for Carol."""
    import datetime as dt
    from decimal import Decimal

    from orgflow.common import clock
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services
    from orgflow.modules.organization.interface import organization_today
    from orgflow.modules.training.models import Certificate, Course, Enrolment, Session

    module_services.set_module("training", True, actor=SYSTEM_ACTOR)
    now = clock.now()
    course = Course.objects.create(
        title="Safety induction", duration_hours=Decimal("2"), validity_months=12
    )
    held = Session.objects.create(
        course=course,
        starts_at=now - dt.timedelta(days=10),
        ends_at=now - dt.timedelta(days=10) + dt.timedelta(hours=2),
        hours=Decimal("2"),
        status="completed",
    )
    for key in ("hana", "carol", "dina"):
        person = c.target["hana"] if key == "hana" else c.w.employees[key]
        row = Enrolment.objects.create(
            session=held,
            employee=person,
            status="enrolled",
            queued_at=now - dt.timedelta(days=11),
            attendance="present",
            outcome="completed",
        )
        Certificate.objects.create(
            enrolment=row,
            employee=person,
            course=course,
            issued_on=organization_today() - dt.timedelta(days=350),
            expires_on=organization_today() + dt.timedelta(days=15),
        )
    later = Session.objects.create(
        course=course,
        starts_at=now + dt.timedelta(days=9),
        ends_at=now + dt.timedelta(days=9, hours=2),
        hours=Decimal("2"),
    )
    Enrolment.objects.create(
        session=later, employee=c.w.employees["carol"], status="enrolled", queued_at=now
    )


def _performance_setup(c: Ctx) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    module_services.set_module("performance", True, actor=SYSTEM_ACTOR)


def _recruitment_setup(c: Ctx) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    module_services.set_module("recruitment", True, actor=SYSTEM_ACTOR)


def _phase4_setup(c: Ctx) -> None:
    """Requisitions, Tasks, Projects and Forms enabled with records of Hana (in the holder's
    scope), Carol (outside it) and Bob (the holder, for the routes that act on one's own)."""
    from orgflow.modules.approvals.models import ApprovalRequest
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.forms import services as form_services
    from orgflow.modules.forms.models import Submission
    from orgflow.modules.modules import services as module_services
    from orgflow.modules.requisitions import services as req
    from orgflow.modules.requisitions.models import Requisition
    from orgflow.modules.tasks import services as task_services

    for key in ("requisitions", "tasks", "projects", "forms"):
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)
    bob, hana_user, carol = c.w.users["bob"], c.target["hana_user"], c.w.users["carol"]
    kind = req.create_type({"name": "Chairs"})
    c.target["req_type"] = kind
    c.target["req_spare_type"] = req.create_type({"name": "Spare"})

    def draft(user: User) -> Requisition:
        return req.create_draft({"requisition_type_id": str(kind.pk), "title": "Chairs"}, user=user)

    def sent(user: User) -> Requisition:
        return req.create_and_submit(
            {"requisition_type_id": str(kind.pk), "title": "Chairs"}, user=user
        )

    c.target["bob_draft"] = draft(bob)
    c.target["hana_req"] = sent(hana_user)
    c.target["carol_req"] = sent(carol)
    for who, name in ((hana_user, "hana_ok_req"), (carol, "carol_ok_req")):
        made = sent(who)
        ApprovalRequest.objects.filter(pk=str(made.approval_request_id)).update(status="approved")
        Requisition.objects.filter(pk=made.pk).update(status="approved")
        c.target[name] = made
    waiting = draft(bob)
    Requisition.objects.filter(pk=waiting.pk).update(status="submitted", number="REQ-2000-00001")
    c.target["bob_sent_req"] = waiting
    rejected = draft(bob)
    Requisition.objects.filter(pk=rejected.pk).update(status="rejected", number="REQ-2000-00002")
    c.target["bob_rejected_req"] = rejected
    c.target["bob_task"] = task_services.create_task({"title": "Mine"}, user=bob)
    c.target["bob_list"] = task_services.create_list({"name": "Home"}, user=bob)
    c.target["bob_list_spare"] = task_services.create_list({"name": "Spare"}, user=bob)
    task_services.add_to_list(c.target["bob_list"].pk, c.target["bob_task"].pk, user=bob)
    form = form_services.create_form(
        {"name": "Hello", "fields": [{"label": "Subject", "type": "text"}]}, user=bob
    )
    c.target["form_open"] = form
    c.target["form_spare"] = form_services.create_form({"name": "Spare form"}, user=bob)
    approved_form = form_services.create_form(
        {"name": "Needs approval", "requires_approval": True}, user=bob
    )
    c.target["bob_sub"] = form_services.submit(form.pk, {"values": {}}, user=bob)
    c.target["hana_sub"] = form_services.submit(form.pk, {"values": {}}, user=hana_user)
    c.target["carol_sub"] = form_services.submit(form.pk, {"values": {}}, user=carol)
    waiting_sub = form_services.submit(approved_form.pk, {"values": {}}, user=bob)
    Submission.objects.filter(pk=waiting_sub.pk).update(status="submitted")
    c.target["bob_waiting_sub"] = waiting_sub


def _finance_setup(c: Ctx) -> None:
    """Finance enabled with a category, claims of Hana (in the holder's scope), Carol (outside it)
    and Bob (the holder), advances, payments and budgets of HR (inside) and Finance (outside)."""
    import datetime as dt

    from orgflow.modules.approvals.models import ApprovalRequest
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.finance import advances as fin_advances
    from orgflow.modules.finance import budgets as fin_budgets
    from orgflow.modules.finance import categories as fin_categories
    from orgflow.modules.finance import claims as fin_claims
    from orgflow.modules.finance import payments as fin_payments
    from orgflow.modules.finance.models import Advance, ExpenseClaim
    from orgflow.modules.modules import services as module_services

    module_services.set_module("finance", True, actor=SYSTEM_ACTOR)
    bob, hana, carol = c.w.users["bob"], c.target["hana_user"], c.w.users["carol"]
    category = fin_categories.create_category({"name": "Taxi", "code": "taxi"})
    c.target["fin_category"] = category
    c.target["fin_spare_category"] = fin_categories.create_category(
        {"name": "Spare", "code": "spare"}
    )
    c.target["fin_unused_category"] = fin_categories.create_category(
        {"name": "Unused", "code": "unused"}
    )
    today = dt.date.today()

    def data(title: str = "Visit") -> dict[str, Any]:
        item = {
            "date": (today - dt.timedelta(days=1)).isoformat(),
            "category_id": str(category.pk),
            "description": "Taxi",
            "amount": "40",
        }
        return {"title": title, "items": [item]}

    def approved(user: User) -> ExpenseClaim:
        made = fin_claims.create_and_submit(data(), user=user)
        ApprovalRequest.objects.filter(pk=str(made.approval_request_id)).update(status="approved")
        ExpenseClaim.objects.filter(pk=made.pk).update(
            status="approved", approved_at=dt.datetime.now(dt.UTC)
        )
        made.refresh_from_db()
        return made

    c.target["bob_fin_draft"] = fin_claims.create_draft(data(), user=bob)
    c.target["bob_fin_spare_draft"] = fin_claims.create_draft(data("Spare"), user=bob)
    rejected = fin_claims.create_draft(data("Rejected"), user=bob)
    ExpenseClaim.objects.filter(pk=rejected.pk).update(status="rejected", number="EXP-2000-00001")
    c.target["bob_fin_rejected"] = rejected
    c.target["hana_fin_claim"] = fin_claims.create_and_submit(data(), user=hana)
    c.target["carol_fin_claim"] = fin_claims.create_and_submit(data(), user=carol)
    c.target["hana_fin_ok"], c.target["carol_fin_ok"] = approved(hana), approved(carol)
    c.target["hana_fin_ok2"] = approved(hana)
    helper = c.w.users["alice"]  # pays the claims below (never the holder)
    paid_hana, paid_carol = approved(hana), approved(carol)
    c.target["hana_fin_payment"] = fin_payments.pay_claims(
        [paid_hana.pk], {"method": "bank"}, user=helper
    )
    c.target["carol_fin_payment"] = fin_payments.pay_claims(
        [paid_carol.pk], {"method": "bank"}, user=helper
    )

    # budgets: HR (the holder's department) and Finance, each with two allocations
    for key, name in (("fin_budget", "HR"), ("fin_budget_out", "Finance")):
        made = fin_budgets.create_budget(
            {
                "name": f"{name} 2031",
                "department_id": str(c.w.departments[name].pk),
                "year": 2031,
                "lines": [
                    {"category_id": str(category.pk), "allocated": "1000"},
                    {"category_id": str(c.target["fin_spare_category"].pk), "allocated": "100"},
                ],
            },
            user=helper,
        )
        fin_budgets.update_budget(made.pk, {"status": "active"}, user=helper)
        c.target[key] = made
        suffix = "" if key == "fin_budget" else "_out"
        c.target[f"fin_line{suffix}"] = made.lines.get(category=category)
        c.target[f"fin_spare_line{suffix}"] = made.lines.get(
            category=c.target["fin_spare_category"]
        )

    # advances
    def ask(user: User, status: str | None = None) -> Advance:
        made = fin_advances.request_advance(
            {
                "purpose": "Fair",
                "amount": "1000",
                "expected_settlement_on": (today + dt.timedelta(days=10)).isoformat(),
            },
            user=user,
        )
        if status is not None:
            fields: dict[str, Any] = {"status": status}
            if status in ("paid", "approved"):
                fields["approved_at"] = dt.datetime.now(dt.UTC)
            if status == "paid":
                fields.update(paid_on=today, paid_by_id=helper.pk, method="bank")
            Advance.objects.filter(pk=made.pk).update(**fields)
            ApprovalRequest.objects.filter(pk=str(made.approval_request_id)).update(
                status="rejected" if status == "rejected" else "approved"
            )
            made.refresh_from_db()
        return made

    c.target["bob_fin_advance"] = ask(bob)
    c.target["bob_fin_adv_rejected"] = ask(bob, "rejected")
    c.target["hana_fin_adv_ok"] = ask(hana, "approved")
    c.target["carol_fin_adv_ok"] = ask(carol, "approved")
    c.target["hana_fin_adv_paid"] = ask(hana, "paid")
    c.target["hana_fin_adv_paid2"] = ask(hana, "paid")
    c.target["carol_fin_adv_paid"] = ask(carol, "paid")


def _comm_setup(c: Ctx) -> None:
    """Announcements, Messaging, Documents and Calendar enabled."""
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    for key in ("announcements", "messaging", "documents", "calendar"):
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)


def _sales_setup(c: Ctx) -> None:
    """Sales enabled with a customer, a catalogue, and quotations and invoices of Hana (owner in the
    holder's scope: HR at HQ) and Carol (outside it), in every state the routes need."""
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.files.interface import upload
    from orgflow.modules.modules import services as module_services
    from orgflow.modules.organization import interface as org
    from orgflow.modules.sales import attachments, config, invoices, parties, quotations

    org.update_organization({"base_currency": "BDT"})
    module_services.set_module("sales", True, actor=SYSTEM_ACTOR)
    helper = c.w.users["alice"]  # holds everything in Sales, organization wide (never the holder)
    codes = (
        "party.view",
        "party.manage",
        "quotation.view",
        "quotation.manage",
        "invoice.view",
        "invoice.manage",
        "invoice.issue",
        "payment.record",
    )
    give(helper, make_role("Sales helper", *[(f"sales.{code}", "organization") for code in codes]))
    helper = User.objects.get(pk=helper.pk)
    c.target["sales_tax"] = config.create_tax_rate({"name": "VAT", "percent": "15"})
    c.target["sales_spare_tax"] = config.create_tax_rate({"name": "Spare", "percent": "1"})
    c.target["sales_item"] = config.create_item(
        {"name": "Design", "unit_price": "100", "default_tax_id": str(c.target["sales_tax"].pk)}
    )
    c.target["sales_spare_item"] = config.create_item({"name": "Spare item", "unit_price": "1"})
    party = parties.create_party({"name": "Acme"}, user=helper)
    c.target["sales_party"] = party
    c.target["sales_contact"] = parties.add_contact(party.pk, {"name": "Main"}, user=helper)
    c.target["sales_spare_contact"] = parties.add_contact(party.pk, {"name": "Spare"}, user=helper)

    def data(owner: Any) -> dict[str, Any]:
        return {
            "party_id": str(party.pk),
            "owner_id": str(owner.pk),
            "lines": [{"item_id": str(c.target["sales_item"].pk), "quantity": "2"}],
        }

    def attach(owner_type: str, owner: Any, purpose: str) -> Any:
        file = upload(user=helper, purpose=purpose, filename="a.pdf", content=b"%PDF-1.4\n%%EOF\n")
        attachments.attach(owner_type, owner.pk, file.pk, user=helper)
        return file

    c.target["sales_party_file"] = attach("sales.party", party, "sales.party_document")
    for suffix, owner in (("in", c.target["hana"]), ("out", c.w.employees["carol"])):
        draft = quotations.create_quotation(data(owner), user=helper)
        c.target[f"sales_q_draft_{suffix}"] = draft
        c.target[f"sales_q_file_{suffix}"] = attach(
            "sales.quotation", draft, "sales.quotation_document"
        )
        sent = quotations.create_quotation(data(owner), user=helper)
        quotations.send(sent.pk, user=helper)
        c.target[f"sales_q_sent_{suffix}"] = sent
        accepted = quotations.create_quotation(data(owner), user=helper)
        quotations.send(accepted.pk, user=helper)
        quotations.accept(accepted.pk, user=helper)
        c.target[f"sales_q_accepted_{suffix}"] = accepted
        c.target[f"sales_inv_draft_{suffix}"] = invoices.create_invoice(data(owner), user=helper)
        issued = invoices.issue(invoices.create_invoice(data(owner), user=helper).pk, user=helper)
        c.target[f"sales_inv_issued_{suffix}"] = issued
        c.target[f"sales_inv_file_{suffix}"] = attach(
            "sales.invoice", issued, "sales.invoice_document"
        )
        paid = invoices.issue(invoices.create_invoice(data(owner), user=helper).pk, user=helper)
        c.target[f"sales_payment_{suffix}"] = invoices.record_payment(
            paid.pk, {"amount": "50", "method": "cash"}, user=helper
        )
        c.target[f"sales_inv_paid_{suffix}"] = paid


def _leave_setup(c: Ctx) -> None:
    """Leave enabled, a type, a holiday and applications for Hana, Carol and Bob."""
    from orgflow.modules.approvals.models import ApprovalRequest
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.leave import services as leave
    from orgflow.modules.leave.models import LeaveApplication
    from orgflow.modules.modules import services as module_services

    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    c.target["leave_type"] = leave.create_type(
        {"name": "Annual", "code": "AL", "annual_days": "18", "allows_half_day": True}
    )
    c.target["spare_type"] = leave.create_type({"name": "Spare", "code": "SP"})
    c.target["holiday"] = leave.create_holiday({"date": "2031-01-01", "name": "New Year"})
    kind = str(c.target["leave_type"].pk)

    def apply(user: User, weeks: int) -> Any:
        return leave.apply(
            user.employee_id, {**leave_dates(c, weeks), "leave_type_id": kind}, user=user
        )

    c.target["hana_app"] = apply(c.target["hana_user"], 1)
    c.target["carol_app"] = apply(c.w.users["carol"], 1)
    c.target["bob_app"] = apply(c.w.users["bob"], 3)
    rejected = apply(c.w.users["bob"], 5)
    LeaveApplication.objects.filter(pk=rejected.pk).update(status="rejected")
    ApprovalRequest.objects.filter(pk=rejected.approval_request_id).update(status="rejected")
    c.target["bob_rejected"] = rejected


def _hr_setup(c: Ctx) -> None:
    """HR enabled with a field, sections, document types, documents and onboarding for Hana and
    Carol (Hana is in HR, inside the department scope of the holder; Carol is outside)."""
    import uuid

    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.hr import config as hr_config
    from orgflow.modules.hr import onboarding as hr_onboarding
    from orgflow.modules.hr.models import (
        EmployeeDocument,
        EmployeeEquipment,
        HrExitType,
        HrFieldSection,
        ProfileRequest,
        ProfileRequestItem,
    )
    from orgflow.modules.modules import services as module_services

    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)
    c.target["hr_section"] = hr_config.create_section({"name": "Medical"})
    c.target["hr_empty_section"] = hr_config.create_section({"name": "Empty"})
    section = str(c.target["hr_section"].pk)
    c.target["hr_field"] = hr_config.create_field(
        {"label": "Blood group", "key": "blood_group", "field_type": "text", "section_id": section}
    )
    c.target["hr_spare_field"] = hr_config.create_field(
        {"label": "Spare", "field_type": "text", "section_id": section}
    )
    c.target["hr_requested_field"] = hr_config.create_field(
        {
            "label": "Locker",
            "field_type": "text",
            "section_id": str(HrFieldSection.objects.get(key="personal").pk),
        }
    )
    c.target["hr_section_order"] = lambda: [
        str(s.pk) for s in HrFieldSection.objects.order_by("order", "name", "id")
    ]
    c.target["hr_doctype"] = hr_config.create_document_type({"name": "Certificate"})
    c.target["hr_spare_doctype"] = hr_config.create_document_type({"name": "Spare type"})
    c.target["hr_exit_type"] = HrExitType.objects.get(key="other")
    for who, key in ((c.target["hana"], "hana_doc"), (c.w.employees["carol"], "carol_doc")):
        c.target[key] = EmployeeDocument.objects.create(
            employee=who,
            document_type=c.target["hr_doctype"],
            title="Certificate",
            file_id=uuid.uuid4(),
        )
    for who, key in (
        (c.target["hana"], "hana_equipment"),
        (c.w.employees["carol"], "carol_equipment"),
    ):
        c.target[key] = EmployeeEquipment.objects.create(
            employee=who,
            kind="laptop",
            make_model="Laptop",
            serial_or_tag=f"SN-{key}",
            issued_on="2031-01-01",
        )
    for who, key in ((c.target["hana"], "hana_request"), (c.w.employees["carol"], "carol_request")):
        c.target[key] = ProfileRequest.objects.create(employee=who)
        ProfileRequestItem.objects.create(
            request=c.target[key], kind="field", field=c.target["hr_requested_field"]
        )
    c.target["hr_template"] = hr_onboarding.create_template(
        {"name": "Standard", "tasks": [{"title": "Laptop", "assignee_rule": "hr"}]}
    )
    c.target["hr_spare_template"] = hr_onboarding.create_template(
        {"name": "Spare", "tasks": [{"title": "Badge", "assignee_rule": "hr"}]}
    )
    for who, key in (
        (c.target["hana"], "hana_checklist"),
        (c.w.employees["carol"], "carol_checklist"),
    ):
        c.target[key] = hr_onboarding.start_checklist(
            who.pk, c.target["hr_template"].pk, actor=SYSTEM_ACTOR
        )


def _payroll_setup(c: Ctx) -> None:
    """Payroll enabled with a currency, components, a structure, salaries for Hana (in scope of
    the holder) and Carol (outside it), a finalized run with payslips for February 2031 and a
    calculated run with an adjustment for March 2031."""
    import uuid

    from orgflow.common import clock
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services
    from orgflow.modules.organization import interface as org
    from orgflow.modules.payroll import config as pay_config
    from orgflow.modules.payroll import importing as pay_importing
    from orgflow.modules.payroll import inputs as pay_inputs
    from orgflow.modules.payroll import runs as pay_runs
    from orgflow.modules.payroll.models import ImportBatch, Payslip, RunLine

    org.update_organization({"base_currency": "USD"})
    module_services.set_module("payroll", True, actor=SYSTEM_ACTOR)
    hra = pay_config.create_component(
        {
            "code": "HRA",
            "name": "House rent",
            "kind": "earning",
            "calculation": "percent_of_basic",
            "default_percent": "50",
        }
    )
    c.target["pay_component"] = hra
    from orgflow.modules.payroll import overtime as pay_overtime

    c.target["pay_overtime_rule"] = pay_overtime.create_rule(
        {"job_title": "Matrix Engineer", "multiplier": "1.5"}
    )
    c.target["pay_spare_overtime_rule"] = pay_overtime.create_rule(
        {"job_title": "Matrix Spare", "rate": "100"}
    )
    from orgflow.modules.payroll import statutory_config as pay_statutory

    c.target["pay_tax_year"] = pay_statutory.create_tax_year(
        {
            "label": "2030-31",
            "start_date": "2030-07-01",
            "end_date": "2031-06-30",
            "slabs": [{"up_to": "1000", "rate": "0"}, {"up_to": None, "rate": "5"}],
        }
    )
    c.target["pay_spare_tax_year"] = pay_statutory.create_tax_year(
        {
            "label": "2034-35",
            "start_date": "2034-07-01",
            "end_date": "2035-06-30",
            "slabs": [{"up_to": None, "rate": "5"}],
        }
    )
    c.target["pay_bonus_type"] = pay_statutory.create_bonus_type(
        {"name": "Matrix festival", "calculation": "fixed", "value": "5"}
    )
    c.target["pay_spare_bonus_type"] = pay_statutory.create_bonus_type(
        {"name": "Matrix spare", "calculation": "fixed", "value": "5"}
    )
    c.target["pay_spare_component"] = pay_config.create_component(
        {"code": "SPARE", "name": "Spare", "kind": "earning", "calculation": "fixed"}
    )
    structure = pay_config.create_structure(
        {"name": "Standard", "lines": [{"component_id": str(hra.pk)}]}
    )
    c.target["pay_structure"] = structure
    c.target["pay_spare_structure"] = pay_config.create_structure({"name": "Spare", "lines": []})
    for who in (c.target["hana"], c.w.employees["carol"]):
        pay_config.assign_salary(
            who.pk,
            {
                "structure_id": str(structure.pk),
                "basic": "1000",
                "effective_from": "2030-01-01",
            },
        )
    from orgflow.modules.payroll.models import (
        EmployeePaymentMethod as PayMethod,
    )
    from orgflow.modules.payroll.models import PaymentFileLayout, PaymentInstitution

    c.target["pay_institution"] = PaymentInstitution.objects.create(
        kind="bank", name="Matrix Bank One", routing_number="111111111"
    )
    c.target["pay_spare_institution"] = PaymentInstitution.objects.create(
        kind="bank", name="Matrix Bank Spare"
    )
    layout_spec = {
        "columns": [{"field": "account_number"}, {"field": "amount"}],
        "header_row": True,
    }
    from orgflow.modules.payroll.payment_render import normalize_spec as pay_normalize

    c.target["pay_layout"] = PaymentFileLayout.objects.create(
        name="Matrix bank CSV", applies_to="bank", spec=pay_normalize(layout_spec, "bank")
    )
    c.target["pay_spare_layout"] = PaymentFileLayout.objects.create(
        name="Matrix spare", applies_to="bank", spec=pay_normalize(layout_spec, "bank")
    )
    for who in (c.target["hana"], c.w.employees["carol"]):
        PayMethod.objects.create(
            employee=who,
            kind="bank",
            institution=c.target["pay_institution"],
            account_name="Matrix",
            account_number="0000-DEMO-0042",
            effective_from=dt.date(2030, 1, 1),
        )
    final = pay_runs.create_run(2031, 2)
    pay_runs.calculate_now(final.pk)
    pay_runs.finalize_run(final.pk)
    c.target["pay_final"] = final
    for line in RunLine.objects.filter(run=final):
        Payslip.objects.create(run_line=line, file_id=uuid.uuid4(), published_at=clock.now())
    run = pay_runs.create_run(2031, 3)
    c.target["pay_adjustment"] = pay_runs.add_adjustment(
        run.pk,
        {
            "employee_id": str(c.target["hana"].pk),
            "kind": "earning",
            "label": "Spot bonus",
            "amount": "50",
        },
    )
    pay_runs.calculate_now(run.pk)
    c.target["pay_run"] = run
    for who, key in (
        (c.target["hana"], "pay_line_hana"),
        (c.w.employees["carol"], "pay_line_carol"),
    ):
        c.target[key] = RunLine.objects.get(run=run, employee=who)
    c.target["pay_template"] = pay_importing.create_template(
        {
            "name": "Monthly sheet",
            "kind": "attendance",
            "column_mapping": {"employee_code": "Code", "absent_days": "Absent"},
        }
    )
    c.target["pay_batch"] = ImportBatch.objects.create(
        kind="attendance",
        period=pay_inputs.get_or_create_period(2031, 3),
        file_id=uuid.uuid4(),
        original_name="march.csv",
        file_type="csv",
        uploaded_by=c.w.users["alice"],
    )


def _days_ago(days: int, time: str) -> str:
    day = dt.date.today() - dt.timedelta(days=days)
    return f"{day}T{time}:00Z"


def _correction_data(days: int) -> dict[str, str]:
    return {
        "work_date": str(dt.date.today() - dt.timedelta(days=days)),
        "check_in_at": _days_ago(days, "09:00"),
        "check_out_at": _days_ago(days, "17:00"),
        "reason": "Phone was off",
    }


def _bob_open(c: Ctx, want_open: bool) -> dict[str, Any]:
    """Make Bob checked out (for the check-in route) or checked in (for the check-out route)
    directly, so the call works whatever the module state is."""
    from orgflow.common import clock
    from orgflow.modules.attendance.models import AttendanceRecord

    bob = c.w.employees["bob"]
    AttendanceRecord.objects.filter(employee=bob).delete()
    if want_open:
        now = clock.now() - dt.timedelta(hours=1)
        AttendanceRecord.objects.create(
            employee=bob, work_date=now.date(), check_in_at=now, source="mobile", received_at=now
        )
    return {}


def _failed_job() -> Any:
    from orgflow.modules.jobs.models import Job

    return Job.objects.create(
        task="files.purge_unlinked", module="files", status="failed", last_error="boom"
    )


def _attendance_setup(c: Ctx) -> None:
    """Attendance enabled with shifts, a check-in area and corrections of Bob, Hana and Carol."""
    from orgflow.modules.attendance import config as attendance_config
    from orgflow.modules.attendance import corrections as attendance_corrections
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    module_services.set_module("attendance", True, actor=SYSTEM_ACTOR)
    c.target["shift"] = attendance_config.create_shift(
        {"name": "General", "start_time": "09:00", "end_time": "18:00"}
    )
    c.target["spare_shift"] = attendance_config.create_shift(
        {"name": "Spare", "start_time": "10:00", "end_time": "16:00"}
    )
    attendance_config.update_settings({"default_shift_id": str(c.target["shift"].pk)})
    c.target["shift_assignment"] = attendance_config.assign_shift(
        {
            "employee_ids": [str(c.target["hana"].pk)],
            "shift_id": str(c.target["shift"].pk),
            "valid_from": "2099-01-01",
        }
    )[0]
    attendance_config.set_geofence(
        c.w.branches["HQ"].pk, {"latitude": 23.78, "longitude": 90.41, "radius_m": 200}
    )

    def correction(user: User, days: int) -> Any:
        return attendance_corrections.request_correction(
            user.employee_id, _correction_data(days), user=user
        )

    c.target["bob_corr"] = correction(c.w.users["bob"], 5)
    c.target["bob_corr2"] = correction(c.w.users["bob"], 6)
    c.target["hana_corr"] = correction(c.target["hana_user"], 4)
    c.target["carol_corr"] = correction(c.w.users["carol"], 4)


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


@pytest.fixture(autouse=True)
def _email_is_set_up(settings: Any) -> None:
    """A person's account is reset by an emailed link (F3); without email only an Owner can."""
    settings.ORGFLOW_EMAIL_CONFIGURED = True


@pytest.mark.parametrize("key", PERMISSIONED, ids=[f"{m} /{r}" for m, r in PERMISSIONED])
def test_in_scope_succeeds_and_writes_audit(key: tuple[str, str]) -> None:
    spec, c = MATRIX[key], _ctx()
    holder = _holder(c, spec)
    before = AuditEntry.objects.count()
    response = _call(_client(holder), spec, c, True)
    assert response.status_code == spec.ok, response.content
    if spec.writes:
        new = AuditEntry.objects.order_by("-at")[: AuditEntry.objects.count() - before]
        # Yearly entitlements granted on first use are written by the system, not the caller.
        automatic = ("leave_balance.entitlement", "leave_balance.carry_forward")
        by_caller = [e for e in new if e.action not in automatic]
        assert new and by_caller and all(e.actor_user_id == holder.pk for e in by_caller)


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


def test_administrator_can_read_every_management_route_and_no_business_route() -> None:
    """The Administrator reads installation-management routes only; business-data routes (leave
    applications, balances, reports) stay closed to it (authorization-model.md 6a)."""
    from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE

    c = _ctx()
    admin = c.w.users["dan"]
    for key in PERMISSIONED:
        spec = MATRIX[key]
        if spec.writes:
            continue
        response = _call(_client(User.objects.get(pk=admin.pk)), spec, c, True)
        if spec.permission in ADMINISTRATOR_BASELINE:
            assert response.status_code == spec.ok, (key, response.content)
        else:
            assert response.status_code == 403, (key, response.content)
    assert administrator_role().assignments.filter(user=admin).exists()
