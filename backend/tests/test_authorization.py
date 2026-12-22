"""Authorization engine (P1-F.1): authorization-model.md section 9 scenarios at service level.
HTTP-level scenarios (9, 10, 14, 15, 17 via the API, 21 via the API) are in test_authz_api.py."""

import itertools
import threading
from collections.abc import Iterator
from typing import Any

import pytest
from django.db import connections

from orgflow.common.errors import (
    DependencyViolation,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts import roles as svc
from orgflow.modules.accounts.authorization import (
    administrator_role,
    management_problems,
    owner_role,
    resolve,
    sync_permissions,
    users_holding,
)
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE, MANAGEMENT_PERMISSIONS
from orgflow.modules.accounts.interface import deactivate_user
from orgflow.modules.accounts.models import Permission, RolePermission, UserRole
from orgflow.modules.audit.interface import security_entries
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleManifest,
    ModuleRegistry,
    PermissionSpec,
    current,
    override,
)
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from tests.authz_world import World, add_owner, build_world, give, ids, make_role
from tests.dummy_modules.manifests import AUTHZ_MANIFESTS

pytestmark = pytest.mark.django_db
VIEW = "people.employee.view"
UPDATE = "people.employee.update"
PAY = "dummy_pay.run.view"


@pytest.fixture
def registry() -> ModuleRegistry:
    return ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])


@pytest.fixture
def runtime(registry: ModuleRegistry) -> Iterator[Any]:
    def state(*enabled: str) -> InMemoryModuleStateProvider:
        return InMemoryModuleStateProvider(registry, enabled_modules=enabled)

    with override(registry=registry, state=state("dummy_pay")):
        sync_permissions(registry)
        yield state


@pytest.fixture
def w(runtime: Any) -> World:
    return build_world()


def employees(scope: Any) -> set[Any]:
    return set(
        people.employees(include_inactive=True)
        .filter(scope.employee_q())
        .values_list("pk", flat=True)
    )


# 1. Single role per scope ------------------------------------------------------------------------


def test_own_scope(w: World) -> None:
    give(w.users["carol"], make_role("Self", (VIEW, "own")))
    assert employees(w.scope("carol", VIEW)) == set(ids(w.employees["carol"]))


def test_reports_scope_is_transitive_and_excludes_self(w: World) -> None:
    give(w.users["alice"], make_role("Lead", (VIEW, "reports")))
    assert employees(w.scope("alice", VIEW)) == set(ids(w.employees["carol"], w.employees["dina"]))


def test_department_scope_implicit_with_descendants(w: World) -> None:
    give(w.users["alice"], make_role("Head", (VIEW, "department")))
    assert employees(w.scope("alice", VIEW)) == set(
        ids(w.employees["alice"], w.employees["carol"], w.employees["dina"])
    )


def test_department_scope_explicit_targets_replace_the_default(w: World) -> None:
    role = make_role("HR Officer", (VIEW, "department"))
    give(
        w.users["bob"],
        role,
        ("department", w.departments["Engineering"], True),
        ("department", w.departments["Finance"], True),
    )
    scope = w.scope("bob", VIEW)
    assert employees(scope) == set(
        ids(w.employees["alice"], w.employees["carol"], w.employees["dina"], w.employees["fin"])
    )
    assert w.employees["bob"].pk not in employees(scope)  # own department not included (example 4)


def test_department_target_without_descendants(w: World) -> None:
    give(
        w.users["bob"],
        make_role("Narrow", (VIEW, "department")),
        ("department", w.departments["Engineering"], False),
    )
    assert employees(w.scope("bob", VIEW)) == set(ids(w.employees["alice"]))


def test_branch_scope(w: World) -> None:
    give(w.users["carol"], make_role("Branch", (VIEW, "branch")))
    assert employees(w.scope("carol", VIEW)) == set(ids(w.employees["carol"], w.employees["fin"]))


