"""Own personal email and phone: ``me/contact``."""

from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.hr import config
from orgflow.modules.hr.models import HrField
from tests.hr_world import HrWorld, V

pytestmark = pytest.mark.django_db
URL = V + "me/contact"


def test_an_employee_reads_and_changes_only_their_own_contact(hw: HrWorld) -> None:
    client = hw.client("dina")
    assert client.get(URL).json() == {"personal_email": "", "personal_phone": ""}
    ok = client.patch(
        URL, {"personal_email": "dina@home.test", "personal_phone": "+8801712345678"}, format="json"
    )
    assert ok.status_code == 200 and ok.json()["personal_email"] == "dina@home.test"
    hw.emp("dina").refresh_from_db()
    assert hw.emp("dina").personal_phone == "+8801712345678"
    other = hw.emp("alice")
    other.refresh_from_db()
    assert other.personal_email == ""


def test_another_employee_cannot_be_targeted_and_other_fields_are_refused(hw: HrWorld) -> None:
    client = hw.client("dina")
    refused = client.patch(
        URL, {"personal_email": "x@y.test", "employee_id": str(hw.emp("alice").pk)}, format="json"
    )
    assert refused.status_code == 400
    refused = client.patch(URL, {"job_title": "Boss"}, format="json")
    assert refused.status_code == 400
    bad = client.patch(URL, {"personal_email": "nope"}, format="json")
    assert bad.status_code == 400


def test_an_account_without_an_employee_gets_no_employee(hw: HrWorld) -> None:
    nobody = User.objects.create(email="nobody@example.invalid")
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(nobody).access_token}"
    )
    for response in (client.get(URL), client.patch(URL, {"personal_email": ""}, format="json")):
        assert response.status_code == 400
        assert response.json()["error"]["details"][0]["code"] == "NO_EMPLOYEE"


def test_the_change_is_audited_without_the_values(hw: HrWorld) -> None:
    hw.client("dina").patch(URL, {"personal_email": "secret@home.test"}, format="json")
    entry = AuditEntry.objects.filter(action="employee.update_own_contact").get()
    assert entry.actor_user_id == hw.user("dina").pk
    assert "secret@home.test" not in str(entry.__dict__)


def test_anonymous_is_refused(hw: HrWorld) -> None:
    assert APIClient().get(URL).status_code == 401


def test_hr_self_service_refuses_a_field_not_marked_editable(hw: HrWorld) -> None:
    config.update_field(HrField.objects.get(key="present_address").pk, {"employee_can_edit": True})
    client = hw.client("dina")
    ok = client.put(V + "hr/me/values", {"values": {"present_address": "1 Road"}}, format="json")
    assert ok.status_code == 200
    denied: Any = client.put(V + "hr/me/values", {"values": {"gender": "female"}}, format="json")
    assert denied.status_code == 400
