"""The built-in Owner access level (PO decision 2026-12-19).

The Owner role holds every registered permission at organization scope and is kept that way by
``sync_permissions``. Only an Owner gives or removes the level or acts on an Owner's account; the
last active Owner cannot lose the level or be deactivated. The Administrator is unchanged.
"""

import io
from collections.abc import Iterator
from typing import Any

import pytest
from django.core.management import CommandError, call_command
from rest_framework.test import APIClient

from orgflow.common.errors import DependencyViolation, PermissionDenied, ValidationFailed
from orgflow.modules.accounts import roles as svc
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import (
    administrator_role,
    owner_role,
    resolve,
    sync_permissions,
    users_holding,
)
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE, OWNER_KEY
from orgflow.modules.accounts.interface import deactivate_user
from orgflow.modules.accounts.models import Permission, Role, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import security_entries
from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleRegistry,
    current,
    override,
)
from orgflow.modules.organization import interface as org
from tests.authz_world import World, build_world, give, make_role
from tests.dummy_modules.manifests import AUTHZ_MANIFESTS

pytestmark = pytest.mark.django_db
V = "/api/v1/"


@pytest.fixture
def registry() -> ModuleRegistry:
    return ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])


@pytest.fixture
def runtime(registry: ModuleRegistry) -> Iterator[Any]:
    enabled = ("dummy_pay", "payroll", "hr", "leave")
    with override(
        registry=registry, state=InMemoryModuleStateProvider(registry, enabled_modules=enabled)
    ):
        sync_permissions(registry)
        yield registry


@pytest.fixture
def w(runtime: Any) -> World:
    org.create_organization({"name": "Example"})
    return build_world()


def make_owner(name: str) -> User:
    user = User.objects.create(
        email=f"{name}@example.invalid", password=hash_password("x" * 20), display_name=name
    )
    UserRole.objects.create(user=user, role=owner_role())
    return user


def grants_of(role: Role) -> set[tuple[str, str]]:
    return {(g.permission.code, g.scope) for g in role.grants.select_related("permission")}


def assigner(name: str = "Assigner") -> Role:
    return make_role(
        name,
        ("accounts.user.assign_role", "organization"),
        ("accounts.user.reset_password", "organization"),
        ("accounts.user.activate", "organization"),
        ("accounts.session.revoke", "organization"),
    )


# --- the role and its sync ---------------------------------------------------------------------


def test_owner_role_is_a_system_role_holding_every_registered_permission(w: World) -> None:
    role = owner_role()
    assert role.system_key == OWNER_KEY and role.is_system and role.is_active
    assert role.name == "Owner"
    assert role.description == "Everything, across the whole organization."
    registered = set(Permission.objects.filter(is_registered=True).values_list("code", flat=True))
    assert registered and grants_of(role) == {(c, "organization") for c in registered}


def test_sync_adds_new_permissions_and_drops_retired_ones(registry: ModuleRegistry) -> None:
    base = current().registry
    with override(registry=base, state=InMemoryModuleStateProvider(base)):
        sync_permissions(base)
        before = grants_of(owner_role())
        assert ("dummy_pay.run.view", "organization") not in before
        sync_permissions(registry)  # a new module registers permissions
        assert ("dummy_pay.run.view", "organization") in grants_of(owner_role())
        sync_permissions(base)  # and later retires them
        assert grants_of(owner_role()) == before


def test_sync_repairs_a_tampered_owner_role(w: World) -> None:
    role = owner_role()
    expected = grants_of(role)
    role.grants.filter(permission__code="payroll.salary.view").delete()
    role.grants.filter(permission__code="hr.private.view").update(scope="own")
    assert grants_of(role) != expected
    sync_permissions()
    assert grants_of(owner_role()) == expected


def test_administrator_is_unchanged(w: World) -> None:
    grants = grants_of(administrator_role())
    assert grants == {(code, "organization") for code in ADMINISTRATOR_BASELINE}
    assert w.scope("dan", "payroll.salary.view").empty


