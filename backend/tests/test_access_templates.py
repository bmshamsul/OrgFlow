"""Ready-made access levels, copying a level, who holds a level and a person's full access
(access step 3, PO decision 2026-12-22 items 4 to 6)."""

import io
from collections.abc import Iterator

import pytest
from django.core.management import CommandError, call_command
from rest_framework.test import APIClient

from orgflow.modules.accounts import roles as svc
from orgflow.modules.accounts import sessions, templates
from orgflow.modules.accounts.authorization import owner_role, sync_permissions
from orgflow.modules.accounts.baseline import ORGANIZATION_ONLY
from orgflow.modules.accounts.models import SCOPES, Permission, Role, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleRegistry,
    current,
    override,
)
from orgflow.modules.organization import interface as org
from tests.authz_world import World, build_world, give, make_role

pytestmark = pytest.mark.django_db
V = "/api/v1/"
ALL_MODULES = (
    "hr",
    "attendance",
    "leave",
    "payroll",
    "requisitions",
    "tasks",
    "projects",
    "finance",
    "sales",
    "announcements",
    "messaging",
    "documents",
    "calendar",
    "forms",
)


@pytest.fixture
def runtime() -> Iterator[ModuleRegistry]:
    registry = current().registry
    with override(
        registry=registry, state=InMemoryModuleStateProvider(registry, enabled_modules=ALL_MODULES)
    ):
        sync_permissions(registry)
        yield registry


@pytest.fixture
def w(runtime: ModuleRegistry) -> World:
    org.create_organization({"name": "Example"})
    return build_world()


def make_owner(name: str = "owen") -> User:
    user = User.objects.create(
        email=f"{name}@example.invalid", password=hash_password("x" * 20), display_name=name
    )
    UserRole.objects.create(user=user, role=owner_role())
    return user


def api(user: User) -> APIClient:
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(user).access_token}"
    )
    return client


def registered() -> dict[str, Permission]:
    return {p.code: p for p in Permission.objects.filter(is_registered=True)}


def held(role: Role) -> set[tuple[str, str]]:
    return {(g.permission.code, g.scope) for g in role.grants.select_related("permission")}


def codes_of(name: str) -> set[str]:
    return {c for c, _ in next(t for t in templates.TEMPLATES if t.name == name).grants}


# --- the definitions -----------------------------------------------------------------------------


def test_every_template_names_only_registered_permissions_at_allowed_scopes(w: World) -> None:
    known = registered()
    assert len({t.key for t in templates.TEMPLATES}) == len(templates.TEMPLATES)
    assert len({t.name for t in templates.TEMPLATES}) == len(templates.TEMPLATES)
    for template in templates.TEMPLATES:
        assert template.description
        pairs = [g for g in template.grants]
        assert len(pairs) == len(set(pairs)), template.name
        for code, scope in template.grants:
            assert code in known, f"{template.name}: {code} is not a registered permission"
            assert scope in SCOPES
            if code in ORGANIZATION_ONLY:
                assert scope == "organization", f"{template.name}: {code} needs organization"
        assert templates.grants_of(template, known) == list(template.grants)


def test_no_template_holds_an_installation_management_permission(w: World) -> None:
    """Accounts, access levels, modules, workflows, print design, jobs and company settings stay
    with the Administrator and the Owner; no ready-made level carries them."""
    forbidden = (
        "accounts.",
        "modules.",
        "approvals.",
        "printing.",
        "jobs.",
        "audit.login_history",
        "organization.settings",
        "organization.profile.update",
        "organization.department.",
        "organization.branch.",
    )
    for template in templates.TEMPLATES:
        leaked = [c for c, _ in template.grants if c.startswith(forbidden)]
        assert not leaked, f"{template.name} holds management rights {leaked}"


def test_sensitivity_is_derived_from_the_permissions(w: World) -> None:
    sensitive = {c for c, p in registered().items() if p.sensitive}
    flagged = {t.name for t in templates.TEMPLATES if templates.sensitive_in(t, sensitive)}
    assert flagged == {"HR Manager", "HR Officer", "Payroll Officer", "Payroll Approver"}
    plain, owner_only = svc.split_templates()
    assert {t.name for t in owner_only} == flagged
    assert len(plain) + len(owner_only) == len(templates.TEMPLATES)