def test_organization_scope(w: World) -> None:
    give(w.users["bob"], make_role("All", (VIEW, "organization")))
    scope = w.scope("bob", VIEW)
    assert scope.all and len(employees(scope)) == 5


# 2. Union and order independence -----------------------------------------------------------------


def test_union_example_2_and_order_independence(w: World) -> None:
    head = make_role("Department Head", (VIEW, "department"))
    viewer = make_role("Branch Viewer", (VIEW, "branch"))
    own = make_role("Employee", (VIEW, "own"))
    plans = [(head, ()), (viewer, (("branch", w.branches["Plant"], False),)), (own, ())]
    results = set()
    for order in itertools.permutations(plans):
        UserRole.objects.filter(user=w.users["alice"]).delete()
        for role, targets in order:
            give(w.users["alice"], role, *targets)
        results.add(frozenset(employees(w.scope("alice", VIEW))))
    assert len(results) == 1
    expected = set(
        ids(w.employees["alice"], w.employees["carol"], w.employees["dina"], w.employees["fin"])
    )
    assert results.pop() == expected


# 3. Targets bind to their assignment ------------------------------------------------------------


def test_targets_bind_to_their_own_assignment(w: World) -> None:
    head = give(w.users["alice"], make_role("Head", (VIEW, "department")))
    viewer = give(
        w.users["alice"],
        make_role("Viewer", (VIEW, "branch")),
        ("branch", w.branches["Plant"], False),
    )
    scope = w.scope("alice", VIEW)
    assert w.branches["Plant"].pk in scope.branch_ids
    assert (
        w.departments["Finance"].pk not in scope.department_ids
    )  # Plant does not widen the head grant
    svc.remove_assignment(viewer.pk, actor=w.fresh("dan"))
    assert w.scope("alice", VIEW).branch_ids == frozenset()
    assert head.pk in {a.pk for a in UserRole.objects.filter(user=w.users["alice"])}


# 4. Permissions never leak scope ----------------------------------------------------------------


def test_different_permissions_never_leak(w: World) -> None:
    give(w.users["bob"], make_role("Viewer", (VIEW, "organization")))
    assert w.scope("bob", UPDATE).empty


# 5. User without employee ------------------------------------------------------------------------


def test_user_without_employee_gets_nothing_from_relative_scopes(w: World) -> None:
    from orgflow.modules.accounts.models import User

    w.users["eve"] = User.objects.create(email="eve@example.invalid")
    relative = make_role(
        "Relative", (VIEW, "own"), (VIEW, "reports"), (VIEW, "department"), (VIEW, "branch")
    )
    give(w.users["eve"], relative)
    scope = w.scope("eve", VIEW)
    assert employees(scope) == set() and not scope.all
    give(w.users["eve"], make_role("Org", ("accounts.user.create", "organization")))
    assert w.scope("eve", "accounts.user.create").all  # organization scope still works


# 6. Immediate effect -----------------------------------------------------------------------------


def test_deactivated_user_inactive_role_removed_assignment_are_empty_immediately(w: World) -> None:
    role = make_role("All", (VIEW, "organization"))
    assignment = give(w.users["bob"], role)
    assert w.scope("bob", VIEW).all
    role.is_active = False
    role.save()
    assert w.scope("bob", VIEW).empty
    role.is_active = True
    role.save()
    assert w.scope("bob", VIEW).all
    svc.remove_assignment(assignment.pk, actor=w.fresh("dan"))
    assert w.scope("bob", VIEW).empty
    give(w.users["bob"], role)
    deactivate_user(w.users["bob"].pk)
    assert w.scope("bob", VIEW).empty


# 7. Module gate first ----------------------------------------------------------------------------


def test_module_disabled_empties_every_scope(w: World, runtime: Any) -> None:
    give(w.users["bob"], make_role("Pay", (PAY, "organization")))
    assert w.scope("bob", PAY).all
    with override(state=runtime()):  # dummy_pay disabled
        assert w.scope("bob", PAY).empty
    assert w.scope("bob", PAY).all


