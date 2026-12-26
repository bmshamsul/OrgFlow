"""HTTP API for users, roles, permissions, role assignments, effective access, sensitive access
and login history (P1-F.2). Role administration is organization-scope only (DR-10d)."""

import uuid
from typing import Any

from django.db import transaction
from django.db.models import Count, Prefetch, Q
from drf_spectacular.utils import extend_schema, inline_serializer
from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from orgflow.common.api import (
    PAGE_DOC,
    PAGE_PARAMS,
    body,
    choice_param,
    page,
    paged,
    params,
    query,
    uuid_param,
)
from orgflow.common.errors import NotFound, ValidationFailed
from orgflow.common.schema import error_response
from orgflow.modules.accounts import delivery, overview, roles, services, sessions, templates
from orgflow.modules.accounts.access import acting_user, actor, scope
from orgflow.modules.accounts.authorization import resolve, users_holding
from orgflow.modules.accounts.baseline import ORGANIZATION_ONLY
from orgflow.modules.accounts.models import (
    SCOPES,
    Permission,
    Role,
    RolePermission,
    User,
    UserRole,
)
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import DeclaredAPIView, RequiresPermission, current
from orgflow.modules.people.interface import employees

NO_STORE = {"Cache-Control": "no-store"}


class _AccountsView(DeclaredAPIView):
    module = "accounts"


# --- users --------------------------------------------------------------------------------------


def user_body(u: User, *, viewer: User | None = None) -> dict[str, Any]:
    """``viewer`` adds ``can_manage`` (single-account responses only: it costs queries)."""
    employee = u.employee
    data: dict[str, Any] = {
        "id": u.pk,
        "email": u.email,
        "display_name": u.display_name,
        "is_active": u.is_active,
        "must_change_password": u.must_change_password,
        "employee": None
        if employee is None
        else {
            "id": employee.pk,
            "employee_code": employee.employee_code,
            "full_name": employee.full_name,
        },
        "last_login_at": u.last_login_at,
        "created_at": u.created_at,
    }
    if viewer is not None:
        data["can_manage"] = roles.can_act_on(viewer, u)
    return data


_EmployeeRef = inline_serializer(
    "UserEmployeeRef",
    {
        "id": serializers.UUIDField(),
        "employee_code": serializers.CharField(),
        "full_name": serializers.CharField(),
    },
)
_User = inline_serializer(
    "User",
    {
        "id": serializers.UUIDField(),
        "email": serializers.EmailField(),
        "display_name": serializers.CharField(),
        "is_active": serializers.BooleanField(),
        "must_change_password": serializers.BooleanField(),
        "employee": _EmployeeRef.__class__(allow_null=True),
        "last_login_at": serializers.DateTimeField(allow_null=True),
        "created_at": serializers.DateTimeField(),
        "can_manage": serializers.BooleanField(
            required=False,
            help_text="Single-account responses: the Owner, sensitive-level and Administrator "
            "rules would let the caller reset the password, sign out or deactivate this account.",
        ),
    },
)
_UserCreate = inline_serializer(
    "UserCreate",
    {
        "email": serializers.EmailField(),
        "display_name": serializers.CharField(required=False),
        "employee_id": serializers.UUIDField(required=False, allow_null=True),
    },
)
_UserWithPassword = inline_serializer(
    "UserWithTemporaryPassword",
    {
        "user": _User,
        "temporary_password": serializers.CharField(
            allow_blank=True,
            help_text="Shown once; the user must change it at first login. Empty when a link "
            "was emailed to the person instead (delivery is then 'link'): show no password.",
        ),
        "delivery": serializers.ChoiceField(choices=["password", "link"]),
    },
)


def _users(request: Request, code: str) -> Any:
    return User.objects.select_related("employee").filter(scope(request, code).user_q())


def _user_or_404(request: Request, code: str, user_id: str) -> User:
    found: User | None
    try:
        found = _users(request, code).filter(pk=uuid.UUID(user_id)).first()
    except ValueError:
        found = None
    if found is None or not _users(request, "accounts.user.view").filter(pk=found.pk).exists():
        raise NotFound("User not found.")
    return found


def _check_employee_ref(request: Request, employee_id: Any) -> None:
    if employee_id in (None, ""):
        return
    view = scope(request, "people.employee.view")
    try:
        target = employees().filter(pk=uuid.UUID(str(employee_id))).first()
    except ValueError:
        target = None
    if target is None or not view.contains_employee(target):
        raise ValidationFailed(
            details=[
                {
                    "field": "employee_id",
                    "code": "NOT_FOUND",
                    "message": "Active employee not found.",
                }
            ]
        )