def test_auditor_reads_everything_and_changes_nothing(w: World) -> None:
    known = registered()
    for code, scope in next(t for t in templates.TEMPLATES if t.name == "Auditor").grants:
        assert scope == "organization"
        assert code.endswith(".view"), f"{code} is not a read right"
        assert not known[code].sensitive, code
        assert not code.startswith("payroll."), code
        assert ".private." not in code and "private" not in code.split(".")[-2], code


def test_auditor_leaves_out_only_what_is_listed_here(w: World) -> None:
    """A new "view" permission is not added to the Auditor on its own: it appears here until the
    PO decides. Anything sensitive, private, personal or about sign-in stays out."""
    in_auditor = codes_of("Auditor")
    left_out = {
        c for c, p in registered().items() if c.endswith(".view") and not p.sensitive
    } - in_auditor
    assert left_out == {
        "accounts.user.view",  # sign-in accounts
        "payroll.cost.view",  # totals of pay: the Auditor sees no pay at all
        "training.report.view",  # who took which training: HR and managers, as performance
        "accounts.role.view",
        "accounts.sensitive_access.view",
        "audit.login_history.view",  # where people signed in from
        "forms.submission.view",  # answers can hold anything
        "jobs.failed.view",
        "people.directory.view",  # names for messaging; the Auditor reads the directory anyway
    }


def test_management_reads_reports_but_not_hr_profiles_or_individual_pay(w: World) -> None:
    mine = codes_of("Management")
    assert "people.employee.view" in mine and "organization.report.view" in mine
    assert "hr.profile.view" not in mine
    # Pay: only the total cost, never a person's pay. Budgets: the totals, not the budgets.
    assert {c for c in mine if c.startswith("payroll.")} == {"payroll.cost.view"}
    assert "finance.budget_summary.view" in mine and "finance.budget.view" not in mine
    assert not any(c.endswith((".manage", ".create", ".update", ".approve")) for c in mine)


def test_employee_has_own_records_in_every_area(w: World) -> None:
    grants = next(t for t in templates.TEMPLATES if t.name == "Employee").grants
    # Everything is the person's own, except the narrow finder that lets them message colleagues.
    assert {s for c, s in grants if c != "people.directory.view"} == {"own"}
    assert dict(grants)["people.directory.view"] == "organization"
    modules = {c.split(".")[0] for c, _ in grants}
    assert {
        "people",
        "hr",
        "attendance",
        "leave",
        "requisitions",
        "tasks",
        "forms",
        "finance",
        "messaging",
        "calendar",
        "documents",
    } <= modules
    mine = {c for c, _ in grants}
    assert {"finance.expense.create", "finance.advance.create", "leave.application.apply"} <= mine


def test_form_submissions_for_hr_manager_and_department_head(w: World) -> None:
    by = {t.name: dict(t.grants) for t in templates.TEMPLATES}
    assert by["HR Manager"]["forms.submission.view"] == "organization"
    assert by["Department Head"]["forms.submission.view"] == "department"
    assert "forms.submission.view" not in by["Employee"]


def test_scopes_of_the_manager_templates(w: World) -> None:
    by = {t.name: t.grants for t in templates.TEMPLATES}
    assert ("people.employee.view", "reports") in by["Line Manager"]
    assert ("people.employee.view", "department") in by["Department Head"]
    assert ("people.employee.view", "branch") in by["Branch Manager"]
    assert ("payroll.run.view", "organization") in by["Payroll Officer"]
    assert not any(c.startswith("hr.private") for c, _ in by["HR Officer"])
    assert not any(
        c in ("hr.field.manage", "attendance.settings.manage") for c, _ in by["HR Officer"]
    )


# --- from a template ----------------------------------------------------------------------------