# 8. Transfer changes the implicit range ----------------------------------------------------------


def test_transfer_changes_the_implicit_range(w: World) -> None:
    give(w.users["bob"], make_role("Head", (VIEW, "department")))
    assert w.employees["fin"].pk not in employees(w.scope("bob", VIEW))
    people.transfer_employee(w.employees["bob"].pk, department_id=w.departments["Finance"].pk)
    scope = w.scope("bob", VIEW)
    assert (
        w.employees["fin"].pk in employees(scope)
        and w.departments["HR"].pk not in scope.department_ids
    )
    assert (
        AuditEntry.objects.filter(
            action="employee.transfer", entity_id=str(w.employees["bob"].pk)
        ).count()
        == 1
    )


def test_inactive_target_department_contributes_nothing(w: World) -> None:
    give(
        w.users["bob"],
        make_role("Fin", (VIEW, "department")),
        ("department", w.departments["Finance"], True),
    )
    people.transfer_employee(w.employees["fin"].pk, department_id=w.departments["HR"].pk)
    with pytest.raises(DependencyViolation) as exc:
        org.deactivate_department(w.departments["Finance"].pk)
    assert exc.value.details[0]["code"] == "CONFIRMATION_REQUIRED"
    org.deactivate_department(w.departments["Finance"].pk, confirm=True)
    assert w.scope("bob", VIEW).empty


# 11. Escalation ----------------------------------------------------------------------------------


def test_cannot_edit_own_assignments_or_targets(w: World) -> None:
    role = make_role("Viewer", (VIEW, "organization"))
    dan = w.fresh("dan")
    with pytest.raises(PermissionDenied):
        svc.assign_role(dan.pk, role.pk, actor=dan)
    denied = security_entries().get(action="role_assignment.add")
    assert denied.context == {"outcome": "denied", "reason": "self_assignment"}
    own = UserRole.objects.get(user=w.users["dan"])
    with pytest.raises(PermissionDenied):
        svc.add_targets(
            own.pk, [{"kind": "branch", "id": str(w.branches["HQ"].pk)}], actor=w.fresh("dan")
        )
    with pytest.raises(PermissionDenied):
        svc.remove_assignment(own.pk, actor=w.fresh("dan"))


def test_assigning_administrator_needs_admin_role_assign(w: World) -> None:
    deputy = make_role(
        "Deputy",
        ("accounts.user.assign_role", "organization"),
        ("accounts.role.view", "organization"),
    )
    give(w.users["bob"], deputy)
    with pytest.raises(PermissionDenied, match="admin_role.assign"):
        svc.assign_role(w.users["carol"].pk, administrator_role().pk, actor=w.fresh("bob"))
    svc.assign_role(w.users["carol"].pk, administrator_role().pk, actor=w.fresh("dan"))
    assert security_entries().filter(action="role_assignment.add").count() == 1


def test_role_management_requires_organization_scope(w: World) -> None:
    with pytest.raises(PermissionDenied):
        svc.create_role({"name": "X"}, actor=w.fresh("alice"))
    with pytest.raises(ValidationFailed) as exc:
        svc.create_role(
            {
                "name": "X",
                "grants": [{"permission": "accounts.role.manage", "scope": "department"}],
            },
            actor=w.fresh("dan"),
        )
    assert exc.value.details[0]["code"] == "ORGANIZATION_ONLY"