def test_owner_role_cannot_be_edited_deleted_or_deactivated_or_copied_by_name(w: World) -> None:
    owner = w.fresh("dan")
    role = owner_role()
    with pytest.raises(PermissionDenied):
        svc.update_role(role.pk, {"description": "x"}, actor=owner)
    with pytest.raises(PermissionDenied):
        svc.update_role(role.pk, {"grants": []}, actor=owner)
    with pytest.raises(PermissionDenied):
        svc.set_role_active(role.pk, False, actor=owner)
    with pytest.raises(PermissionDenied):
        svc.delete_role(role.pk, actor=owner)
    with pytest.raises(ValidationFailed) as exc:
        svc.create_role({"name": "owner"}, actor=owner)
    assert exc.value.details[0]["code"] == "RESERVED"


# --- the Owner sees business data through the normal scope rules --------------------------------


def test_owner_reaches_payroll_private_hr_and_leave(w: World) -> None:
    owner = make_owner("sham")
    for code in ("payroll.salary.view", "hr.private.view", "leave.application.view"):
        scope = resolve(User.objects.get(pk=owner.pk), code)
        assert scope.all, code


def test_a_disabled_module_still_blocks_the_owner(registry: ModuleRegistry) -> None:
    with override(registry=registry, state=InMemoryModuleStateProvider(registry)):
        sync_permissions(registry)
        owner = make_owner("sham")
        assert resolve(User.objects.get(pk=owner.pk), "payroll.salary.view").empty


def test_sensitive_access_report_lists_owner_holders(w: World) -> None:
    owner = make_owner("sham")
    holders = users_holding(["payroll.salary.view", "hr.private.view"])
    assert owner.pk in holders["payroll.salary.view"]
    assert owner.pk in holders["hr.private.view"]
    assert w.users["dan"].pk not in holders["payroll.salary.view"]


# --- who may give and take the level -------------------------------------------------------------


def test_only_an_owner_assigns_the_owner_level(w: World) -> None:
    give(w.users["bob"], assigner())
    target = w.users["carol"]
    for who in ("bob", "dan"):  # an assigner and an Administrator are both refused
        with pytest.raises(PermissionDenied, match="Only an Owner"):
            svc.assign_role(target.pk, owner_role().pk, actor=w.fresh(who))
    sham = make_owner("sham")
    assignment = svc.assign_role(target.pk, owner_role().pk, actor=User.objects.get(pk=sham.pk))
    assert assignment.role_id == owner_role().pk
    entry = security_entries().filter(action="role_assignment.add").latest("at")
    assert "Owner" in str(entry.changes)


def test_only_an_owner_removes_the_owner_level(w: World) -> None:
    first, second = make_owner("sham"), make_owner("second")
    held = UserRole.objects.get(user=second, role=owner_role())
    give(w.users["bob"], assigner())
    with pytest.raises(PermissionDenied):
        svc.remove_assignment(held.pk, actor=w.fresh("bob"))
    svc.remove_assignment(held.pk, actor=User.objects.get(pk=first.pk))
    assert not UserRole.objects.filter(user=second, role=owner_role()).exists()
    assert security_entries().filter(action="role_assignment.remove").count() == 1


def test_nobody_changes_their_own_owner_level(w: World) -> None:
    first, _second = make_owner("sham"), make_owner("second")
    held = UserRole.objects.get(user=first, role=owner_role())
    with pytest.raises(PermissionDenied):
        svc.remove_assignment(held.pk, actor=User.objects.get(pk=first.pk))


def test_the_last_active_owner_keeps_the_level(w: World) -> None:
    only = make_owner("sham")
    other = make_owner("second")
    deactivate_user(other.pk)  # the second is gone; the first is now the last active Owner
    held = UserRole.objects.get(user=only, role=owner_role())
    third = make_owner("third")
    deactivate_user(third.pk)
    # Only an active Owner can act, so the last-Owner guard is reached through a direct call.
    with pytest.raises(DependencyViolation, match="last active Owner"):
        svc._remove_assignment(held.pk, actor=User.objects.get(pk=only.pk))
    with pytest.raises(DependencyViolation, match="last active Owner"):
        deactivate_user(only.pk)
    assert User.objects.get(pk=only.pk).is_active


def test_deactivating_an_owner_is_allowed_while_another_remains_and_is_audited(w: World) -> None:
    first, second = make_owner("sham"), make_owner("second")
    deactivate_user(second.pk)
    assert not User.objects.get(pk=second.pk).is_active
    assert security_entries().filter(action="user.deactivate", entity_id=str(second.pk)).exists()
    assert first.is_active