def test_owner_creates_a_level_from_a_template(w: World) -> None:
    owner = make_owner()
    response = api(owner).post(f"{V}roles/from-template", {"template": "auditor"}, format="json")
    assert response.status_code == 201, response.content
    body = response.json()
    assert body["name"] == "Auditor" and not body["is_system"] and body["active_holders"] == 0
    role = Role.objects.get(name="Auditor")
    assert held(role) == set(templates.grants_of(templates.BY_KEY["auditor"], registered()))
    entry = AuditEntry.objects.filter(action="role.create", entity_id=role.pk).get()
    assert entry.context["template"] == "auditor"
    # the new level is an ordinary level: editable
    assert (
        api(owner).patch(f"{V}roles/{role.pk}", {"description": "x"}, format="json").status_code
        == 200
    )


def test_from_template_takes_a_name_and_refuses_duplicates_and_unknown_templates(w: World) -> None:
    client = api(w.users["dan"])  # Administrator: manages levels, is not an Owner
    ok = client.post(
        f"{V}roles/from-template", {"template": "employee", "name": "Staff"}, format="json"
    )
    assert ok.status_code == 201 and ok.json()["name"] == "Staff"
    again = client.post(
        f"{V}roles/from-template", {"template": "employee", "name": "Staff"}, format="json"
    )
    assert again.status_code == 400
    assert again.json()["error"]["details"][0]["field"] == "name"
    unknown = client.post(f"{V}roles/from-template", {"template": "nope"}, format="json")
    assert (
        unknown.status_code == 400 and unknown.json()["error"]["details"][0]["field"] == "template"
    )
    extra = client.post(f"{V}roles/from-template", {"template": "employee", "x": 1}, format="json")
    assert extra.status_code == 400


def test_sensitive_templates_need_an_owner(w: World) -> None:
    for key in ("hr_manager", "payroll_officer"):
        denied = api(w.users["dan"]).post(
            f"{V}roles/from-template", {"template": key}, format="json"
        )
        assert denied.status_code == 403
        assert denied.json()["error"]["code"] == "OWNER_REQUIRED", denied.content
    assert not Role.objects.filter(name__in=["HR Manager", "Payroll Officer"]).exists()
    ok = api(make_owner()).post(
        f"{V}roles/from-template", {"template": "payroll_officer"}, format="json"
    )
    assert ok.status_code == 201
    entry = AuditEntry.objects.filter(action="role.create", entity_id=ok.json()["id"]).get()
    assert entry.severity == "security"


def test_template_list_shows_grants_sensitivity_and_what_exists(w: World) -> None:
    make_role("Auditor")
    rows = api(w.users["dan"]).get(f"{V}roles/templates").json()["results"]
    by = {r["key"]: r for r in rows}
    assert len(rows) == len(templates.TEMPLATES)
    assert by["hr_manager"]["sensitive"] and by["payroll_officer"]["sensitive"]
    assert not by["employee"]["sensitive"] and not by["auditor"]["sensitive"]
    assert by["auditor"]["exists"] and not by["employee"]["exists"]
    assert {"permission": "people.employee.view", "scope": "own"} in by["employee"]["grants"]


# --- copy ---------------------------------------------------------------------------------------


def test_copy_makes_an_ordinary_level_with_the_same_rights(w: World) -> None:
    source = make_role(
        "Line Manager CTG",
        ("people.employee.view", "reports"),
        ("leave.application.approve", "reports"),
    )
    source.description = "The Chittagong managers."
    source.save()
    client = api(w.users["dan"])
    response = client.post(f"{V}roles/{source.pk}/copy", {}, format="json")
    assert response.status_code == 201, response.content
    copy = Role.objects.get(pk=response.json()["id"])
    assert copy.name == "Copy of Line Manager CTG" and copy.description == source.description
    assert held(copy) == held(source) and not copy.is_system and not copy.assignments.exists()
    named = client.post(f"{V}roles/{source.pk}/copy", {"name": "Line Manager DHK"}, format="json")
    assert named.status_code == 201 and named.json()["name"] == "Line Manager DHK"
    entry = AuditEntry.objects.filter(action="role.create", entity_id=copy.pk).get()
    assert entry.context["copy_of"] == str(source.pk)
    duplicate = client.post(
        f"{V}roles/{source.pk}/copy", {"name": "Line Manager DHK"}, format="json"
    )
    assert duplicate.status_code == 400