def test_last_administrator_cannot_be_removed_or_deactivated(w: World) -> None:
    fay = UserRole.objects.get(user=w.users["fay"])
    svc.remove_assignment(fay.pk, actor=w.fresh("dan"))
    dan = UserRole.objects.get(user=w.users["dan"])
    svc.assign_role(w.users["fay"].pk, administrator_role().pk, actor=w.fresh("dan"))
    deactivate_user(w.users["fay"].pk)
    with pytest.raises(DependencyViolation, match="last active administrator"):
        deactivate_user(w.users["dan"].pk)
    other = w.users["alice"]
    svc.assign_role(
        other.pk,
        make_role(
            "Helper",
            ("accounts.user.assign_role", "organization"),
            ("accounts.admin_role.assign", "organization"),
        ).pk,
        actor=w.fresh("dan"),
    )
    with pytest.raises(DependencyViolation, match="last active administrator"):
        svc.remove_assignment(dan.pk, actor=w.fresh("alice"))


@pytest.mark.django_db(transaction=True)
def test_concurrent_last_administrator_removal(registry: ModuleRegistry) -> None:
    with override(registry=registry, state=InMemoryModuleStateProvider(registry)):
        sync_permissions(registry)
        w = build_world()
        barrier = threading.Barrier(2)
        outcomes: list[str] = []

        def attempt(name: str) -> None:
            try:
                barrier.wait()
                deactivate_user(w.users[name].pk)
                outcomes.append("ok")
            except DependencyViolation:
                outcomes.append("blocked")
            finally:
                connections.close_all()

        threads = [threading.Thread(target=attempt, args=(n,)) for n in ("dan", "fay")]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        assert sorted(outcomes) == ["blocked", "ok"]
        assert UserRole.objects.filter(role=administrator_role(), user__is_active=True).count() == 1


def _race(registry: ModuleRegistry, jobs: list[Any]) -> list[str]:
    """Run each job on its own thread and database connection, released together."""
    outcomes: list[str] = []
    with override(registry=registry, state=InMemoryModuleStateProvider(registry)):
        barrier = threading.Barrier(len(jobs))

        def run(job: Any) -> None:
            try:
                barrier.wait()
                job()
                outcomes.append("ok")
            except DependencyViolation:
                outcomes.append("blocked")
            finally:
                connections.close_all()

        threads = [threading.Thread(target=run, args=(job,)) for job in jobs]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
    return outcomes


@pytest.mark.django_db(transaction=True)
def test_concurrent_removals_of_the_two_administrators_leave_one(registry: ModuleRegistry) -> None:
    """Z-12: removal against removal. Each administrator removes the other's role at once."""
    with override(registry=registry, state=InMemoryModuleStateProvider(registry)):
        sync_permissions(registry)
        w = build_world()
        admin = administrator_role()
        dan = UserRole.objects.get(user=w.users["dan"], role=admin)
        fay = UserRole.objects.get(user=w.users["fay"], role=admin)
        jobs = [
            lambda: svc.remove_assignment(fay.pk, actor=w.fresh("dan")),
            lambda: svc.remove_assignment(dan.pk, actor=w.fresh("fay")),
        ]
    assert sorted(_race(registry, jobs)) == ["blocked", "ok"]
    assert UserRole.objects.filter(role=administrator_role(), user__is_active=True).count() == 1


@pytest.mark.django_db(transaction=True)
def test_a_removal_racing_a_deactivation_leaves_one_administrator(
    registry: ModuleRegistry,
) -> None:
    """Z-12: removal against deactivation of the other administrator."""
    with override(registry=registry, state=InMemoryModuleStateProvider(registry)):
        sync_permissions(registry)
        w = build_world()
        fay = UserRole.objects.get(user=w.users["fay"], role=administrator_role())
        jobs = [
            lambda: svc.remove_assignment(fay.pk, actor=w.fresh("dan")),
            lambda: deactivate_user(w.users["dan"].pk),
        ]
    assert sorted(_race(registry, jobs)) == ["blocked", "ok"]
    assert UserRole.objects.filter(role=administrator_role(), user__is_active=True).count() == 1


# 12. Administrator baseline -----------------------------------------------------------------------