def test_acting_on_an_owner_account_needs_the_owner_level(w: World) -> None:
    owner = make_owner("sham")
    helper = make_role(
        "Helper",
        ("accounts.user.reset_password", "organization"),
        ("accounts.user.activate", "organization"),
        ("accounts.session.revoke", "organization"),
        ("accounts.role.grant_sensitive", "organization"),
        ("accounts.admin_role.assign", "organization"),
    )
    give(w.users["bob"], helper)
    for action in ("user.reset_password", "user.deactivate", "session.revoke_all"):
        for who in ("bob", "dan"):
            with pytest.raises(PermissionDenied, match="Owner"):
                svc.require_manageable_target(w.fresh(who), owner, action)
    peer = make_owner("peer")
    svc.require_manageable_target(User.objects.get(pk=peer.pk), owner, "user.reset_password")
    assert security_entries().filter(context__reason="owner_target", action="user.deactivate")


def test_api_refuses_an_administrator_acting_on_an_owner_and_reports_the_last_owner(
    w: World,
) -> None:
    owner = make_owner("sham")
    admin = APIClient()
    admin.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(w.users['dan']).access_token}"
    )
    assert admin.post(f"{V}users/{owner.pk}/deactivate").status_code == 403
    assert admin.post(f"{V}users/{owner.pk}/reset-password").status_code == 403
    as_owner = APIClient()
    as_owner.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(owner).access_token}"
    )
    # Not self-deactivation of the last Owner by the API path of another account: use a second
    # Owner to try it against the first, after the first is the only one left.
    other = make_owner("second")
    assert as_owner.post(f"{V}users/{other.pk}/deactivate").status_code == 200
    held = UserRole.objects.get(user=owner, role=owner_role())
    response = as_owner.delete(f"{V}role-assignments/{held.pk}")
    assert response.status_code == 403  # nobody removes their own level
    assert as_owner.post(f"{V}users/{owner.pk}/deactivate").status_code == 409, (
        "the last Owner cannot be deactivated"
    )


def test_roles_api_lists_owner_as_a_system_role_with_everything(w: World) -> None:
    owner = make_owner("sham")
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(owner).access_token}"
    )
    rows = client.get(f"{V}roles?page_size=100").json()["results"]
    row = next(r for r in rows if r["name"] == "Owner")
    assert row["is_system"] is True


# --- the bootstrap command -----------------------------------------------------------------------


def run(*args: str) -> str:
    out = io.StringIO()
    call_command("assign_owner", *args, stdout=out)
    return out.getvalue()


def test_assign_owner_command_gives_the_level_and_audits_as_the_system(w: World) -> None:
    assert "now holds the Owner level" in run("--email", "Alice@Example.invalid")
    assert UserRole.objects.filter(user=w.users["alice"], role=owner_role()).exists()
    entry = security_entries().filter(action="role_assignment.add").latest("at")
    assert entry.actor_type == "system"
    assert entry.context["reason"] == "assign_owner_command"
    assert "already holds" in run("--email", "alice@example.invalid")
    assert UserRole.objects.filter(role=owner_role()).count() == 1


def test_assign_owner_command_refuses_unknown_and_inactive_accounts(w: World) -> None:
    with pytest.raises(CommandError, match="No account"):
        run("--email", "nobody@example.invalid")
    make_owner("keeper")
    deactivate_user(w.users["dina"].pk)
    with pytest.raises(CommandError, match="inactive"):
        run("--email", "dina@example.invalid")


def test_api_refuses_a_non_owner_reactivating_an_owner_and_audits_it(w: World) -> None:
    owner, other = make_owner("sham"), make_owner("second")
    deactivate_user(other.pk)
    admin = APIClient()
    admin.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(w.users['dan']).access_token}"
    )
    assert admin.post(f"{V}users/{other.pk}/activate").status_code == 403
    assert not User.objects.get(pk=other.pk).is_active
    as_owner = APIClient()
    as_owner.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(owner).access_token}"
    )
    assert as_owner.post(f"{V}users/{other.pk}/activate").status_code == 200
    assert User.objects.get(pk=other.pk).is_active
    assert security_entries().filter(action="user.activate", entity_id=str(other.pk)).exists()