def test_built_in_levels_cannot_be_copied(w: World) -> None:
    from orgflow.modules.accounts.authorization import administrator_role

    client = api(make_owner())
    for role in (owner_role(), administrator_role()):
        response = client.post(f"{V}roles/{role.pk}/copy", {}, format="json")
        assert response.status_code == 400
        assert response.json()["error"]["details"][0]["code"] == "NOT_COPYABLE"


def test_copying_a_sensitive_level_needs_an_owner(w: World) -> None:
    source = make_role("Pay clerks", ("payroll.run.view", "organization"))
    denied = api(w.users["dan"]).post(f"{V}roles/{source.pk}/copy", {}, format="json")
    assert denied.status_code == 403 and denied.json()["error"]["code"] == "OWNER_REQUIRED"
    ok = api(make_owner()).post(
        f"{V}roles/{source.pk}/copy", {"name": "Pay clerks 2"}, format="json"
    )
    assert ok.status_code == 201
    plain = make_role("Plain", ("people.employee.view", "own"))
    assert (
        api(w.users["dan"]).post(f"{V}roles/{plain.pk}/copy", {}, format="json").status_code == 201
    )


def test_copy_of_an_unknown_level_is_404_and_needs_role_management(w: World) -> None:
    assert (
        api(w.users["dan"])
        .post(f"{V}roles/00000000-0000-0000-0000-000000000000/copy", {}, format="json")
        .status_code
        == 404
    )
    source = make_role("Plain", ("people.employee.view", "own"))
    assert (
        api(w.users["alice"]).post(f"{V}roles/{source.pk}/copy", {}, format="json").status_code
        == 403
    )


# --- who holds a level ----------------------------------------------------------------------------


def test_holders_are_listed_with_limits_and_paginated(w: World) -> None:
    role = make_role("Dept head", ("people.employee.view", "department"))
    give(w.users["alice"], role, ("department", w.departments["Backend"], True))
    give(w.users["bob"], role)
    give(w.users["carol"], role)
    client = api(w.users["dan"])
    first = client.get(f"{V}roles/{role.pk}/holders?page_size=2").json()
    assert first["count"] == 3 and len(first["results"]) == 2
    second = client.get(f"{V}roles/{role.pk}/holders?page_size=2&page=2").json()
    assert len(second["results"]) == 1
    rows = {r["email"]: r for r in [*first["results"], *second["results"]]}
    alice = rows["alice@example.invalid"]
    assert alice["limits"] == [
        {
            "kind": "department",
            "id": str(w.departments["Backend"].pk),
            "name": "Backend",
            "include_descendants": True,
        }
    ]
    assert (
        alice["employee"]["employee_code"] == "E1"
        and alice["employee"]["department"] == "Engineering"
    )
    assert alice["employee"]["branch"] == "HQ" and alice["assigned_at"]
    assert rows["bob@example.invalid"]["limits"] == []


def test_holders_show_employee_details_only_where_the_viewer_may_see_the_person(w: World) -> None:
    role = make_role("Dept head", ("people.employee.view", "department"))
    give(w.users["alice"], role)
    give(w.users["carol"], role)
    viewer = w.users["bob"]
    give(viewer, make_role("Level viewer", ("accounts.role.view", "organization")))
    rows = api(viewer).get(f"{V}roles/{role.pk}/holders").json()["results"]
    assert len(rows) == 2 and all(r["employee"] is None for r in rows)  # no directory right
    give(viewer, make_role("Backend directory", ("people.employee.view", "department")))
    # Bob works in HR: his department scope does not reach Engineering or Backend people
    rows = api(User.objects.get(pk=viewer.pk)).get(f"{V}roles/{role.pk}/holders").json()["results"]
    assert all(r["employee"] is None for r in rows)
    give(viewer, make_role("Everyone", ("people.employee.view", "organization")))
    rows = api(User.objects.get(pk=viewer.pk)).get(f"{V}roles/{role.pk}/holders").json()["results"]
    assert all(r["employee"] is not None for r in rows)


