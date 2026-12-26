"""HR with the module off, the Administrator baseline, permission metadata and the demo data."""

from pathlib import Path
from typing import Any

import pytest
from django.core.management import call_command

from orgflow.common.errors import FeatureDisabled, ModuleDisabled
from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE, ORGANIZATION_ONLY
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.hr import config, documents, history, onboarding, values
from orgflow.modules.hr.models import HrDocumentType, HrFieldValue, OnboardingTemplate
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from tests.hr_world import HrWorld, V

pytestmark = pytest.mark.django_db
HR_CODES = [p.code for p in current().registry.get("hr").permissions]


def test_every_service_refuses_when_hr_is_off(hw: HrWorld) -> None:
    module_services.set_module("hr", False, actor=SYSTEM_ACTOR)
    dina = hw.emp("dina").pk
    calls: list[Any] = [
        lambda: config.create_section({"name": "X"}),
        lambda: config.create_field({"label": "X"}),
        lambda: config.create_document_type({"name": "X"}),
        lambda: values.set_values(dina, {}, rights=values.Rights(update=True)),
        lambda: values.validate_values({}, rights=values.Rights(update=True)),
        lambda: documents.add_document(dina, {}, user=None, may_use_private=True),
        lambda: history.add_entry(dina, {"text": "x"}),
        lambda: onboarding.create_template({"name": "X", "tasks": []}),
        lambda: onboarding.start_checklist(dina, "x"),
    ]
    for call in calls:
        with pytest.raises(ModuleDisabled):
            call()


def test_a_feature_switch_blocks_only_its_part(hw: HrWorld) -> None:
    module_services.set_feature("hr.onboarding", False, actor=SYSTEM_ACTOR)
    with pytest.raises(FeatureDisabled):
        onboarding.create_template({"name": "X", "tasks": []})
    assert config.create_section({"name": "Still works"})


def test_the_api_is_closed_when_hr_is_off_even_for_a_full_permission_holder(hw: HrWorld) -> None:
    hw.grant("bob", *((code, "organization") for code in HR_CODES))
    dina = hw.emp("dina").pk
    module_services.set_module("hr", False, actor=SYSTEM_ACTOR)
    client = hw.client("bob")
    for url in (
        f"{V}hr/fields",
        f"{V}hr/employees/{dina}/profile",
        f"{V}hr/employees/{dina}/history",
        f"{V}hr/employees/{dina}/documents",
        f"{V}hr/employees/{dina}/onboarding",
        f"{V}hr/me/profile",
        f"{V}hr/me/onboarding/tasks",
    ):
        response = client.get(url)
        assert response.status_code == 403 and response.json()["error"]["code"] == "MODULE_DISABLED"
    assert resolve(hw.user("bob"), "hr.profile.view").empty  # the module gate comes first


def test_the_administrator_holds_no_hr_permission(hw: HrWorld) -> None:
    assert not set(HR_CODES) & set(ADMINISTRATOR_BASELINE)
    dan = hw.user("dan")
    assert all(resolve(dan, code).empty for code in HR_CODES)
    response = hw.client("dan").get(f"{V}hr/employees/{hw.emp('dina').pk}/profile")
    assert response.status_code == 403
    # The Administrator may still read the field definitions (they hold no personal data) but
    # cannot change them, and sees no private field.
    assert hw.client("dan").get(f"{V}hr/fields").status_code == 200
    assert hw.client("dan").post(f"{V}hr/fields", {}, format="json").status_code == 403


def test_the_permission_metadata_is_as_designed(hw: HrWorld) -> None:
    permissions = {p.code: p for p in current().registry.get("hr").permissions}
    assert {c for c, p in permissions.items() if p.sensitive} == {
        "hr.private.view",
        "hr.private.update",
        "hr.document_private.view",
        "hr.field.manage",
        "hr.document.manage",  # permission audit F4: Owner-only to give
        "hr.note.manage",
    }
    assert all(p.category == "business" for p in permissions.values())
    assert "hr.field.manage" in ORGANIZATION_ONLY
    assert set(permissions) == {
        "hr.profile.view",
        "hr.profile.update",
        "hr.private.view",
        "hr.private.update",
        "hr.field.manage",
        "hr.document.view",
        "hr.document.manage",
        "hr.document_private.view",
        "hr.equipment.view",
        "hr.equipment.manage",
        "hr.note.manage",
        "hr.history.view",
        "hr.history.manage",
        "hr.onboarding.view",
        "hr.onboarding.manage",
        "hr.exit.manage",
    }