def test_administrator_role_equals_the_baseline_exactly(runtime: Any) -> None:
    grants = {
        (g.permission.code, g.scope)
        for g in administrator_role().grants.select_related("permission")
    }
    assert grants == {(code, "organization") for code in ADMINISTRATOR_BASELINE}
    rows = Permission.objects.filter(code__in=ADMINISTRATOR_BASELINE)
    assert all(p.category == "management" and not p.sensitive for p in rows)


def test_administrator_has_no_business_access(w: World) -> None:
    for code in (PAY, "dummy_pay.slip.view", "dummy_a.item.view"):
        assert w.scope("dan", code).empty


# 13. Audit --------------------------------------------------------------------------------------


def test_each_role_event_audits_once_and_rolled_back_changes_none(w: World) -> None:
    dan = w.fresh("dan")
    role = svc.create_role(
        {"name": "Clerk", "grants": [{"permission": VIEW, "scope": "department"}]}, actor=dan
    )
    svc.update_role(
        role.pk, {"grants": [{"permission": VIEW, "scope": "organization"}]}, actor=w.fresh("dan")
    )
    assignment = svc.assign_role(w.users["bob"].pk, role.pk, actor=w.fresh("dan"))
    svc.add_targets(
        assignment.pk, [{"kind": "branch", "id": str(w.branches["HQ"].pk)}], actor=w.fresh("dan")
    )
    target = assignment.targets.get()
    svc.remove_target(assignment.pk, target.pk, actor=w.fresh("dan"))
    svc.remove_assignment(assignment.pk, actor=w.fresh("dan"))
    svc.set_role_active(role.pk, False, actor=w.fresh("dan"))
    svc.delete_role(role.pk, actor=w.fresh("dan"))
    actions = list(
        AuditEntry.objects.filter(module="accounts").order_by("at").values_list("action", flat=True)
    )
    assert actions == [
        "role.create",
        "role.update",
        "role_assignment.add",
        "role_assignment_target.add",
        "role_assignment_target.remove",
        "role_assignment.remove",
        "role.deactivate",
        "role.delete",
    ]
    update = AuditEntry.objects.get(action="role.update")
    assert update.context["grants"] == {
        "added": [f"{VIEW}:organization"],
        "removed": [f"{VIEW}:department"],
    }
    assert all(
        e.actor_user_id == w.users["dan"].pk for e in AuditEntry.objects.filter(module="accounts")
    )
    before = AuditEntry.objects.count()
    with pytest.raises(ValidationFailed):
        svc.create_role(
            {"name": "Bad", "grants": [{"permission": "nope", "scope": "own"}]},
            actor=w.fresh("dan"),
        )
    assert AuditEntry.objects.count() == before


# 16. New permissions are never auto-granted ------------------------------------------------------


def test_new_module_permissions_change_no_grant(w: World, registry: ModuleRegistry) -> None:
    custom = make_role("Custom", (VIEW, "department"))

    def grants() -> list[Any]:
        # The Owner role is the one role that does gain every new permission (checked below).
        return sorted(
            RolePermission.objects.exclude(role__system_key="owner").values_list(
                "role_id", "permission__code", "scope"
            )
        )

    snapshot = grants()
    upgraded = ModuleRegistry(
        [
            *registry,
            ModuleManifest(
                key="newpay",
                kind="optional",
                name="New",
                description="",
                requires=("people",),
                permissions=(PermissionSpec("newpay.run.view", "", sensitive=True),),
            ),
        ]
    )
    with override(
        registry=upgraded, state=InMemoryModuleStateProvider(upgraded, enabled_modules=("newpay",))
    ):
        sync_permissions(upgraded)
        assert Permission.objects.filter(code="newpay.run.view").exists()
        assert grants() == snapshot
        assert w.scope("dan", "newpay.run.view").empty
        assert owner_role().grants.filter(permission__code="newpay.run.view").exists()
    assert custom.grants.count() == 1


# 18. Sensitive grant control ---------------------------------------------------------------------