def test_holders_of_an_unknown_level_is_404(w: World) -> None:
    response = api(w.users["dan"]).get(f"{V}roles/00000000-0000-0000-0000-000000000000/holders")
    assert response.status_code == 404


# --- everything a person can do -----------------------------------------------------------------


def test_access_overview_names_every_source_of_a_right(w: World) -> None:
    head = make_role(
        "Department Head",
        ("people.employee.view", "department"),
        ("leave.application.approve", "department"),
    )
    manager = make_role(
        "Line Manager", ("people.employee.view", "reports"), ("tasks.task.assign", "reports")
    )
    own = make_role("Employee", ("people.employee.view", "own"))
    alice = w.users["alice"]
    give(alice, head, ("department", w.departments["Backend"], True))
    give(alice, manager)
    give(alice, own)
    response = api(w.users["dan"]).get(f"{V}users/{alice.pk}/access-overview")
    assert response.status_code == 200, response.content
    rows = {r["code"]: r for r in response.json()["permissions"]}
    assert set(rows) == {
        "people.employee.view",
        "leave.application.approve",
        "tasks.task.assign",
    }
    view = rows["people.employee.view"]
    assert view["reach"] == "department" and view["module"] == "people"
    assert view["label"] and view["module_label"] and not view["sensitive"]
    assert [(s["role_name"], s["scope"]) for s in view["sources"]] == [
        ("Department Head", "department"),
        ("Line Manager", "reports"),
        ("Employee", "own"),
    ]
    assert view["sources"][0]["limits"][0]["name"] == "Backend"
    assert view["sources"][1]["limits"] == []
    assert rows["tasks.task.assign"]["sources"][0]["role_name"] == "Line Manager"
    assert rows["leave.application.approve"]["reach"] == "department"


def test_access_overview_ignores_inactive_levels_and_shows_the_widest_reach(w: World) -> None:
    wide = make_role("Wide", ("people.employee.view", "organization"))
    narrow = make_role("Narrow", ("people.employee.view", "own"))
    off = make_role("Off", ("hr.profile.view", "organization"))
    off.is_active = False
    off.save()
    for role in (wide, narrow, off):
        give(w.users["carol"], role)
    rows = api(w.users["dan"]).get(f"{V}users/{w.users['carol'].pk}/access-overview").json()
    codes = {r["code"]: r for r in rows["permissions"]}
    assert (
        set(codes) == {"people.employee.view"}
        and codes["people.employee.view"]["reach"] == "organization"
    )


def test_access_overview_explains_what_a_person_may_do_without_a_right(w: World) -> None:
    response = api(w.users["dan"]).get(f"{V}users/{w.users['alice'].pk}/access-overview")
    keys = {i["key"] for i in response.json()["implicit"]}
    assert {"own_requests", "own_payslips", "own_hr", "approves_reports", "notes_reports"} <= keys
    # Dina has no reports and Dan has no employee record
    leaf = api(w.users["dan"]).get(f"{V}users/{w.users['dina'].pk}/access-overview").json()
    assert "approves_reports" not in {i["key"] for i in leaf["implicit"]}
    none = api(w.users["dan"]).get(f"{V}users/{w.users['fay'].pk}/access-overview").json()
    assert none["implicit"] == [] and none["permissions"][0]["code"].startswith(
        ("accounts.", "audit", "modules", "organization", "people", "approvals", "printing", "jobs")
    )


def test_access_overview_is_404_for_a_user_the_viewer_cannot_see_and_needs_the_right(
    w: World,
) -> None:
    client = api(w.users["dan"])
    assert (
        client.get(f"{V}users/00000000-0000-0000-0000-000000000000/access-overview").status_code
        == 404
    )
    assert (
        api(w.users["alice"]).get(f"{V}users/{w.users['bob'].pk}/access-overview").status_code
        == 403
    )
    only_roles = w.users["bob"]
    give(only_roles, make_role("Level viewer", ("accounts.role.view", "organization")))
    # without the right to see user accounts the person is not found
    assert api(only_roles).get(f"{V}users/{w.users['carol'].pk}/access-overview").status_code == 404