def test_hr_depends_on_people_and_consumes_the_platform_services() -> None:
    manifest = current().registry.get("hr")
    assert manifest.requires == ("people",) and manifest.available
    assert set(manifest.consumes) == {"files", "notifications", "audit", "jobs"}
    assert set(manifest.consumes["files"]) == {
        "hr.document",
        "hr.request_document",
        "hr.field_file",
        "hr.onboarding_evidence",
    }
    assert [f.key for f in manifest.features] == [
        "profiles",
        "documents",
        "history",
        "onboarding",
        "exits",
    ]


def test_the_demo_company_gets_hr_access_levels_and_data(tmp_path: Path) -> None:
    from orgflow.modules.accounts.models import Role

    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    module_services.set_module("hr", True, actor=SYSTEM_ACTOR)

    def can(email: str, code: str) -> bool:
        return not resolve(User.objects.get(email=email), code).empty

    assert {t.name for t in HrDocumentType.objects.all()} == {
        "National ID copy",
        "Educational certificate",
        "Certificate",
        "Contract",
        "Signed employment contract",
    }
    assert {t.name for t in HrDocumentType.objects.filter(required=True)} == {
        "National ID copy",
        "Educational certificate",
    }
    from orgflow.modules.hr.models import EmployeeEquipment, OnboardingTaskTemplate, ProfileRequest

    asked = ProfileRequest.objects.get()  # the demo request: HR Manager to the service engineer
    assert asked.employee_id == User.objects.get(email="service.engineer@zoje.test").employee_id
    assert asked.requested_by_id == User.objects.get(email="hr.head@zoje.test").pk
    assert asked.closed_at is None
    assert OnboardingTaskTemplate.objects.get(title="Complete your profile").kind == "profile"
    private = {t.name: (t.private, t.requires_expiry) for t in HrDocumentType.objects.all()}
    assert private["Contract"] == (True, True) and private["Certificate"] == (False, False)
    template = OnboardingTemplate.objects.get(is_default=True)
    assert template.tasks.count() == 7 and HrFieldValue.objects.exists()
    roles = {
        r.name: {g.permission.code: g.scope for g in r.grants.all()} for r in Role.objects.all()
    }
    assert set(HR_CODES) <= set(roles["HR Manager"])
    assert "hr.private.view" not in roles["HR Officer"]
    assert "hr.document_private.view" not in roles["HR Officer"]
    assert {"hr.document.manage", "hr.onboarding.manage"} <= set(roles["HR Officer"])
    assert {"hr.equipment.view", "hr.equipment.manage"} <= set(roles["HR Officer"])
    assert {"hr.equipment.view", "hr.equipment.manage"} <= set(roles["HR Manager"])
    assert "hr.note.manage" in roles["HR Officer"] and "hr.note.manage" in roles["HR Manager"]
    assert "hr.note.manage" not in roles["Employee"]
    assert "hr.equipment.view" not in roles["Employee"]
    assert not can("admin@zoje.test", "hr.equipment.view")
    laptop = EmployeeEquipment.objects.get()  # the demo laptop of the head of sales
    assert laptop.serial_or_tag == "DL5440-ZJ-0091" and laptop.returned_on is None
    kinds = dict(template.tasks.values_list("title", "kind"))
    assert (
        kinds["Prepare a laptop"] == "equipment"
        and kinds["Create the sign-in account"] == "account"
    )
    assert kinds["Collect the signed contract"] == "document"
    for level, scope in (("Department Head", "department"), ("Branch Manager", "branch")):
        assert roles[level]["hr.profile.view"] == scope and roles[level]["hr.history.view"] == scope
        assert "hr.profile.update" not in roles[level]
    assert roles["Employee"]["hr.profile.view"] == "own"
    assert can("hr.head@zoje.test", "hr.private.view")
    assert can("hr.officer@zoje.test", "hr.onboarding.manage")
    assert not can("hr.officer@zoje.test", "hr.private.view")
    assert can("ctg.sales@zoje.test", "hr.profile.view")  # own record only
    assert not can("ctg.sales@zoje.test", "hr.profile.update")
    assert not can("admin@zoje.test", "hr.profile.view")  # the Administrator sees no HR data
    with pytest.raises(Exception, match="already exists"):
        call_command("seed_demo_hr")