def test_a_custom_level_named_owner_is_renamed_so_the_sync_cannot_fail(
    registry: ModuleRegistry,
) -> None:
    UserRole.objects.all().delete()
    Role.objects.filter(system_key=OWNER_KEY).delete()
    custom = Role.objects.create(name="owner", description="Made by hand")
    sync_permissions(registry)
    custom.refresh_from_db()
    assert custom.name == "owner (custom)"
    assert custom.system_key is None
    assert owner_role().name == "Owner"
    sync_permissions(registry)  # idempotent
    assert Role.objects.filter(name__iexact="owner").count() == 1


# --- review fixes: no targets on built-in levels, actor re-checked under the lock --------------


def test_targets_cannot_narrow_a_built_in_level(w: World) -> None:
    sham = User.objects.get(pk=make_owner("sham").pk)
    branch = [{"kind": "branch", "id": str(w.branches["HQ"].pk)}]
    with pytest.raises(ValidationFailed):
        svc.assign_role(w.users["carol"].pk, owner_role().pk, targets=branch, actor=sham)
    plain = svc.assign_role(w.users["carol"].pk, owner_role().pk, actor=sham)
    with pytest.raises(ValidationFailed):
        svc.add_targets(plain.pk, branch, actor=sham)
    assert not plain.targets.exists()
    # The Administrator level is a built-in level too.
    with pytest.raises(ValidationFailed):
        svc.assign_role(
            w.users["carol"].pk, administrator_role().pk, targets=branch, actor=w.fresh("dan")
        )


def test_an_actor_who_loses_the_owner_level_while_waiting_is_refused(
    w: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    actor, victim = make_owner("actor"), make_owner("victim")
    make_owner("keeper")  # so the last-Owner rule is not what refuses the call
    held = UserRole.objects.get(user=victim, role=owner_role())
    real_lock = svc.lock_owners

    def lock_after_actor_lost_the_level() -> None:
        real_lock()
        UserRole.objects.filter(user=actor, role=owner_role()).delete()

    monkeypatch.setattr(svc, "lock_owners", lock_after_actor_lost_the_level)
    with pytest.raises(PermissionDenied, match="Only an Owner"):
        svc._remove_assignment(held.pk, actor=User.objects.get(pk=actor.pk))
    assert UserRole.objects.filter(user=victim, role=owner_role()).exists()


def test_assigning_the_owner_level_rechecks_the_actor_under_the_lock(
    w: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    actor = make_owner("actor")
    make_owner("keeper")
    target = User.objects.create(
        email="target@example.invalid", password=hash_password("x" * 20), display_name="t"
    )
    real_lock = svc.lock_owners

    def lock_after_actor_lost_the_level() -> None:
        real_lock()
        UserRole.objects.filter(user=actor, role=owner_role()).delete()

    monkeypatch.setattr(svc, "lock_owners", lock_after_actor_lost_the_level)
    with pytest.raises(PermissionDenied, match="Only an Owner"):
        svc._assign_role(target, owner_role().pk, None, User.objects.get(pk=actor.pk))
    assert not UserRole.objects.filter(user=target, role=owner_role()).exists()


def test_acting_on_an_owner_account_rechecks_the_actor_under_the_lock(
    w: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    actor, victim = make_owner("actor"), make_owner("victim")
    real_lock = svc.lock_owners

    def lock_after_actor_lost_the_level() -> None:
        real_lock()
        UserRole.objects.filter(user=actor, role=owner_role()).delete()

    monkeypatch.setattr(svc, "lock_owners", lock_after_actor_lost_the_level)
    with pytest.raises(PermissionDenied, match="only an Owner"):
        svc.require_manageable_target(
            User.objects.get(pk=actor.pk), User.objects.get(pk=victim.pk), "user.reset_password"
        )


def test_an_actor_deactivated_while_waiting_is_refused(
    w: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    actor, victim = make_owner("actor"), make_owner("victim")
    make_owner("keeper")
    held = UserRole.objects.get(user=victim, role=owner_role())
    real_lock = svc.lock_owners

    def lock_after_actor_was_deactivated() -> None:
        real_lock()
        User.objects.filter(pk=actor.pk).update(is_active=False)

    monkeypatch.setattr(svc, "lock_owners", lock_after_actor_was_deactivated)
    # The in-memory object still says is_active=True; the database no longer does.
    with pytest.raises(PermissionDenied, match="Only an Owner"):
        svc._remove_assignment(held.pk, actor=User.objects.get(pk=actor.pk))
    assert UserRole.objects.filter(user=victim, role=owner_role()).exists()