# --- the command --------------------------------------------------------------------------------


def run(*args: str) -> str:
    out = io.StringIO()
    call_command("access_templates", *args, stdout=out)
    return out.getvalue()


def test_command_lists_without_changing_anything(w: World) -> None:
    before = Role.objects.count()
    text = run()
    assert "Employee: missing" in text and "HR Manager: missing (needs an Owner)" in text
    assert Role.objects.count() == before


def test_create_missing_makes_the_plain_templates_and_is_idempotent(w: World) -> None:
    existing = make_role("Employee", ("people.employee.view", "own"))
    text = run("--create-missing")
    plain, owner_only = svc.split_templates()
    assert "Employee: exists, left as it is" in text
    assert held(Role.objects.get(pk=existing.pk)) == {("people.employee.view", "own")}
    assert "HR Manager: skipped" in text
    for template in plain:
        assert Role.objects.filter(name=template.name).count() == 1
    assert not Role.objects.filter(name__in=[t.name for t in owner_only]).exists()
    entry = AuditEntry.objects.filter(action="role.create", context__reason="access_templates")
    assert entry.count() == len(plain) - 1  # not the one that already existed
    assert entry.first().actor_type == "system"  # type: ignore[union-attr]
    again = run("--create-missing")
    assert "Created 0, skipped 4" in again
    assert Role.objects.filter(name="Auditor").count() == 1


def test_create_missing_makes_sensitive_ones_only_for_an_owner_and_audits_as_that_owner(
    w: World,
) -> None:
    with pytest.raises(CommandError, match="active Owner"):
        run("--create-missing", "--owner-email", "alice@example.invalid")
    with pytest.raises(CommandError, match="active Owner"):
        run("--create-missing", "--owner-email", "dan@example.invalid")
    owner = make_owner()
    text = run("--create-missing", "--owner-email", owner.email)
    assert "HR Manager: created" in text and "Payroll Officer: created" in text
    entry = AuditEntry.objects.filter(
        action="role.create", entity_id=Role.objects.get(name="Payroll Officer").pk
    ).get()
    assert entry.actor_user_id == owner.pk and entry.severity == "security"
    assert "Created 0, skipped 0" in run("--create-missing", "--owner-email", owner.email)


def test_add_missing_grants_only_adds_never_widens_or_removes_and_is_idempotent(w: World) -> None:
    # An Employee level made by an older release: it lacks the directory right and holds
    # people.employee.view at a narrower scope than nothing else; an extra right is kept.
    level = make_role(
        "Employee",
        ("people.employee.view", "own"),
        ("tasks.task.view", "department"),
    )
    level.grants.filter(permission__code="leave.balance.view").delete()
    text = run("--add-missing-grants")
    after = held(level)
    assert ("people.directory.view", "organization") in after
    assert ("leave.balance.view", "own") in after
    assert ("people.employee.view", "own") in after  # left at its scope
    assert ("tasks.task.view", "department") in after  # a right outside the template is kept
    assert "Employee: added" in text
    entry = AuditEntry.objects.get(
        action="role.update", context__reason="access_templates --add-missing-grants"
    )
    assert entry.actor_type == "system"
    assert "people.directory.view:organization" in entry.context["grants"]["added"]
    assert "Added 0 grants." in run("--add-missing-grants")


def test_add_missing_grants_never_adds_a_sensitive_permission(w: World) -> None:
    template = next(t for t in templates.TEMPLATES if t.name == "HR Officer")
    level = make_role("HR Officer", ("people.employee.view", "organization"))
    text = run("--add-missing-grants")
    sensitive = {
        code
        for code, _ in template.grants
        if Permission.objects.filter(code=code, sensitive=True).exists()
    }
    assert sensitive  # the template does hold sensitive rights
    assert not ({c for c, _ in held(level)} & sensitive)
    assert "HR Officer: not added (sensitive, an Owner adds them)" in text