class UserListView(_AccountsView):
    feature = "accounts.users"
    access = {
        "GET": RequiresPermission("accounts.user.view"),
        "POST": RequiresPermission("accounts.user.create"),
    }

    @extend_schema(
        operation_id="usersList",
        summary="User accounts in the caller's scope",
        parameters=PAGE_DOC
        + params(
            ("q", str, "Search email or display name"),
            ("status", str, "active, inactive or all (default)"),
        ),
        responses={200: paged("UserPage", _User)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, PAGE_PARAMS | {"q", "status"})
        status = choice_param(params, "status", ("active", "inactive", "all"), "all")
        queryset = _users(request, "accounts.user.view")
        if status != "all":
            queryset = queryset.filter(is_active=status == "active")
        if params.get("q"):
            queryset = queryset.filter(
                Q(email__icontains=params["q"]) | Q(display_name__icontains=params["q"])
            )
        return page(request, self, queryset.order_by("email"), user_body)

    @extend_schema(
        operation_id="usersCreate",
        summary="Create a user with a one-time temporary password",
        request=_UserCreate,
        responses={201: _UserWithPassword, 400: error_response("VALIDATION_ERROR")},
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        if not scope(request, "accounts.user.create").all:
            # Narrower creators must link the new account to an employee in their range.
            target = data.get("employee_id")
            create = scope(request, "accounts.user.create")
            try:
                found = employees().filter(pk=uuid.UUID(str(target))).first() if target else None
            except ValueError:
                found = None
            if found is None or not create.contains_employee(found):
                raise ValidationFailed(
                    details=[
                        {
                            "field": "employee_id",
                            "code": "OUT_OF_SCOPE",
                            "message": "Link the account to an employee in your range.",
                        }
                    ]
                )
        _check_employee_ref(request, data.get("employee_id"))
        mode = delivery.mode_for_new_account(
            acting_user(request), data.get("email"), data.get("employee_id")
        )
        created = services.create_user(
            data, actor=actor(request), deliver_link=mode == delivery.LINK
        )
        user = User.objects.select_related("employee").get(pk=created.user.pk)
        return Response(
            {
                "user": user_body(user),
                "temporary_password": created.temporary_password,
                "delivery": mode,
            },
            status=201,
            headers=NO_STORE,
        )


class UserDetailView(_AccountsView):
    feature = "accounts.users"
    access = {
        "GET": RequiresPermission("accounts.user.view"),
        "PATCH": RequiresPermission("accounts.user.update"),
    }

    @extend_schema(
        operation_id="usersGet",
        summary="A user account",
        responses={200: _User, 404: error_response("NOT_FOUND")},
    )
    def get(self, request: Request, user_id: str) -> Response:
        return Response(
            user_body(
                _user_or_404(request, "accounts.user.view", user_id), viewer=acting_user(request)
            )
        )

    @extend_schema(
        operation_id="usersUpdate",
        summary="Update the display name",
        request=inline_serializer("UserUpdate", {"display_name": serializers.CharField()}),
        responses={200: _User},
    )
    def patch(self, request: Request, user_id: str) -> Response:
        target = _user_or_404(request, "accounts.user.update", user_id)
        data = body(request)
        unknown = sorted(set(data) - {"display_name"})
        if unknown:
            raise ValidationFailed(
                details=[
                    {"field": n, "code": "UNKNOWN_FIELD", "message": "Unknown field."}
                    for n in unknown
                ]
            )
        with transaction.atomic():
            locked = User.objects.select_for_update().get(pk=target.pk)
            before = {"display_name": locked.display_name}
            locked.display_name = str(data.get("display_name") or "").strip()[:150]
            locked.save()
            record(
                module="accounts",
                action="user.update",
                entity_type="accounts.user",
                entity_id=locked.pk,
                actor=actor(request),
                before=before,
                after={"display_name": locked.display_name},
            )
        return Response(
            user_body(
                User.objects.select_related("employee").get(pk=target.pk),
                viewer=acting_user(request),
            )
        )


class _UserAction(_AccountsView):
    feature = "accounts.users"

    def target(self, request: Request, code: str, user_id: str) -> User:
        return _user_or_404(request, code, user_id)


class UserDeactivateView(_UserAction):
    access = RequiresPermission("accounts.user.activate")

    @extend_schema(
        operation_id="usersDeactivate",
        summary="Deactivate a user; sessions and tokens are revoked",
        request=None,
        responses={200: _User, 409: error_response("DEPENDENCY_VIOLATION (last administrator)")},
    )
    def post(self, request: Request, user_id: str) -> Response:
        target = self.target(request, "accounts.user.activate", user_id)
        with roles.manageable_target(acting_user(request), target, "user.deactivate"):
            services.deactivate_user(target.pk, actor=actor(request))
        return Response(
            user_body(
                User.objects.select_related("employee").get(pk=target.pk),
                viewer=acting_user(request),
            )
        )


class UserActivateView(_UserAction):
    access = RequiresPermission("accounts.user.activate")

    @extend_schema(
        operation_id="usersActivate",
        summary="Reactivate a user (old sessions stay revoked)",
        request=None,
        responses={200: _User},
    )
    def post(self, request: Request, user_id: str) -> Response:
        target = self.target(request, "accounts.user.activate", user_id)
        with roles.manageable_target(acting_user(request), target, "user.activate"):
            services.reactivate_user(target.pk, actor=actor(request))
        return Response(
            user_body(
                User.objects.select_related("employee").get(pk=target.pk),
                viewer=acting_user(request),
            )
        )


class UserResetPasswordView(_UserAction):
    access = RequiresPermission("accounts.user.reset_password")

    @extend_schema(
        operation_id="usersResetPassword",
        summary="Administrator reset: one-time temporary password, forced change, sessions revoked",
        request=None,
        responses={200: _UserWithPassword},
    )
    def post(self, request: Request, user_id: str) -> Response:
        target = self.target(request, "accounts.user.reset_password", user_id)
        with roles.manageable_target(acting_user(request), target, "user.reset_password"):
            mode = delivery.mode_for_reset(acting_user(request), target)
            result = services.admin_reset_password(
                target.pk, actor=actor(request), deliver_link=mode == delivery.LINK
            )
        user = User.objects.select_related("employee").get(pk=target.pk)
        return Response(
            {
                "user": user_body(user, viewer=acting_user(request)),
                "temporary_password": result.temporary_password,
                "delivery": mode,
            },
            headers=NO_STORE,
        )


class UserLinkEmployeeView(_UserAction):
    access = RequiresPermission("accounts.user.link_employee")

    @extend_schema(
        operation_id="usersLinkEmployee",
        summary="Link the account to an employee, or unlink with null",
        request=inline_serializer(
            "LinkEmployee", {"employee_id": serializers.UUIDField(allow_null=True)}
        ),
        responses={200: _User},
    )
    def post(self, request: Request, user_id: str) -> Response:
        target = self.target(request, "accounts.user.link_employee", user_id)
        roles.deny_self_link(acting_user(request), target)
        employee_id = body(request).get("employee_id")
        _check_employee_ref(request, employee_id)
        delivery.require_owner_to_link(acting_user(request), employee_id)
        services.link_employee(target.pk, employee_id, actor=actor(request))
        return Response(
            user_body(
                User.objects.select_related("employee").get(pk=target.pk),
                viewer=acting_user(request),
            )
        )


class UserRevokeSessionsView(_UserAction):
    access = RequiresPermission("accounts.session.revoke")

    @extend_schema(
        operation_id="usersRevokeSessions",
        summary="Sign the user out everywhere",
        request=None,
        responses={
            200: inline_serializer("Revoked", {"revoked_sessions": serializers.IntegerField()})
        },
    )
    def post(self, request: Request, user_id: str) -> Response:
        target = self.target(request, "accounts.session.revoke", user_id)
        with roles.manageable_target(acting_user(request), target, "session.revoke_all"):
            count = sessions.revoke_all(target, reason="revoked_by_administrator")
            record(
                module="accounts",
                action="session.revoke_all",
                entity_type="accounts.user",
                entity_id=target.pk,
                actor=actor(request),
                context={"revoked_sessions": count},
            )
        return Response({"revoked_sessions": count})


_ScopeSet = inline_serializer(
    "ScopeSet",
    {
        "all": serializers.BooleanField(),
        "own_account": serializers.BooleanField(),
        "employee_ids": serializers.ListField(child=serializers.UUIDField()),
        "department_ids": serializers.ListField(child=serializers.UUIDField()),
        "branch_ids": serializers.ListField(child=serializers.UUIDField()),
    },
)


class UserEffectiveAccessView(_AccountsView):
    """Effective-access preview: the same resolver the enforcement uses (scenario 15)."""

    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.view")

    @extend_schema(
        operation_id="usersEffectiveAccess",
        summary="Effective scope of one permission for a user",
        parameters=params(("permission", str, "Permission code")),
        responses={
            200: inline_serializer(
                "EffectiveAccess", {"permission": serializers.CharField(), "scope": _ScopeSet}
            )
        },
    )
    def get(self, request: Request, user_id: str) -> Response:
        params = query(request, {"permission"})
        code = params.get("permission", "")
        if not Permission.objects.filter(code=code, is_registered=True).exists():
            raise ValidationFailed(
                details=[
                    {"field": "permission", "code": "NOT_FOUND", "message": "Unknown permission."}
                ]
            )
        try:
            target = User.objects.select_related("employee").get(pk=uuid.UUID(user_id))
        except (User.DoesNotExist, ValueError) as exc:
            raise NotFound("User not found.") from exc
        return Response({"permission": code, "scope": resolve(target, code).as_dict()})


_Limit = inline_serializer(
    "AccessLimit",
    {
        "kind": serializers.CharField(),
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "include_descendants": serializers.BooleanField(),
    },
)
_Source = inline_serializer(
    "AccessSource",
    {
        "role_id": serializers.UUIDField(),
        "role_name": serializers.CharField(),
        "system_key": serializers.CharField(allow_null=True),
        "scope": serializers.CharField(),
        "limits": _Limit.__class__(many=True),
    },
)
_HeldPermission = inline_serializer(
    "HeldPermission",
    {
        "code": serializers.CharField(),
        "label": serializers.CharField(),
        "description": serializers.CharField(),
        "module": serializers.CharField(),
        "module_label": serializers.CharField(),
        "sensitive": serializers.BooleanField(),
        "reach": serializers.CharField(help_text="The widest scope any source gives."),
        "module_enabled": serializers.BooleanField(),
        "sources": _Source.__class__(many=True),
        "order": serializers.IntegerField(),
    },
)


class UserAccessOverviewView(_AccountsView):
    """Every right a person holds, with the levels it comes from (access step 3)."""

    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.view")

    @extend_schema(
        operation_id="usersAccessOverview",
        summary="Everything a person can do, and where each right comes from",
        responses={
            200: inline_serializer(
                "AccessOverview",
                {
                    "user_id": serializers.UUIDField(),
                    "permissions": _HeldPermission.__class__(many=True),
                    "implicit": inline_serializer(
                        "ImplicitRight",
                        {"key": serializers.CharField(), "text": serializers.CharField()},
                    ).__class__(many=True),
                },
            )
        },
    )
    def get(self, request: Request, user_id: str) -> Response:
        target = _user_or_404(request, "accounts.role.view", user_id)
        return Response(
            {
                "user_id": target.pk,
                "permissions": overview.permissions_overview(target),
                "implicit": overview.implicit_rights(target),
            }
        )


# --- permissions and roles ----------------------------------------------------------------------

_Permission = inline_serializer(
    "Permission",
    {
        "code": serializers.CharField(),
        "module": serializers.CharField(),
        "description": serializers.CharField(),
        "category": serializers.CharField(),
        "sensitive": serializers.BooleanField(),
        "organization_only": serializers.BooleanField(
            help_text="Only the organization scope may be granted."
        ),
        "label": serializers.CharField(help_text="Short name shown in the access-level editor."),
        "module_label": serializers.CharField(),
        "allowed_scopes": serializers.ListField(
            child=serializers.CharField(), help_text="Scopes this right may be granted at."
        ),
        "group": serializers.CharField(help_text="Group heading (the module's name)."),
        "order": serializers.IntegerField(
            help_text="Position of the module, then of the right inside it."
        ),
    },
)
_Grant = inline_serializer(
    "Grant", {"permission": serializers.CharField(), "scope": serializers.CharField()}
)
_Role = inline_serializer(
    "Role",
    {
        "id": serializers.UUIDField(),
        "name": serializers.CharField(),
        "description": serializers.CharField(),
        "is_system": serializers.BooleanField(),
        "system_key": serializers.CharField(allow_null=True, required=False),
        "is_active": serializers.BooleanField(),
        "grants": _Grant.__class__(many=True),
        "active_holders": serializers.IntegerField(),
    },
)
_RoleWrite = inline_serializer(
    "RoleWrite",
    {
        "name": serializers.CharField(required=False),
        "description": serializers.CharField(required=False),
        "grants": _Grant.__class__(many=True, required=False),
    },
)


# Modules in the order the access-level editor lists them: business areas first, then the
# installation-management ones. A module not named here follows in registration order.
GROUP_ORDER = (
    "people",
    "organization",
    "hr",
    "attendance",
    "leave",
    "payroll",
    "requisitions",
    "recruitment",
    "performance",
    "training",
    "tasks",
    "projects",
    "finance",
    "sales",
    "announcements",
    "messaging",
    "documents",
    "calendar",
    "forms",
    "accounts",
    "modules",
    "audit",
    "approvals",
    "printing",
    "jobs",
)


def _declarations() -> dict[str, tuple[str, str, int, str]]:
    """code -> (module name, label, position, description) from the registered manifests."""
    out: dict[str, tuple[str, str, int, str]] = {}
    for index, manifest in enumerate(current().registry):
        known = GROUP_ORDER.index(manifest.key) if manifest.key in GROUP_ORDER else None
        base = (known if known is not None else len(GROUP_ORDER) + index) * 1000
        for offset, spec in enumerate(manifest.permissions):
            out[spec.code] = (
                manifest.name,
                spec.label or spec.code,
                base + offset,
                spec.description,
            )
    return out


def permission_body(
    p: Permission, declared: dict[str, tuple[str, str, int, str]] | None = None
) -> dict[str, Any]:
    module_name, label, order, description = (declared or _declarations()).get(
        p.code, (p.module, p.code, 10_000, p.description)
    )
    organization_only = p.code in ORGANIZATION_ONLY
    return {
        "code": p.code,
        "module": p.module,
        "description": description,
        "category": p.category,
        "sensitive": p.sensitive,
        "organization_only": organization_only,
        "label": label,
        "module_label": module_name,
        "allowed_scopes": ["organization"] if organization_only else list(SCOPES),
        "group": module_name,
        "order": order,
    }


def role_body(r: Role) -> dict[str, Any]:
    prefetched = "grants" in getattr(r, "_prefetched_objects_cache", {})
    rows = r.grants.all() if prefetched else r.grants.select_related("permission")
    grants = sorted((g.permission.code, g.scope) for g in rows)
    holders = (
        r.holders  # annotated by the list view
        if hasattr(r, "holders")
        else r.assignments.filter(user__is_active=True).count()
    )
    return {
        "id": r.pk,
        "name": r.name,
        "description": r.description,
        "is_system": r.is_system,
        "system_key": r.system_key,
        "is_active": r.is_active,
        "grants": [{"permission": c, "scope": s} for c, s in grants],
        "active_holders": holders,
    }


class PermissionListView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.view")

    @extend_schema(
        operation_id="permissionsList",
        summary="Registered permissions",
        parameters=PAGE_DOC + params(("module", str, "Module key")),
        responses={200: paged("PermissionPage", _Permission)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, PAGE_PARAMS | {"module"})
        queryset = Permission.objects.filter(is_registered=True)
        if params.get("module"):
            queryset = queryset.filter(module=params["module"])
        declared = _declarations()
        return page(
            request,
            self,
            queryset.order_by("code"),
            lambda p: permission_body(p, declared),
        )


class RoleListView(_AccountsView):
    feature = "accounts.roles"
    access = {
        "GET": RequiresPermission("accounts.role.view"),
        "POST": RequiresPermission("accounts.role.manage"),
    }

    @extend_schema(
        operation_id="rolesList",
        summary="Roles",
        parameters=PAGE_DOC,
        responses={200: paged("RolePage", _Role)},
    )
    def get(self, request: Request) -> Response:
        query(request, PAGE_PARAMS)
        queryset = (
            Role.objects.annotate(
                holders=Count("assignments", filter=Q(assignments__user__is_active=True))
            )
            .prefetch_related(
                Prefetch("grants", queryset=RolePermission.objects.select_related("permission"))
            )
            .order_by("name")
        )
        return page(request, self, queryset, role_body)

    @extend_schema(
        operation_id="rolesCreate",
        summary="Create a role",
        request=_RoleWrite,
        responses={
            201: _Role,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("PERMISSION_DENIED"),
        },
    )
    def post(self, request: Request) -> Response:
        role = roles.create_role(body(request), actor=acting_user(request))
        return Response(role_body(role), status=201)


def _role_or_404(role_id: str) -> Role:
    try:
        return Role.objects.get(pk=uuid.UUID(role_id))
    except (Role.DoesNotExist, ValueError) as exc:
        raise NotFound("Role not found.") from exc


class RoleDetailView(_AccountsView):
    feature = "accounts.roles"
    access = {
        "GET": RequiresPermission("accounts.role.view"),
        "PATCH": RequiresPermission("accounts.role.manage"),
        "DELETE": RequiresPermission("accounts.role.manage"),
    }

    @extend_schema(operation_id="rolesGet", summary="A role", responses={200: _Role})
    def get(self, request: Request, role_id: str) -> Response:
        return Response(role_body(_role_or_404(role_id)))

    @extend_schema(
        operation_id="rolesUpdate",
        summary="Update a role (system roles cannot be changed)",
        request=_RoleWrite,
        responses={200: _Role},
    )
    def patch(self, request: Request, role_id: str) -> Response:
        role = roles.update_role(
            _role_or_404(role_id).pk, body(request), actor=acting_user(request)
        )
        return Response(role_body(role))

    @extend_schema(
        operation_id="rolesDelete",
        summary="Delete an unassigned role",
        responses={204: None, 409: error_response("DEPENDENCY_VIOLATION")},
    )
    def delete(self, request: Request, role_id: str) -> Response:
        roles.delete_role(_role_or_404(role_id).pk, actor=acting_user(request))
        return Response(status=204)


class RoleDeactivateView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.manage")

    @extend_schema(
        operation_id="rolesDeactivate",
        summary="Deactivate a role (its grants stop applying)",
        request=None,
        responses={200: _Role},
    )
    def post(self, request: Request, role_id: str) -> Response:
        return Response(
            role_body(
                roles.set_role_active(_role_or_404(role_id).pk, False, actor=acting_user(request))
            )
        )


class RoleReactivateView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.manage")

    @extend_schema(
        operation_id="rolesReactivate",
        summary="Reactivate a role",
        request=None,
        responses={200: _Role},
    )
    def post(self, request: Request, role_id: str) -> Response:
        return Response(
            role_body(
                roles.set_role_active(_role_or_404(role_id).pk, True, actor=acting_user(request))
            )
        )


_Template = inline_serializer(
    "RoleTemplate",
    {
        "key": serializers.CharField(),
        "name": serializers.CharField(),
        "description": serializers.CharField(),
        "grants": _Grant.__class__(many=True),
        "sensitive": serializers.BooleanField(help_text="Only an Owner can create it."),
        "exists": serializers.BooleanField(help_text="A level with this name already exists."),
    },
)


def template_body(
    t: templates.Template, registered: set[str], sensitive: set[str], names: set[str]
) -> dict[str, Any]:
    return {
        "key": t.key,
        "name": t.name,
        "description": t.description,
        "grants": [{"permission": c, "scope": s} for c, s in templates.grants_of(t, registered)],
        "sensitive": templates.sensitive_in(t, sensitive),
        "exists": t.name.lower() in names,
    }


class RoleTemplateListView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.view")

    @extend_schema(
        operation_id="roleTemplatesList",
        summary="Ready-made access levels",
        responses={
            200: inline_serializer("RoleTemplateList", {"results": _Template.__class__(many=True)})
        },
    )
    def get(self, request: Request) -> Response:
        permissions = list(Permission.objects.filter(is_registered=True))
        registered = {p.code for p in permissions}
        sensitive = {p.code for p in permissions if p.sensitive}
        names = {n.lower() for n in Role.objects.values_list("name", flat=True)}
        return Response(
            {
                "results": [
                    template_body(t, registered, sensitive, names) for t in templates.TEMPLATES
                ]
            }
        )


class RoleFromTemplateView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.manage")

    @extend_schema(
        operation_id="rolesFromTemplate",
        summary="Create an access level from a ready-made one",
        request=inline_serializer(
            "RoleFromTemplate",
            {"template": serializers.CharField(), "name": serializers.CharField(required=False)},
        ),
        responses={
            201: _Role,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("OWNER_REQUIRED"),
        },
    )
    def post(self, request: Request) -> Response:
        role = roles.create_from_template(body(request), actor=acting_user(request))
        return Response(role_body(role), status=201)


class RoleCopyView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.manage")

    @extend_schema(
        operation_id="rolesCopy",
        summary="Copy an access level",
        request=inline_serializer("RoleCopy", {"name": serializers.CharField(required=False)}),
        responses={
            201: _Role,
            400: error_response("VALIDATION_ERROR"),
            403: error_response("OWNER_REQUIRED"),
        },
    )
    def post(self, request: Request, role_id: str) -> Response:
        role = roles.copy_role(_role_or_404(role_id).pk, body(request), actor=acting_user(request))
        return Response(role_body(role), status=201)


_Holder = inline_serializer(
    "RoleHolder",
    {
        "assignment_id": serializers.UUIDField(),
        "user_id": serializers.UUIDField(),
        "display_name": serializers.CharField(),
        "email": serializers.EmailField(),
        "is_active": serializers.BooleanField(),
        "employee": inline_serializer(
            "RoleHolderEmployee",
            {
                "id": serializers.UUIDField(),
                "employee_code": serializers.CharField(),
                "full_name": serializers.CharField(),
                "branch": serializers.CharField(allow_null=True),
                "department": serializers.CharField(allow_null=True),
            },
        ).__class__(allow_null=True),
        "limits": _Limit.__class__(many=True),
        "assigned_at": serializers.DateTimeField(),
        "assigned_by": serializers.CharField(allow_null=True),
    },
)


class RoleHoldersView(_AccountsView):
    """The people who hold an access level. A person's employee details (code, office,
    department) are shown only to a viewer whose employee-directory scope reaches that person."""

    feature = "accounts.roles"
    access = RequiresPermission("accounts.role.view")

    @extend_schema(
        operation_id="rolesHolders",
        summary="People with this access level",
        parameters=PAGE_DOC,
        responses={200: paged("RoleHolderPage", _Holder)},
    )
    def get(self, request: Request, role_id: str) -> Response:
        query(request, PAGE_PARAMS)
        role = _role_or_404(role_id)
        view = scope(request, "people.employee.view")
        queryset = (
            UserRole.objects.filter(role=role)
            .select_related(
                "user", "user__employee__department", "user__employee__branch", "assigned_by"
            )
            .prefetch_related("targets__department", "targets__branch")
            .order_by("user__display_name", "user__email", "id")
        )

        def row(a: UserRole) -> dict[str, Any]:
            employee = a.user.employee
            visible = employee is not None and view.contains_employee(employee)
            limits = overview.assignment_limits(a)
            return {
                "assignment_id": a.pk,
                "user_id": a.user_id,
                "display_name": a.user.display_name,
                "email": a.user.email,
                "is_active": a.user.is_active,
                "employee": None
                if not visible or employee is None
                else {
                    "id": employee.pk,
                    "employee_code": employee.employee_code,
                    "full_name": employee.full_name,
                    "branch": employee.branch.name if employee.branch else None,
                    "department": employee.department.name if employee.department else None,
                },
                "limits": limits,
                "assigned_at": a.created_at,
                "assigned_by": a.assigned_by.display_name if a.assigned_by else None,
            }

        return page(request, self, queryset, row)


# --- assignments --------------------------------------------------------------------------------

_Target = inline_serializer(
    "AccessTarget",
    {
        "id": serializers.UUIDField(),
        "kind": serializers.CharField(),
        "target_id": serializers.UUIDField(),
        "include_descendants": serializers.BooleanField(),
    },
)
_Assignment = inline_serializer(
    "RoleAssignment",
    {
        "id": serializers.UUIDField(),
        "user_id": serializers.UUIDField(),
        "role": inline_serializer(
            "RoleRef",
            {
                "id": serializers.UUIDField(),
                "name": serializers.CharField(),
                "is_system": serializers.BooleanField(),
                "system_key": serializers.CharField(allow_null=True, required=False),
            },
        ),
        "targets": _Target.__class__(many=True),
        "created_at": serializers.DateTimeField(),
    },
)
_TargetWrite = inline_serializer(
    "AccessTargetWrite",
    {
        "kind": serializers.ChoiceField(choices=["department", "branch"]),
        "id": serializers.UUIDField(),
        "include_descendants": serializers.BooleanField(required=False),
    },
)


def assignment_body(a: UserRole) -> dict[str, Any]:
    return {
        "id": a.pk,
        "user_id": a.user_id,
        "role": {
            "id": a.role.pk,
            "name": a.role.name,
            "is_system": a.role.is_system,
            "system_key": a.role.system_key,
        },
        "targets": [
            {
                "id": t.pk,
                "kind": t.kind,
                "target_id": t.department_id or t.branch_id,
                "include_descendants": t.include_descendants,
            }
            for t in sorted(a.targets.all(), key=lambda t: (t.kind, t.created_at))
        ],
        "created_at": a.created_at,
    }


class AssignmentListView(_AccountsView):
    feature = "accounts.roles"
    access = {
        "GET": RequiresPermission("accounts.role.view"),
        "POST": RequiresPermission("accounts.user.assign_role"),
    }

    @extend_schema(
        operation_id="roleAssignmentsList",
        summary="Role assignments",
        parameters=PAGE_DOC + params(("user", str, "User ID"), ("role", str, "Role ID")),
        responses={200: paged("RoleAssignmentPage", _Assignment)},
    )
    def get(self, request: Request) -> Response:
        params = query(request, PAGE_PARAMS | {"user", "role"})
        queryset = (
            UserRole.objects.select_related("role")
            .prefetch_related("targets")
            .order_by("created_at", "id")
        )
        user_id, role_id = uuid_param(params, "user"), uuid_param(params, "role")
        if user_id:
            queryset = queryset.filter(user_id=user_id)
        if role_id:
            queryset = queryset.filter(role_id=role_id)
        return page(request, self, queryset, assignment_body)

    @extend_schema(
        operation_id="roleAssignmentsCreate",
        summary="Assign a role (never to yourself)",
        request=inline_serializer(
            "RoleAssignmentCreate",
            {
                "user_id": serializers.UUIDField(),
                "role_id": serializers.UUIDField(),
                "targets": _TargetWrite.__class__(many=True, required=False),
            },
        ),
        responses={
            201: _Assignment,
            403: error_response("PERMISSION_DENIED"),
            409: error_response("CONFLICT"),
        },
    )
    def post(self, request: Request) -> Response:
        data = body(request)
        unknown = sorted(set(data) - {"user_id", "role_id", "targets"})
        if unknown:
            raise ValidationFailed(
                details=[
                    {"field": n, "code": "UNKNOWN_FIELD", "message": "Unknown field."}
                    for n in unknown
                ]
            )
        assignment = roles.assign_role(
            str(data.get("user_id") or ""),
            str(data.get("role_id") or ""),
            targets=data.get("targets"),
            actor=acting_user(request),
        )
        return Response(
            assignment_body(UserRole.objects.select_related("role").get(pk=assignment.pk)),
            status=201,
        )


class AssignmentDetailView(_AccountsView):
    feature = "accounts.roles"
    access = {
        "GET": RequiresPermission("accounts.role.view"),
        "DELETE": RequiresPermission("accounts.user.assign_role"),
    }

    @extend_schema(
        operation_id="roleAssignmentsGet", summary="A role assignment", responses={200: _Assignment}
    )
    def get(self, request: Request, assignment_id: str) -> Response:
        try:
            found = UserRole.objects.select_related("role").get(pk=uuid.UUID(assignment_id))
        except (UserRole.DoesNotExist, ValueError) as exc:
            raise NotFound("Role assignment not found.") from exc
        return Response(assignment_body(found))

    @extend_schema(
        operation_id="roleAssignmentsDelete",
        summary="Remove a role assignment",
        responses={204: None, 409: error_response("DEPENDENCY_VIOLATION (last administrator)")},
    )
    def delete(self, request: Request, assignment_id: str) -> Response:
        roles.remove_assignment(assignment_id, actor=acting_user(request))
        return Response(status=204)


class AssignmentTargetsView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.user.assign_role")

    @extend_schema(
        operation_id="roleAssignmentTargetsAdd",
        summary="Add access targets to an assignment",
        request=inline_serializer(
            "AccessTargetsAdd", {"targets": _TargetWrite.__class__(many=True)}
        ),
        responses={200: _Assignment},
    )
    def post(self, request: Request, assignment_id: str) -> Response:
        assignment = roles.add_targets(
            assignment_id, body(request).get("targets"), actor=acting_user(request)
        )
        return Response(
            assignment_body(UserRole.objects.select_related("role").get(pk=assignment.pk))
        )


class AssignmentTargetDetailView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.user.assign_role")

    @extend_schema(
        operation_id="roleAssignmentTargetsRemove",
        summary="Remove an access target",
        responses={204: None},
    )
    def delete(self, request: Request, assignment_id: str, target_id: str) -> Response:
        roles.remove_target(assignment_id, target_id, actor=acting_user(request))
        return Response(status=204)


class SensitiveAccessView(_AccountsView):
    feature = "accounts.roles"
    access = RequiresPermission("accounts.sensitive_access.view")

    @extend_schema(
        operation_id="sensitiveAccess",
        summary="Who holds each sensitive permission (6a R6)",
        responses={
            200: inline_serializer(
                "SensitiveAccess",
                {
                    "results": inline_serializer(
                        "SensitiveHolders",
                        {
                            "permission": serializers.CharField(),
                            "users": _User.__class__(many=True),
                        },
                    ).__class__(many=True)
                },
            )
        },
    )
    def get(self, request: Request) -> Response:
        codes = list(
            Permission.objects.filter(sensitive=True, is_registered=True)
            .order_by("code")
            .values_list("code", flat=True)
        )
        holders = users_holding(codes)
        users = {
            u.pk: u
            for u in User.objects.select_related("employee").filter(
                pk__in={i for ids in holders.values() for i in ids}
            )
        }
        return Response(
            {
                "results": [
                    {"permission": c, "users": [user_body(users[i]) for i in holders[c]]}
                    for c in codes
                ]
            }
        )