def test_sensitive_grants_need_grant_sensitive(w: World) -> None:
    manager = make_role(
        "Role Manager",
        ("accounts.role.manage", "organization"),
        ("accounts.user.assign_role", "organization"),
    )
    give(w.users["bob"], manager)
    with pytest.raises(PermissionDenied, match="Only an Owner"):
        svc.create_role(
            {"name": "Payroll", "grants": [{"permission": PAY, "scope": "organization"}]},
            actor=w.fresh("bob"),
        )
    plain = svc.create_role(
        {"name": "Plain", "grants": [{"permission": "dummy_pay.slip.view", "scope": "own"}]},
        actor=w.fresh("bob"),
    )
    with pytest.raises(PermissionDenied):
        svc.update_role(
            plain.pk,
            {"grants": [{"permission": PAY, "scope": "organization"}]},
            actor=w.fresh("bob"),
        )
    # The Administrator cannot give sensitive rights either; only an Owner can.
    with pytest.raises(PermissionDenied, match="Only an Owner"):
        svc.create_role(
            {"name": "Payroll Officer", "grants": [{"permission": PAY, "scope": "organization"}]},
            actor=w.fresh("dan"),
        )
    owner = add_owner()
    payroll = svc.create_role(
        {"name": "Payroll Officer", "grants": [{"permission": PAY, "scope": "organization"}]},
        actor=owner,
    )
    with pytest.raises(PermissionDenied):
        svc.assign_role(w.users["carol"].pk, payroll.pk, actor=w.fresh("bob"))
    with pytest.raises(PermissionDenied, match="Only an Owner"):
        svc.assign_role(w.users["carol"].pk, payroll.pk, actor=w.fresh("dan"))
    before = security_entries().count()
    svc.assign_role(w.users["carol"].pk, payroll.pk, actor=owner)
    assert security_entries().count() == before + 1
    assert security_entries().filter(action="role.create").count() == 1


def test_privileged_permissions_need_to_be_held(w: World) -> None:
    give(w.users["bob"], make_role("Role Manager", ("accounts.role.manage", "organization")))
    with pytest.raises(PermissionDenied, match="admin_role.assign"):
        svc.create_role(
            {
                "name": "Sneaky",
                "grants": [{"permission": "accounts.admin_role.assign", "scope": "organization"}],
            },
            actor=w.fresh("bob"),
        )


# 19 and 20. Self-assignment and union with a business role ---------------------------------------


def test_second_admin_assigns_business_role_union_and_removal(w: World) -> None:
    owner = add_owner()
    payroll = svc.create_role(
        {"name": "Payroll Officer", "grants": [{"permission": PAY, "scope": "organization"}]},
        actor=owner,
    )
    with pytest.raises(PermissionDenied):
        svc.assign_role(w.users["dan"].pk, payroll.pk, actor=w.fresh("dan"))
    assignment = svc.assign_role(w.users["dan"].pk, payroll.pk, actor=owner)
    assert w.scope("dan", PAY).all and w.scope("dan", "accounts.user.create").all
    # Taking a sensitive level away narrows: an administrator may do it.
    svc.remove_assignment(assignment.pk, actor=w.fresh("fay"))
    assert w.scope("dan", PAY).empty and w.scope("dan", "accounts.user.create").all


# 21. Baseline edit protection --------------------------------------------------------------------


def test_system_role_cannot_be_edited_and_names_are_reserved(w: World) -> None:
    admin = administrator_role()
    changes: list[dict[str, Any]] = [{"grants": []}, {"name": "Boss"}, {"description": "x"}]
    for change in changes:
        with pytest.raises(PermissionDenied):
            svc.update_role(admin.pk, change, actor=w.fresh("fay"))
    with pytest.raises(PermissionDenied):
        svc.set_role_active(admin.pk, False, actor=w.fresh("fay"))
    with pytest.raises(PermissionDenied):
        svc.delete_role(admin.pk, actor=w.fresh("fay"))
    with pytest.raises(ValidationFailed) as exc:
        svc.create_role({"name": "administrator"}, actor=w.fresh("fay"))
    assert exc.value.details[0]["code"] == "RESERVED"
    with pytest.raises(ValidationFailed):
        svc.create_role({"name": "x", "system_key": "administrator"}, actor=w.fresh("fay"))


