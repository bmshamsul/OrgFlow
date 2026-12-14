"""Profile values over HTTP: visibility, private data, self-service, required fields, the
onboarding dry run, audit masking, completeness and query counts."""

from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.hr import config
from orgflow.modules.hr.models import HrField, HrFieldValue
from tests.hr_world import HrWorld, V

pytestmark = pytest.mark.django_db
VIEW = ("hr.profile.view", "organization")
UPDATE = ("hr.profile.update", "organization")
PRIVATE_VIEW = ("hr.private.view", "organization")
PRIVATE_UPDATE = ("hr.private.update", "organization")


def profile(hw: HrWorld, who: str, target: str) -> Any:
    return hw.client(who).get(f"{V}hr/employees/{hw.emp(target).pk}/profile")


def fields_of(response: Any) -> dict[str, dict[str, Any]]:
    return {f["key"]: f for s in response.json()["sections"] for f in s["fields"]}


def save(hw: HrWorld, who: str, target: str, values: dict[str, Any], **extra: Any) -> Any:
    return hw.client(who).put(
        f"{V}hr/employees/{hw.emp(target).pk}/values", {"values": values, **extra}, format="json"
    )


def codes(response: Any) -> dict[str, str]:
    return {d["field"]: d["code"] for d in response.json()["error"]["details"]}


def test_a_profile_shows_non_private_values_and_hides_private_ones(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE, PRIVATE_VIEW, PRIVATE_UPDATE)
    hw.grant("alice", VIEW)
    assert (
        save(hw, "bob", "dina", {"gender": "female", "date_of_birth": "1990-05-01"}).status_code
        == 200
    )
    seen = fields_of(profile(hw, "alice", "dina"))
    assert seen["gender"]["value"] == "female"
    assert "date_of_birth" not in seen and "national_id" not in seen  # private: not even listed
    full = fields_of(profile(hw, "bob", "dina"))
    assert full["date_of_birth"]["value"] == "1990-05-01" and full["date_of_birth"]["private"]


def test_without_the_view_permission_the_profile_is_forbidden_or_absent(hw: HrWorld) -> None:
    assert profile(hw, "alice", "dina").status_code == 403
    hw.grant("alice", ("hr.profile.view", "reports"))
    assert profile(hw, "alice", "dina").status_code == 200  # Dina reports to Alice, indirectly
    assert profile(hw, "alice", "fin").status_code == 404  # outside the scope


