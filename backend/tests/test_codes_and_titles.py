"""Automatic employee codes and the shared job-title list (PO, 2026-12-13)."""

import pytest
from rest_framework.test import APIClient

from orgflow.common.errors import ValidationFailed
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from orgflow.modules.people.models import Employee, JobTitle
from orgflow.modules.people.selectors import next_employee_code
from tests.authz_world import World, build_world

pytestmark = pytest.mark.django_db
V = "/api/v1/"


@pytest.fixture
def w() -> World:
    org.create_organization({"name": "Example"})
    return build_world()


def as_user(user: User) -> APIClient:
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(user).access_token}"
    )
    return client


def placement(w: World) -> dict[str, str]:
    return {
        "department_id": str(w.departments["HR"].pk),
        "branch_id": str(w.branches["HQ"].pk),
    }


def test_the_first_code_of_a_new_installation() -> None:
    assert not Employee.objects.exists()
    assert next_employee_code() == "E00001"


def test_next_code_continues_the_sequence_and_keeps_the_width(w: World) -> None:
    for n, e in enumerate(Employee.objects.all()):  # set the world's codes aside (no digits)
        Employee.objects.filter(pk=e.pk).update(employee_code="legacy-" + "abcdefgh"[n])
    for code in ("E00007", "E00009", "E00003", "X12", "legacy"):
        people.create_employee({"employee_code": code, "first_name": code, **placement(w)})
    assert next_employee_code() == "E00010"  # most used prefix, highest number + 1, same width


def test_an_employee_without_a_code_gets_the_next_one(w: World) -> None:
    first = people.create_employee({"first_name": "Auto", **placement(w)})
    second = people.create_employee({"first_name": "Auto two", **placement(w)})
    assert first.employee_code == "E6"  # the world uses E1..E5
    assert second.employee_code == "E7"


def test_a_typed_code_still_wins_and_must_be_unique(w: World) -> None:
    assert (
        people.create_employee(
            {"employee_code": "HR-001", "first_name": "Typed", **placement(w)}
        ).employee_code
        == "HR-001"
    )
    with pytest.raises(ValidationFailed):
        people.create_employee({"employee_code": "hr-001", "first_name": "Again", **placement(w)})


def test_the_code_cannot_be_emptied_when_editing(w: World) -> None:
    with pytest.raises(ValidationFailed):
        people.update_employee(w.employees["alice"].pk, {"employee_code": ""})


def test_api_previews_the_next_code_and_creates_with_it(w: World) -> None:
    client = as_user(w.users["dan"])
    preview = client.get(V + "employees/next-code").json()["code"]
    created = client.post(V + "employees", {"first_name": "Api", **placement(w)}, format="json")
    assert created.status_code == 201, created.content
    assert created.json()["employee_code"] == preview


def test_a_new_job_title_becomes_a_choice_once_and_is_audited(w: World) -> None:
    client = as_user(w.users["dan"])
    for name in ("Payroll Specialist", "payroll specialist"):
        response = client.post(
            V + "employees", {"first_name": name, "job_title": name, **placement(w)}, format="json"
        )
        assert response.status_code == 201
    titles = client.get(V + "job-titles").json()["results"]
    assert titles.count("Payroll Specialist") == 1 and "payroll specialist" not in titles
    assert AuditEntry.objects.filter(action="job_title.create").count() == 1
    assert client.get(V + "job-titles?q=payroll").json()["results"] == ["Payroll Specialist"]
    people.update_employee(w.employees["bob"].pk, {"job_title": "Office Manager"})
    assert JobTitle.objects.filter(name="Office Manager").exists()


def test_job_titles_need_the_view_permission(w: World) -> None:
    assert as_user(w.users["carol"]).get(V + "job-titles").status_code == 403
    assert as_user(w.users["carol"]).get(V + "employees/next-code").status_code == 403