# 22. Sensitive access report ---------------------------------------------------------------------


def test_users_holding_sensitive_permissions(w: World) -> None:
    a = make_role("Pay A", (PAY, "organization"))
    b = make_role("Pay B", (PAY, "own"))
    give(w.users["carol"], a)
    give(w.users["carol"], b)
    give(w.users["bob"], b)
    assert set(users_holding([PAY])[PAY]) == {w.users["carol"].pk, w.users["bob"].pk}
    assert users_holding(["dummy_pay.slip.view"])["dummy_pay.slip.view"] == []


# 23. Management list registry check --------------------------------------------------------------


def test_management_permission_must_be_on_the_reviewed_list() -> None:
    bad = ModuleManifest(
        key="rogue",
        kind="optional",
        name="Rogue",
        description="",
        requires=("people",),
        permissions=(PermissionSpec("rogue.thing.manage", "", category="management"),),
    )
    registry = ModuleRegistry([*current().registry, bad])
    assert management_problems(registry) == [
        "rogue.thing.manage is marked management but is not on the reviewed management list"
    ]
    assert management_problems(current().registry) == []
    # grant_sensitive stays a reviewed management permission, but only the Owner level holds it.
    assert MANAGEMENT_PERMISSIONS == frozenset(ADMINISTRATOR_BASELINE) | {
        "accounts.role.grant_sensitive"
    }
    assert "accounts.role.grant_sensitive" not in ADMINISTRATOR_BASELINE


def test_startup_fails_with_a_bad_management_permission() -> None:
    import os
    import subprocess
    import sys
    from pathlib import Path

    env = {k: v for k, v in os.environ.items() if not k.startswith("ORGFLOW_")}
    result = subprocess.run(  # noqa: S603
        [sys.executable, "manage.py", "check"],
        cwd=Path(__file__).resolve().parents[1],
        env={
            **env,
            "ORGFLOW_ENV": "development",
            "ORGFLOW_SECRET_KEY": "k" * 60,
            "DJANGO_SETTINGS_MODULE": "tests.settings_bad_management",
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode != 0 and "Invalid permission registry" in result.stderr


def test_role_validation(w: World) -> None:
    dan = w.fresh("dan")
    with pytest.raises(ValidationFailed):
        svc.create_role({"name": ""}, actor=dan)
    svc.create_role({"name": "Unique"}, actor=w.fresh("dan"))
    with pytest.raises(ValidationFailed):
        svc.create_role({"name": "unique"}, actor=w.fresh("dan"))
    with pytest.raises(ValidationFailed):
        svc.create_role(
            {"name": "Y", "grants": [{"permission": VIEW, "scope": "galaxy"}]}, actor=w.fresh("dan")
        )
    with pytest.raises(NotFound):
        svc.assign_role(
            w.users["bob"].pk, "00000000-0000-7000-8000-000000000000", actor=w.fresh("dan")
        )
    role = make_role("Inactive", (VIEW, "own"))
    role.is_active = False
    role.save()
    with pytest.raises(StateInvalid):
        svc.assign_role(w.users["bob"].pk, role.pk, actor=w.fresh("dan"))
    used = make_role("Used", (VIEW, "own"))
    give(w.users["bob"], used)
    with pytest.raises(DependencyViolation):
        svc.delete_role(used.pk, actor=w.fresh("dan"))


def test_resolver_caches_per_user_instance(w: World, django_assert_num_queries: Any) -> None:
    give(w.users["bob"], make_role("All", (VIEW, "organization")))
    bob = w.fresh("bob")
    resolve(bob, VIEW)
    with django_assert_num_queries(0):
        resolve(bob, VIEW)
        resolve(bob, UPDATE)