def test_private_values_need_the_private_permissions_to_change(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    denied = save(hw, "bob", "dina", {"national_id": "123"})
    assert denied.status_code == 400 and codes(denied) == {"values.national_id": "FORBIDDEN"}
    hw.grant("bob", PRIVATE_UPDATE)  # update alone is not enough: the caller must see it too
    assert save(hw, "bob", "dina", {"national_id": "123"}).status_code == 400
    hw.grant("bob", PRIVATE_VIEW)
    assert save(hw, "bob", "dina", {"national_id": "123"}).status_code == 200


def test_every_hr_value_is_audited_masked(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE, PRIVATE_VIEW, PRIVATE_UPDATE)
    save(
        hw,
        "bob",
        "dina",
        {"national_id": "SECRET-999", "gender": "male", "date_of_birth": "1991-01-02"},
    )
    entry = AuditEntry.objects.get(action="hr_profile.update")
    assert entry.changes["national_id"] == {"old": "***", "new": "***", "masked": True}
    assert entry.changes["date_of_birth"]["masked"] is True
    assert entry.changes["gender"] == {"old": "***", "new": "***", "masked": True}
    assert set(entry.changes) == {"national_id", "gender", "date_of_birth"}
    assert "SECRET-999" not in str(entry.changes) and "1991" not in str(entry.changes)
    assert "male" not in str(entry.changes)
    assert entry.actor_user_id == hw.user("bob").pk


def test_a_batch_is_all_or_nothing(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    response = save(hw, "bob", "dina", {"gender": "male", "marital_status": "nope"})
    assert response.status_code == 400
    assert codes(response) == {"values.marital_status": "INVALID_CHOICE"}
    assert not HrFieldValue.objects.exists()
    assert codes(save(hw, "bob", "dina", {"ghost": 1})) == {"values.ghost": "UNKNOWN_FIELD"}


def test_clearing_and_unchanged_values_write_no_audit(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    save(hw, "bob", "dina", {"gender": "male"})
    count = AuditEntry.objects.filter(action="hr_profile.update").count()
    save(hw, "bob", "dina", {"gender": "male"})  # same value
    assert AuditEntry.objects.filter(action="hr_profile.update").count() == count
    save(hw, "bob", "dina", {"gender": None})
    assert fields_of(profile(hw, "bob", "dina"))["gender"]["value"] is None


def test_required_fields_block_the_save_of_their_section_only(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    config.update_field(HrField.objects.get(key="nationality").pk, {"required": True})
    # A required field in the Personal section: saving any Personal field needs it.
    response = save(hw, "bob", "dina", {"gender": "male"})
    assert codes(response) == {"values.nationality": "REQUIRED"}
    assert save(hw, "bob", "dina", {"gender": "male", "nationality": "BD"}).status_code == 200
    # The Employment section is untouched by it.
    assert save(hw, "bob", "carol", {"employment_type": "permanent"}).status_code == 200
    # Clearing a required field is refused.
    assert codes(save(hw, "bob", "dina", {"nationality": None})) == {
        "values.nationality": "REQUIRED"
    }


def test_a_new_required_field_does_not_break_existing_employees(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    save(hw, "bob", "dina", {"gender": "male"})
    config.update_field(HrField.objects.get(key="nationality").pk, {"required": True})
    summary = profile(hw, "bob", "dina").json()["completeness"]
    assert summary == {"required": 1, "filled": 0, "missing": ["nationality"], "complete": False}
    # Other employees keep working: unrelated sections can still be saved.
    assert save(hw, "bob", "dina", {"employment_type": "contract"}).status_code == 200
    assert save(hw, "bob", "dina", {"nationality": "BD"}).status_code == 200
    assert profile(hw, "bob", "dina").json()["completeness"]["complete"] is True


def test_completeness_counts_only_fields_the_viewer_may_see(hw: HrWorld) -> None:
    hw.grant("alice", VIEW)
    hw.grant("bob", VIEW, PRIVATE_VIEW)
    config.update_field(HrField.objects.get(key="national_id").pk, {"required": True})
    assert profile(hw, "alice", "dina").json()["completeness"]["required"] == 0
    assert profile(hw, "bob", "dina").json()["completeness"]["missing"] == ["national_id"]


def test_onboarding_fields_are_listed_for_those_who_may_fill_them(hw: HrWorld) -> None:
    hw.grant("bob", UPDATE)
    keys = {
        f["key"] for f in hw.client("bob").get(f"{V}hr/fields?onboarding=true").json()["fields"]
    }
    assert "gender" in keys and "date_of_birth" not in keys  # private needs private update + view
    hw.grant("bob", PRIVATE_UPDATE, PRIVATE_VIEW)
    keys = {
        f["key"] for f in hw.client("bob").get(f"{V}hr/fields?onboarding=true").json()["fields"]
    }
    assert {"gender", "date_of_birth", "employment_type"} <= keys
    assert hw.client("dina").get(f"{V}hr/fields?onboarding=true").json()["fields"] == []


def test_the_dry_run_checks_required_onboarding_values_without_saving(hw: HrWorld) -> None:
    hw.grant("bob", UPDATE)
    config.update_field(HrField.objects.get(key="gender").pk, {"required": True})
    client = hw.client("bob")
    missing = client.post(f"{V}hr/values/validate", {"values": {}}, format="json")
    assert missing.status_code == 400 and codes(missing) == {"values.gender": "REQUIRED"}
    bad = client.post(f"{V}hr/values/validate", {"values": {"gender": "x"}}, format="json")
    assert codes(bad) == {"values.gender": "INVALID_CHOICE"}
    assert client.post(
        f"{V}hr/values/validate", {"values": {"gender": "male"}}, format="json"
    ).json() == {"ok": True}
    assert not HrFieldValue.objects.exists()


def test_the_onboarding_save_requires_the_onboarding_fields(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    config.update_field(HrField.objects.get(key="gender").pk, {"required": True})
    response = save(hw, "bob", "dina", {"employment_type": "permanent"}, onboarding=True)
    assert codes(response) == {"values.gender": "REQUIRED"}
    done = save(hw, "bob", "dina", {"gender": "male"}, onboarding=True)
    assert done.status_code == 200


def test_an_employee_edits_only_the_fields_marked_for_self_service(hw: HrWorld) -> None:
    config.update_field(HrField.objects.get(key="present_address").pk, {"employee_can_edit": True})
    config.update_field(HrField.objects.get(key="national_id").pk, {"employee_can_edit": True})
    client = hw.client("dina")  # no HR permission at all
    mine = client.get(f"{V}hr/me/profile").json()
    assert mine["employee"]["id"] == str(hw.emp("dina").pk) and mine["can_edit"]
    keys = {f["key"]: f for s in mine["sections"] for f in s["fields"]}
    assert keys["present_address"]["editable"] and not keys["gender"]["editable"]
    assert "national_id" in keys  # her own private data is hers to see
    ok = client.put(
        f"{V}hr/me/values",
        {"values": {"present_address": "1 Road", "national_id": "N1"}},
        format="json",
    )
    assert ok.status_code == 200
    denied = client.put(f"{V}hr/me/values", {"values": {"gender": "female"}}, format="json")
    assert denied.status_code == 400 and codes(denied) == {"values.gender": "FORBIDDEN"}
    assert (
        HrFieldValue.objects.get(field__key="present_address").updated_by_id == hw.user("dina").pk
    )
    # Others cannot read her private value without the permission.
    hw.grant("alice", VIEW)
    assert "national_id" not in fields_of(profile(hw, "alice", "dina"))


def test_the_own_profile_route_works_without_an_employee_and_refuses_writes(hw: HrWorld) -> None:
    from orgflow.modules.accounts.models import User

    nobody = User.objects.create(email="nobody@example.invalid")
    from rest_framework.test import APIClient

    from orgflow.modules.accounts import sessions

    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(nobody).access_token}"
    )
    assert client.get(f"{V}hr/me/profile").json()["employee"] is None
    assert client.put(f"{V}hr/me/values", {"values": {}}, format="json").status_code == 400


def test_a_retired_option_value_is_still_shown(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    save(hw, "bob", "dina", {"marital_status": "widowed"})
    field = HrField.objects.get(key="marital_status")
    options = [dict(o, retired=o["value"] == "widowed") for o in field.options]
    config.update_field(field.pk, {"options": options})
    shown = fields_of(profile(hw, "bob", "dina"))["marital_status"]
    assert shown["value"] == "widowed"
    assert {o["value"]: o["retired"] for o in shown["options"]}["widowed"] is True
    # Saving the unchanged value again is allowed; picking it for someone else is not.
    assert save(hw, "bob", "dina", {"marital_status": "widowed"}).status_code == 200
    assert save(hw, "bob", "carol", {"marital_status": "widowed"}).status_code == 400


def test_inactive_fields_are_hidden_but_their_values_kept(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE)
    save(hw, "bob", "dina", {"gender": "male"})
    config.update_field(HrField.objects.get(key="gender").pk, {"is_active": False})
    assert "gender" not in fields_of(profile(hw, "bob", "dina"))
    assert codes(save(hw, "bob", "dina", {"gender": "female"})) == {
        "values.gender": "UNKNOWN_FIELD"
    }
    assert HrFieldValue.objects.filter(field__key="gender").count() == 1


def test_inactive_employees_cannot_be_changed(hw: HrWorld) -> None:
    from orgflow.modules.people import interface as people

    hw.grant("bob", VIEW, UPDATE)
    people.deactivate_employee(hw.emp("fin").pk)
    assert save(hw, "bob", "fin", {"gender": "male"}).status_code == 409


def test_the_profile_query_count_does_not_grow_with_the_fields(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE, PRIVATE_VIEW)
    save(hw, "bob", "dina", {"gender": "male"})
    client = hw.client("bob")
    url = f"{V}hr/employees/{hw.emp('dina').pk}/profile"
    client.get(url)

    def count() -> int:
        with CaptureQueriesContext(connection) as queries:
            assert client.get(url).status_code == 200
        return len(queries)

    before = count()
    section = config.create_section({"name": "More"})
    for index in range(15):
        config.create_field(
            {"label": f"Extra {index}", "field_type": "text", "section_id": str(section.pk)}
        )
    assert count() == before


def test_the_field_list_shows_inactive_ones_to_managers_only(hw: HrWorld) -> None:
    config.update_field(HrField.objects.get(key="gender").pk, {"is_active": False})
    plain = hw.client("dina").get(f"{V}hr/fields?include_inactive=true").json()
    assert "gender" not in {f["key"] for f in plain["fields"]}
    hw.grant("bob", ("hr.field.manage", "organization"))
    managed = hw.client("bob").get(f"{V}hr/fields?include_inactive=true").json()
    assert "gender" in {f["key"] for f in managed["fields"]}
    assert managed["sections"]
