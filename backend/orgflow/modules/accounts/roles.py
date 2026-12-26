"""Role administration with the escalation controls of authorization-model.md 6 and 6a.

Every command takes the acting ``User``. Role and assignment management needs the permission at
organization scope (DR-10d). Writes audit in the same transaction; denied self-assignment attempts
are audited and then refused.
"""

import uuid
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts import templates
from orgflow.modules.accounts.authorization import administrator_role, forget, resolve
from orgflow.modules.accounts.baseline import (
    ADMINISTRATOR_KEY,
    ADMINISTRATOR_NAME,
    ORGANIZATION_ONLY,
    OWNER_KEY,
    OWNER_NAME,
    PRIVILEGED_PERMISSIONS,
)
from orgflow.modules.accounts.models import (
    SCOPES,
    Permission,
    Role,
    RoleAssignmentTarget,
    RolePermission,
    User,
    UserRole,
)
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.modules.interface import publish
from orgflow.modules.organization.interface import branch as find_branch
from orgflow.modules.organization.interface import department as find_department

MODULE = "accounts"
LAST_OWNER_MESSAGE = "This is the last active Owner. Give the Owner level to someone else first."


def _error(field: str, code: str, message: str) -> dict[str, str]:
    return {"field": field, "code": code, "message": message}


def _holds_org(actor: User, code: str) -> bool:
    return resolve(actor, code).all


def holds_owner(user: User) -> bool:
    """Whether the active account holds the active built-in Owner level."""
    # The account's active flag is read from the database too: a request that waited
    # for the Owner lock must see a deactivation committed in the meantime.
    return UserRole.objects.filter(
        user_id=user.pk,
        user__is_active=True,
        role__system_key=OWNER_KEY,
        role__is_active=True,
    ).exists()


def require_org(actor: User, code: str) -> None:
    if not _holds_org(actor, code):
        raise PermissionDenied()


def _role(role_id: uuid.UUID | str, *, lock: bool = False) -> Role:
    queryset = Role.objects.select_for_update() if lock else Role.objects
    try:
        return queryset.get(pk=role_id)
    except (Role.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("Role not found.") from exc


def _user(user_id: uuid.UUID | str, *, lock: bool = False) -> User:
    queryset = User.objects.select_for_update() if lock else User.objects
    try:
        return queryset.get(pk=user_id)
    except (User.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("User not found.") from exc


def _grant_set(role: Role) -> set[tuple[str, str]]:
    return {(g.permission.code, g.scope) for g in role.grants.select_related("permission")}


def _sensitive_codes(codes: Iterable[str]) -> set[str]:
    return set(
        Permission.objects.filter(code__in=list(codes), sensitive=True).values_list(
            "code", flat=True
        )
    )


def _active_holders(role: Role) -> int:
    return role.assignments.filter(user__is_active=True).count()


def _parse_grants(raw: Any) -> set[tuple[str, str]]:
    if not isinstance(raw, list):
        raise ValidationFailed(
            details=[_error("grants", "INVALID", "Give a list of {permission, scope}.")]
        )
    grants: set[tuple[str, str]] = set()
    errors = []
    known = set(Permission.objects.filter(is_registered=True).values_list("code", flat=True))
    for index, item in enumerate(raw):
        if not isinstance(item, Mapping) or set(item) - {"permission", "scope"}:
            errors.append(
                _error(f"grants.{index}", "INVALID", "Each grant is {permission, scope}.")
            )
            continue
        code, scope = item.get("permission"), item.get("scope")
        if code not in known:
            errors.append(_error(f"grants.{index}.permission", "NOT_FOUND", "Unknown permission."))
        elif scope not in SCOPES:
            errors.append(
                _error(
                    f"grants.{index}.scope",
                    "INVALID",
                    "Scope must be one of " + ", ".join(SCOPES) + ".",
                )
            )
        elif code in ORGANIZATION_ONLY and scope != "organization":
            errors.append(
                _error(
                    f"grants.{index}.scope",
                    "ORGANIZATION_ONLY",
                    "This permission applies to the whole organization only.",
                )
            )
        else:
            grants.add((str(code), str(scope)))
    if errors:
        raise ValidationFailed(details=errors)
    return grants


class OwnerRequired(PermissionDenied):
    code = "OWNER_REQUIRED"
    default_message = "Only an Owner can give rights to payroll, private HR or finance data."


def _check_grant_rights(actor: User, codes: set[str]) -> bool:
    """Returns whether a sensitive permission is involved. Sensitive permissions are given only
    by an Owner (access step 1, 2026-12-22; 6a R4); privileged ones need the actor to hold them."""
    sensitive = _sensitive_codes(codes)
    if sensitive and not holds_owner(actor):
        raise OwnerRequired()
    for code in codes & PRIVILEGED_PERMISSIONS:
        if not _holds_org(actor, code):
            raise PermissionDenied(f"Only a holder of {code} can grant it.")
    return bool(sensitive)


def _announce_access_changed(user_ids: Iterable[Any]) -> None:
    """Tell consumers (after the commit) that these accounts may have lost rights, so that open
    approval steps held through those rights are checked again (F6)."""
    ids = sorted({str(u) for u in user_ids})
    if ids:
        publish("accounts.access_changed", {"user_ids": ids}, module=MODULE)


def _holder_ids(role: Role) -> list[Any]:
    return list(role.assignments.values_list("user_id", flat=True))


def _clean_name(data: Mapping[str, Any], *, required: bool) -> str | None:
    if "name" not in data:
        if required:
            raise ValidationFailed(details=[_error("name", "REQUIRED", "This field is required.")])
        return None
    name = str(data["name"] or "").strip()
    if not name or len(name) > 100:
        raise ValidationFailed(details=[_error("name", "INVALID", "1 to 100 characters.")])
    if name.lower() in (ADMINISTRATOR_NAME.lower(), OWNER_NAME.lower()):
        raise ValidationFailed(
            details=[_error("name", "RESERVED", "This name belongs to a system role.")]
        )
    return name


def _save_role(role: Role) -> None:
    try:
        with transaction.atomic():
            role.save()
    except IntegrityError as exc:
        raise ValidationFailed(
            details=[_error("name", "DUPLICATE", "A role with this name exists.")]
        ) from exc


def _replace_grants(role: Role, grants: set[tuple[str, str]]) -> None:
    role.grants.all().delete()
    permissions = {p.code: p for p in Permission.objects.filter(code__in={c for c, _ in grants})}
    RolePermission.objects.bulk_create(
        [RolePermission(role=role, permission=permissions[c], scope=s) for c, s in sorted(grants)]
    )


def _diff(before: set[tuple[str, str]], after: set[tuple[str, str]]) -> dict[str, list[str]]:
    return {
        "added": sorted(f"{c}:{s}" for c, s in after - before),
        "removed": sorted(f"{c}:{s}" for c, s in before - after),
    }


@transaction.atomic
def create_role(
    data: Mapping[str, Any], *, actor: User, source: Mapping[str, Any] | None = None
) -> Role:
    """``source`` says where the level came from (``{"template": key}`` or ``{"copy_of": id}``);
    it is only written to the audit entry."""
    require_org(actor, "accounts.role.manage")
    unknown = sorted(set(data) - {"name", "description", "grants"})
    if unknown:
        raise ValidationFailed(
            details=[_error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    name = _clean_name(data, required=True)
    grants = _parse_grants(data.get("grants", []))
    sensitive = _check_grant_rights(actor, {c for c, _ in grants})
    role = Role(name=name or "", description=str(data.get("description") or "").strip()[:500])
    _save_role(role)
    _replace_grants(role, grants)
    record(
        module=MODULE,
        action="role.create",
        entity_type="accounts.role",
        entity_id=role.pk,
        actor=Actor(actor.pk),
        after={"name": role.name, "description": role.description},
        context={"grants": _diff(set(), grants), "affected_users": 0, **(source or {})},
        security=sensitive,
    )
    return role


def _registered_codes() -> set[str]:
    return set(Permission.objects.filter(is_registered=True).values_list("code", flat=True))


def _grant_rows(grants: Iterable[tuple[str, str]]) -> list[dict[str, str]]:
    return [{"permission": c, "scope": s} for c, s in sorted(grants)]


def create_from_template(data: Mapping[str, Any], *, actor: User) -> Role:
    """A new ordinary level with the grants of a ready-made level. A template that holds a
    sensitive permission needs an Owner (the same rule as creating such a level by hand)."""
    unknown = sorted(set(data) - {"template", "name"})
    if unknown:
        raise ValidationFailed(
            details=[_error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    template = templates.template_for(str(data.get("template") or ""))
    if template is None:
        raise ValidationFailed(
            details=[_error("template", "NOT_FOUND", "Unknown ready-made level.")]
        )
    name = data.get("name")
    return create_role(
        {
            "name": template.name if name in (None, "") else name,
            "description": template.description,
            "grants": _grant_rows(templates.grants_of(template, _registered_codes())),
        },
        actor=actor,
        source={"template": template.key},
    )


def copy_role(role_id: uuid.UUID | str, data: Mapping[str, Any], *, actor: User) -> Role:
    """A new ordinary level with the same description and grants as ``role_id``. The built-in
    levels (Owner, Administrator) cannot be copied. Copying a level that holds a sensitive
    permission needs an Owner, like creating it."""
    require_org(actor, "accounts.role.manage")
    unknown = sorted(set(data) - {"name"})
    if unknown:
        raise ValidationFailed(
            details=[_error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    role = _role(role_id)
    if role.is_system:
        raise ValidationFailed(
            details=[_error("role", "NOT_COPYABLE", "A built-in level cannot be copied.")]
        )
    name = data.get("name")
    return create_role(
        {
            "name": f"Copy of {role.name}"[:100] if name in (None, "") else name,
            "description": role.description,
            "grants": _grant_rows(_grant_set(role)),
        },
        actor=actor,
        source={"copy_of": str(role.pk)},
    )


def split_templates() -> tuple[list[templates.Template], list[templates.Template]]:
    """(templates anyone with role management may create, templates that need an Owner)."""
    sensitive = set(
        Permission.objects.filter(is_registered=True, sensitive=True).values_list("code", flat=True)
    )
    plain: list[templates.Template] = []
    owner_only: list[templates.Template] = []
    for template in templates.TEMPLATES:
        (owner_only if templates.sensitive_in(template, sensitive) else plain).append(template)
    return plain, owner_only


def create_template_as_system(template: templates.Template, *, reason: str) -> Role:
    """Bootstrap and ``access_templates``: the level is made by the system, assigned to nobody and
    audited with ``reason``. Sensitive templates are never made this way."""
    registered = _registered_codes()
    grants = templates.grants_of(template, registered)
    role = Role(name=template.name, description=template.description)
    _save_role(role)
    _replace_grants(role, set(grants))
    record(
        module=MODULE,
        action="role.create",
        entity_type="accounts.role",
        entity_id=role.pk,
        actor=SYSTEM_ACTOR,
        after={"name": role.name, "description": role.description},
        context={
            "grants": {"added": sorted(f"{c}:{s}" for c, s in grants), "removed": []},
            "reason": reason,
            "template": template.key,
        },
    )
    return role


@transaction.atomic
def add_missing_template_grants_as_system(
    template: templates.Template, role: Role, *, reason: str
) -> tuple[list[str], list[str]]:
    """Upgrade: give an existing level the template permissions it does not hold at any scope.

    Only adds, never removes or widens a permission the level already has (whatever its scope),
    and never adds a sensitive permission (those stay with an Owner). Returns (added, skipped
    sensitive) as ``code:scope`` strings; the change is audited and the holders are told."""
    role = _role(role.pk, lock=True)
    before = _grant_set(role)
    held = {code for code, _ in before}
    wanted = [g for g in templates.grants_of(template, _registered_codes()) if g[0] not in held]
    sensitive = _sensitive_codes(c for c, _ in wanted)
    missing = {g for g in wanted if g[0] not in sensitive}
    skipped = sorted(f"{c}:{s}" for c, s in wanted if c in sensitive)
    if not missing:
        return [], skipped
    after = before | missing
    _replace_grants(role, after)
    record(
        module=MODULE,
        action="role.update",
        entity_type="accounts.role",
        entity_id=role.pk,
        actor=SYSTEM_ACTOR,
        context={"grants": _diff(before, after), "reason": reason, "template": template.key},
    )
    return sorted(f"{c}:{s}" for c, s in missing), skipped


def update_role(role_id: uuid.UUID | str, data: Mapping[str, Any], *, actor: User) -> Role:
    require_org(actor, "accounts.role.manage")
    role = _role(role_id)
    if "grants" in data and UserRole.objects.filter(user=actor, role=role).exists():
        # R5: a holder of a role may narrow it but never widen it (their own access would grow).
        # Checked outside the transaction so the audited denial is committed.
        if not _parse_grants(data["grants"]) <= _grant_set(role):
            _audit_denial(actor, "role.update", "accounts.role", role.pk, "own_role_widened")
            raise PermissionDenied("You cannot add permissions to a role you hold.")
    return _update_role(role_id, data, actor)


@transaction.atomic
def _update_role(role_id: uuid.UUID | str, data: Mapping[str, Any], actor: User) -> Role:
    role = _role(role_id, lock=True)
    if role.is_system:
        raise PermissionDenied("System roles cannot be changed.")
    unknown = sorted(set(data) - {"name", "description", "grants"})
    if unknown:
        raise ValidationFailed(
            details=[_error(n, "UNKNOWN_FIELD", "Unknown field.") for n in unknown]
        )
    before_grants = _grant_set(role)
    before = {"name": role.name, "description": role.description}
    name = _clean_name(data, required=False)
    if name is not None:
        role.name = name
    if "description" in data:
        role.description = str(data["description"] or "").strip()[:500]
    sensitive = False
    after_grants = before_grants
    if "grants" in data:
        after_grants = _parse_grants(data["grants"])
        # Only added grants need the Owner; taking a sensitive permission away narrows.
        added_codes = {c for c, _ in after_grants - before_grants}
        sensitive = _check_grant_rights(actor, added_codes) if added_codes else False
        if {c for c, _ in before_grants - after_grants} & _sensitive_codes(
            c for c, _ in before_grants
        ):
            sensitive = True
        if role.assignments.exists() and _sensitive_codes(
            {c for c, _ in after_grants - before_grants}
        ):
            # Adding a sensitive permission to an assigned role grants it to every holder.
            sensitive = True
    _save_role(role)
    if after_grants != before_grants:
        _replace_grants(role, after_grants)
        _announce_access_changed(_holder_ids(role))
    record(
        module=MODULE,
        action="role.update",
        entity_type="accounts.role",
        entity_id=role.pk,
        actor=Actor(actor.pk),
        before=before,
        after={"name": role.name, "description": role.description},
        context={
            "grants": _diff(before_grants, after_grants),
            "affected_users": _active_holders(role),
        },
        security=sensitive,
    )
    return role


@transaction.atomic
def set_role_active(role_id: uuid.UUID | str, active: bool, *, actor: User) -> Role:
    require_org(actor, "accounts.role.manage")
    role = _role(role_id, lock=True)
    if role.is_system:
        raise PermissionDenied("System roles cannot be deactivated.")
    if role.is_active == active:
        raise StateInvalid("The role is already " + ("active." if active else "inactive."))
    role.is_active = active
    role.save()
    if not active:
        _announce_access_changed(_holder_ids(role))
    record(
        module=MODULE,
        action="role.reactivate" if active else "role.deactivate",
        entity_type="accounts.role",
        entity_id=role.pk,
        actor=Actor(actor.pk),
        before={"is_active": not active},
        after={"is_active": active},
        context={"affected_users": _active_holders(role)},
        security=bool(_sensitive_codes(c for c, _ in _grant_set(role))),
    )
    return role


@transaction.atomic
def delete_role(role_id: uuid.UUID | str, *, actor: User) -> None:
    require_org(actor, "accounts.role.manage")
    role = _role(role_id, lock=True)
    if role.is_system:
        raise PermissionDenied("System roles cannot be deleted.")
    if role.assignments.exists():
        raise DependencyViolation("The role is assigned; remove the assignments first.")
    grants = _grant_set(role)
    record(
        module=MODULE,
        action="role.delete",
        entity_type="accounts.role",
        entity_id=role.pk,
        actor=Actor(actor.pk),
        before={"name": role.name, "description": role.description},
        context={"grants": _diff(grants, set())},
    )
    role.delete()


# --- assignments and targets --------------------------------------------------------------------


def _audit_denial(actor: User, action: str, entity_type: str, entity_id: Any, reason: str) -> None:
    """A refused attempt is audited at security level (committed on its own), then refused."""
    with transaction.atomic():
        record(
            module=MODULE,
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            actor=Actor(actor.pk),
            context={"outcome": "denied", "reason": reason},
            security=True,
        )


def _deny_self(actor: User, user: User, action: str, entity_id: Any) -> None:
    """R5: no self-assignment. The attempt is audited (committed) and then refused."""
    if actor.pk == user.pk:
        _audit_denial(actor, action, "accounts.user", entity_id, "self_assignment")
        raise PermissionDenied("You cannot change your own role assignments.")


def deny_self_link(actor: User, user: User) -> None:
    """Linking an account to an employee changes the account's implicit department and branch
    ranges (authorization-model.md 6), so nobody may do it to their own account (R5)."""
    if actor.pk == user.pk:
        _audit_denial(actor, "user.link_employee", "accounts.user", user.pk, "self_link")
        raise PermissionDenied("You cannot change which employee your own account is linked to.")


def _target_refusal(actor: User, target: User, *, lock: bool = True) -> tuple[str, str] | None:
    """The reason code and message when ``actor`` may not act on ``target``'s account, else None.
    Must run inside a transaction: an Owner target is locked with the other Owner changes and the
    actor's own level is read again, so an Owner who lost it while waiting cannot act."""
    if actor.pk == target.pk:
        return None
    held = UserRole.objects.filter(user=target, role__is_active=True)
    if held.filter(role__system_key=OWNER_KEY).exists():
        if lock:
            lock_owners()
        if not holds_owner(actor):
            return (
                "owner_target",
                "This account holds the Owner level; only an Owner can act on it.",
            )
    if held.filter(role__grants__permission__sensitive=True).exists():
        # A sensitive level (payroll, private HR, finance) is Owner-only, also indirectly.
        if not holds_owner(actor):
            return (
                "sensitive_target",
                "This account holds rights to payroll, private HR or finance data; "
                "only an Owner can act on it.",
            )
    if held.filter(role__system_key=ADMINISTRATOR_KEY).exists():
        if not _holds_org(actor, "accounts.admin_role.assign"):
            return (
                "privileged_target",
                "This account holds privileged access; acting on it needs "
                "accounts.admin_role.assign.",
            )
    return None


def can_act_on(actor: User, target: User) -> bool:
    """Whether the account-level rule would let ``actor`` act on ``target`` (reset password, sign
    out, deactivate). A read-only answer for screens: the same test as ``manageable_target``
    without the Owner lock, so it never replaces the check made when the action runs."""
    return _target_refusal(actor, target, lock=False) is None


@contextmanager
def manageable_target(actor: User, target: User, action: str) -> Iterator[None]:
    """Wrap an action on another account (reset password, deactivate, sign out). Resetting the
    password of, deactivating or signing out a privileged account would let the caller take over
    or lock out that privilege, so it needs the same right as granting it: the Administrator
    role needs ``accounts.admin_role.assign``, a role with sensitive permissions and the Owner
    level need the Owner level. Acting on one's own
    account is not an escalation. The check and the action share one transaction; a refusal is
    audited after it ends, so the entry is kept."""
    refusal = None
    with transaction.atomic():
        refusal = _target_refusal(actor, target)
        if refusal is None:
            yield
    if refusal is not None:
        _audit_denial(actor, action, "accounts.user", target.pk, refusal[0])
        raise PermissionDenied(refusal[1])


def require_manageable_target(actor: User, target: User, action: str) -> None:
    """Check only (see ``manageable_target``)."""
    with manageable_target(actor, target, action):
        pass


def _parse_targets(raw: Any) -> list[tuple[str, uuid.UUID, bool]]:
    if raw in (None, []):
        return []
    if not isinstance(raw, list):
        raise ValidationFailed(details=[_error("targets", "INVALID", "Give a list of targets.")])
    result: list[tuple[str, uuid.UUID, bool]] = []
    errors = []
    for index, item in enumerate(raw):
        if not isinstance(item, Mapping) or set(item) - {"kind", "id", "include_descendants"}:
            errors.append(
                _error(
                    f"targets.{index}", "INVALID", "Each target is {kind, id, include_descendants}."
                )
            )
            continue
        kind = item.get("kind")
        target_id = str(item.get("id") or "")
        found: Any = None
        if kind == "department":
            found = find_department(target_id)
        elif kind == "branch":
            found = find_branch(target_id)
        if kind not in ("department", "branch"):
            errors.append(
                _error(f"targets.{index}.kind", "INVALID", "Kind is department or branch.")
            )
        elif found is None:
            errors.append(_error(f"targets.{index}.id", "NOT_FOUND", f"Active {kind} not found."))
        else:
            include = item.get("include_descendants", True)
            if not isinstance(include, bool):
                errors.append(
                    _error(
                        f"targets.{index}.include_descendants", "INVALID", "Must be true or false."
                    )
                )
            else:
                result.append((str(kind), found.pk, include if kind == "department" else False))
    if errors:
        raise ValidationFailed(details=errors)
    return result


def _create_targets(assignment: UserRole, targets: list[tuple[str, uuid.UUID, bool]]) -> None:
    for kind, target_id, include in targets:
        try:
            with transaction.atomic():
                RoleAssignmentTarget.objects.create(
                    assignment=assignment,
                    kind=kind,
                    department_id=target_id if kind == "department" else None,
                    branch_id=target_id if kind == "branch" else None,
                    include_descendants=include,
                )
        except IntegrityError as exc:
            raise ValidationFailed(
                details=[_error("targets", "DUPLICATE", "Duplicate target.")]
            ) from exc


def _assignment_rights(actor: User, role: Role, *, narrowing: bool = False) -> bool:
    """Who may assign or remove ``role`` (6 and 6a). Returns whether it is security-relevant.
    ``narrowing`` (taking a level away) never needs the Owner for a sensitive level."""
    require_org(actor, "accounts.user.assign_role")
    if role.system_key == OWNER_KEY:
        # The Owner level is given and taken away only by an Owner (PO decision 2026-12-19). An
        # Owner holds every permission, so no further grant check applies.
        if not holds_owner(actor):
            raise PermissionDenied("Only an Owner can give or remove the Owner level.")
        return True
    if role.is_system and not _holds_org(actor, "accounts.admin_role.assign"):
        raise PermissionDenied(
            "Assigning the Administrator role requires accounts.admin_role.assign."
        )
    codes = {c for c, _ in _grant_set(role)}
    if role.is_system:
        codes = codes - {"accounts.admin_role.assign", "accounts.role.grant_sensitive"}
    if narrowing:
        return bool(_sensitive_codes(codes)) or role.is_system
    sensitive = _check_grant_rights(actor, codes)
    return sensitive or role.is_system


@transaction.atomic
def assign_owner_as_system(email: str) -> tuple[UserRole, bool]:
    """Bootstrap path of the Owner level (``manage.py assign_owner``): no acting user, audited as
    the system actor at security level. Returns the assignment and whether it was new."""
    user = User.objects.select_for_update().filter(email=email.strip().lower()).first()
    if user is None:
        raise NotFound("No account has this e-mail address.")
    if not user.is_active:
        raise StateInvalid("The account is inactive.")
    role = _owner_role()
    existing = UserRole.objects.filter(user=user, role=role).first()
    if existing is not None:
        return existing, False
    assignment = UserRole.objects.create(user=user, role=role)
    record(
        module=MODULE,
        action="role_assignment.add",
        entity_type="accounts.userrole",
        entity_id=assignment.pk,
        actor=SYSTEM_ACTOR,
        after={"user_id": user.pk, "role_id": role.pk, "role_name": role.name},
        context={"reason": "assign_owner_command"},
        security=True,
    )
    forget(user)
    return assignment, True


def assign_role(
    user_id: uuid.UUID | str, role_id: uuid.UUID | str, *, targets: Any = None, actor: User
) -> UserRole:
    user = _user(user_id)
    _deny_self(actor, user, "role_assignment.add", user.pk)
    return _assign_role(user, role_id, targets, actor)


@transaction.atomic
def _assign_role(user: User, role_id: uuid.UUID | str, targets: Any, actor: User) -> UserRole:
    role = _role(role_id)
    security = _assignment_rights(actor, role)
    if role.system_key == OWNER_KEY:
        lock_owners()
        # The actor may have lost the Owner level while this call waited for the lock.
        _assignment_rights(actor, role)
    if not role.is_active:
        raise StateInvalid("The role is inactive.")
    if not user.is_active:
        raise StateInvalid("The user is inactive.")
    parsed = _parse_targets(targets)
    _refuse_targets_for_system_role(role, parsed)
    try:
        with transaction.atomic():
            assignment = UserRole.objects.create(user=user, role=role, assigned_by=actor)
    except IntegrityError as exc:
        raise Conflict("The user already has this role.") from exc
    _create_targets(assignment, parsed)
    record(
        module=MODULE,
        action="role_assignment.add",
        entity_type="accounts.userrole",
        entity_id=assignment.pk,
        actor=Actor(actor.pk),
        after={"user_id": user.pk, "role_id": role.pk, "role_name": role.name},
        context={"targets": [f"{k}:{t}" for k, t, _ in parsed]},
        security=security,
    )
    forget(user)
    return assignment


def _assignment(assignment_id: uuid.UUID | str, *, lock: bool = False) -> UserRole:
    try:
        if lock:
            UserRole.objects.select_for_update().filter(pk=assignment_id).first()
        return UserRole.objects.select_related("role", "user").get(pk=assignment_id)
    except (UserRole.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("Role assignment not found.") from exc


def active_administrator_count(*, exclude_user: uuid.UUID | None = None) -> int:
    queryset = UserRole.objects.filter(role=administrator_role(), user__is_active=True)
    if exclude_user is not None:
        queryset = queryset.exclude(user_id=exclude_user)
    return queryset.count()


def active_owner_count(*, exclude_user: uuid.UUID | None = None) -> int:
    queryset = UserRole.objects.filter(role__system_key=OWNER_KEY, user__is_active=True)
    if exclude_user is not None:
        queryset = queryset.exclude(user_id=exclude_user)
    return queryset.count()


def _owner_role(*, lock: bool = False) -> Role:
    queryset = Role.objects.select_for_update() if lock else Role.objects
    try:
        return queryset.get(system_key=OWNER_KEY)
    except Role.DoesNotExist:
        raise StateInvalid(
            "The Owner level is missing. Run the database migrations so permissions are synced."
        ) from None


def lock_owners() -> None:
    """Serialize changes that could remove the last Owner (row lock on the system role)."""
    _owner_role(lock=True)


def _refuse_targets_for_system_role(role: Role, parsed: list[tuple[str, uuid.UUID, bool]]) -> None:
    """A built-in level reaches the whole organization; targets would only narrow it (also as a
    role approver)."""
    if parsed and role.is_system:
        raise ValidationFailed(
            details=[
                _error(
                    "targets",
                    "NOT_ALLOWED",
                    "A built-in access level cannot be limited to departments or branches.",
                )
            ]
        )


def lock_administrators() -> None:
    """Serialize changes that could remove the last administrator (row lock on the system role)."""
    Role.objects.select_for_update().get(pk=administrator_role().pk)


def remove_assignment(assignment_id: uuid.UUID | str, *, actor: User) -> None:
    assignment = _assignment(assignment_id)
    _deny_self(actor, assignment.user, "role_assignment.remove", assignment.user_id)
    return _remove_assignment(assignment_id, actor=actor)


@transaction.atomic
def _remove_assignment(assignment_id: uuid.UUID | str, *, actor: User) -> None:
    assignment = _assignment(assignment_id)
    security = _assignment_rights(actor, assignment.role, narrowing=True)
    if assignment.role.system_key == OWNER_KEY:
        lock_owners()
        # The actor may have lost the Owner level while this call waited for the lock.
        _assignment_rights(actor, assignment.role, narrowing=True)
        if assignment.user.is_active and active_owner_count(exclude_user=assignment.user_id) == 0:
            raise DependencyViolation(LAST_OWNER_MESSAGE)
    elif assignment.role.is_system:
        lock_administrators()
        if (
            assignment.user.is_active
            and active_administrator_count(exclude_user=assignment.user_id) == 0
        ):
            raise DependencyViolation("This is the last active administrator.")
    record(
        module=MODULE,
        action="role_assignment.remove",
        entity_type="accounts.userrole",
        entity_id=assignment.pk,
        actor=Actor(actor.pk),
        before={
            "user_id": assignment.user_id,
            "role_id": assignment.role_id,
            "role_name": assignment.role.name,
        },
        security=security,
    )
    assignment.targets.all().delete()
    assignment.delete()
    forget(assignment.user)
    _announce_access_changed([assignment.user_id])


def add_targets(assignment_id: uuid.UUID | str, targets: Any, *, actor: User) -> UserRole:
    assignment = _assignment(assignment_id)
    _deny_self(actor, assignment.user, "role_assignment_target.add", assignment.user_id)
    return _add_targets(assignment_id, targets, actor=actor)


@transaction.atomic
def _add_targets(assignment_id: uuid.UUID | str, targets: Any, *, actor: User) -> UserRole:
    assignment = _assignment(assignment_id, lock=True)
    security = _assignment_rights(actor, assignment.role)
    parsed = _parse_targets(targets)
    if not parsed:
        raise ValidationFailed(details=[_error("targets", "REQUIRED", "Give at least one target.")])
    _refuse_targets_for_system_role(assignment.role, parsed)
    _create_targets(assignment, parsed)
    record(
        module=MODULE,
        action="role_assignment_target.add",
        entity_type="accounts.userrole",
        entity_id=assignment.pk,
        actor=Actor(actor.pk),
        context={"targets": [f"{k}:{t}" for k, t, _ in parsed]},
        security=security,
    )
    return assignment


def remove_target(
    assignment_id: uuid.UUID | str, target_id: uuid.UUID | str, *, actor: User
) -> None:
    assignment = _assignment(assignment_id)
    _deny_self(actor, assignment.user, "role_assignment_target.remove", assignment.user_id)
    return _remove_target(assignment_id, target_id, actor=actor)


@transaction.atomic
def _remove_target(
    assignment_id: uuid.UUID | str, target_id: uuid.UUID | str, *, actor: User
) -> None:
    assignment = _assignment(assignment_id, lock=True)
    security = _assignment_rights(actor, assignment.role)
    try:
        target = assignment.targets.get(pk=target_id)
    except (RoleAssignmentTarget.DoesNotExist, ValueError, DjangoValidationError) as exc:
        raise NotFound("Target not found.") from exc
    record(
        module=MODULE,
        action="role_assignment_target.remove",
        entity_type="accounts.userrole",
        entity_id=assignment.pk,
        actor=Actor(actor.pk),
        context={"target": f"{target.kind}:{target.department_id or target.branch_id}"},
        security=security,
    )
    target.delete()


def targets_referencing_department(department_id: uuid.UUID) -> int:
    return RoleAssignmentTarget.objects.filter(
        kind="department", department_id=department_id
    ).count()
