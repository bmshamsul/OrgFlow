"""Branch heads, dotted-line managers, hierarchy-based manager suggestions and personal contact
details (PO, 2026-12-14)."""

from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.common.errors import ValidationFailed
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import resolve
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from orgflow.modules.people.selectors import manager_suggestions
from tests.authz_world import World, build_world, give, make_role

pytestmark = pytest.mark.django_db
V = "/api/v1/"
VIEW = "people.employee.view"
PERSONAL = "people.employee.view_personal"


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


def hr_officer(w: World, *extra: tuple[str, str]) -> User:
    """Bob with organization-wide people rights (plus ``extra``)."""
    codes = (VIEW, "people.employee.create", "people.employee.update", "people.employee.deactivate")
    give(w.users["bob"], make_role("HR", *[(c, "organization") for c in codes], *extra))
    return User.objects.get(pk=w.users["bob"].pk)


class Company:
    """Sales at head office (HO) with its head; a Chittagong (CTG) branch with its head."""

    def __init__(self) -> None:
        self.sales = org.create_department({"name": "Sales"})
        self.retail = org.create_department({"name": "Retail sales", "parent_id": self.sales.pk})
        self.management = org.create_department({"name": "Management"})
        self.ho = org.create_branch({"name": "Head Office"})
        self.ctg = org.create_branch({"name": "Chittagong"})
        self.ho_sales_manager = self.person("HO Sales Manager", self.sales, self.ho)
        self.ctg_head = self.person("CTG Branch Head", self.management, self.ctg)
        org.update_department(self.sales.pk, {"head_id": self.ho_sales_manager.pk})
        org.update_branch(self.ctg.pk, {"head_id": self.ctg_head.pk})

    def person(self, name: str, dept: Any, branch: Any, manager: Any = None) -> Any:
        return people.create_employee(
            {
                "first_name": name,
                "department_id": dept.pk,
                "branch_id": branch.pk,
                "manager_id": manager.pk if manager else None,
            }
        )


def picks(found: Any) -> list[tuple[str, str]]:
    return [(p.first_name, reason) for p, reason in found.line]


# --- branch head -------------------------------------------------------------------------------


def test_a_branch_has_a_head_who_must_be_an_active_visible_employee(w: World) -> None:
    admin = as_user(w.users["dan"])
    hq = w.branches["HQ"]
    alice = w.employees["alice"]
    response = admin.patch(f"{V}branches/{hq.pk}", {"head_id": str(alice.pk)}, format="json")
    assert response.status_code == 200, response.content
    assert response.json()["head_id"] == str(alice.pk)
    assert admin.get(f"{V}branches/{hq.pk}").json()["head_id"] == str(alice.pk)
    people.deactivate_employee(w.employees["fin"].pk)
    with pytest.raises(ValidationFailed):
        org.update_branch(hq.pk, {"head_id": w.employees["fin"].pk})
    assert (
        admin.patch(f"{V}branches/{hq.pk}", {"head_id": None}, format="json").json()["head_id"]
        is None
    )


# --- manager suggestions -----------------------------------------------------------------------


def test_a_branch_sales_manager_reports_to_the_branch_head_dotted_line_to_head_office(
    w: World,
) -> None:
    c = Company()
    found = manager_suggestions(department_id=c.sales.pk, branch_id=c.ctg.pk)
    assert picks(found)[:2] == [
        ("CTG Branch Head", "branch_head"),
        ("HO Sales Manager", "department_head"),
    ]
    assert found.recommended == {
        "manager_id": c.ctg_head.pk,
        "dotted_line_manager_id": c.ho_sales_manager.pk,
    }
    assert [p.first_name for p, _ in found.dotted_line] == ["HO Sales Manager"]


def test_a_team_member_reports_to_whom_the_team_reports_with_no_dotted_line(w: World) -> None:
    c = Company()
    lead = c.person("CTG Sales Manager", c.sales, c.ctg, c.ctg_head)
    c.person("Executive one", c.sales, c.ctg, lead)
    c.person("Executive two", c.sales, c.ctg, lead)
    found = manager_suggestions(department_id=c.sales.pk, branch_id=c.ctg.pk)
    assert picks(found)[0] == ("CTG Sales Manager", "team_manager")
    # The branch head also manages someone in the team, and is named as the branch head.
    assert ("CTG Branch Head", "branch_head") in picks(found)
    assert found.recommended == {"manager_id": lead.pk, "dotted_line_manager_id": None}


def test_at_head_office_the_department_head_comes_first(w: World) -> None:
    c = Company()
    found = manager_suggestions(department_id=c.sales.pk, branch_id=c.ho.pk)
    assert picks(found)[0] == ("HO Sales Manager", "department_head_here")
    assert found.recommended == {
        "manager_id": c.ho_sales_manager.pk,
        "dotted_line_manager_id": None,
    }


def test_a_sub_department_without_a_head_climbs_to_the_parent_head(w: World) -> None:
    c = Company()
    found = manager_suggestions(department_id=c.retail.pk, branch_id=c.ho.pk)
    assert picks(found) == [("HO Sales Manager", "parent_department_head")]
    # Line manager outside the sub-department: the parent head is the functional link too, but
    # it is already the line manager, so no second person is suggested.
    assert found.recommended == {
        "manager_id": c.ho_sales_manager.pk,
        "dotted_line_manager_id": None,
    }


def test_suggestions_never_offer_the_employee_or_their_reports(w: World) -> None:
    c = Company()
    found = manager_suggestions(
        department_id=c.sales.pk, branch_id=c.ctg.pk, employee_id=c.ctg_head.pk
    )
    assert "CTG Branch Head" not in [name for name, _ in picks(found)]
    c.person("Reports to head", c.sales, c.ctg, c.ctg_head)
    found = manager_suggestions(
        department_id=c.sales.pk, branch_id=c.ctg.pk, employee_id=c.ctg_head.pk
    )
    assert "Reports to head" not in [name for name, _ in picks(found)]


def test_suggestions_api_is_scoped_and_needs_both_placements(w: World) -> None:
    c = Company()
    url = f"{V}employees/manager-suggestions?department={c.sales.pk}&branch={c.ctg.pk}"
    officer = as_user(hr_officer(w))
    body = officer.get(url).json()
    assert [s["employee"]["full_name"] for s in body["line"]][:2] == [
        "CTG Branch Head",
        "HO Sales Manager",
    ]
    assert body["line"][0]["reason"] == "branch_head"
    assert body["line"][0]["employee"]["branch"]["name"] == "Chittagong"
    assert body["recommended"]["dotted_line_manager_id"] == str(c.ho_sales_manager.pk)
    # Someone who sees only their own department sees nobody from Sales or Management.
    give(w.users["carol"], make_role("Own dept", (VIEW, "department")))
    narrow = as_user(User.objects.get(pk=w.users["carol"].pk)).get(url).json()
    assert narrow == {"line": [], "dotted_line": [], "recommended": None}
    missing = officer.get(f"{V}employees/manager-suggestions?department={c.sales.pk}")
    assert missing.status_code == 400


# --- dotted-line manager -----------------------------------------------------------------------


def test_dotted_line_manager_is_stored_shown_and_cleared_with_its_manager(w: World) -> None:
    c = Company()
    client = as_user(hr_officer(w))
    response = client.post(
        f"{V}employees",
        {
            "first_name": "CTG Sales Manager",
            "department_id": str(c.sales.pk),
            "branch_id": str(c.ctg.pk),
            "manager_id": str(c.ctg_head.pk),
            "dotted_line_manager_id": str(c.ho_sales_manager.pk),
        },
        format="json",
    )
    assert response.status_code == 201, response.content
    created = response.json()
    assert created["manager"]["full_name"] == "CTG Branch Head"
    assert created["dotted_line_manager"]["full_name"] == "HO Sales Manager"
    # The dotted line is cleared when it names the line manager, or when that person leaves.
    same = client.patch(
        f"{V}employees/{created['id']}",
        {"dotted_line_manager_id": str(c.ctg_head.pk)},
        format="json",
    ).json()
    assert same["dotted_line_manager"] is None
    client.patch(
        f"{V}employees/{created['id']}",
        {"dotted_line_manager_id": str(c.ho_sales_manager.pk)},
        format="json",
    )
    people.deactivate_employee(c.ho_sales_manager.pk)
    assert client.get(f"{V}employees/{created['id']}").json()["dotted_line_manager"] is None
    selfish = client.patch(
        f"{V}employees/{created['id']}",
        {"dotted_line_manager_id": created["id"]},
        format="json",
    )
    assert selfish.status_code == 400


def test_a_dotted_line_grants_no_access(w: World) -> None:
    """The "reports" scope follows the line manager only (DR-20)."""
    carol, dina = w.employees["carol"], w.employees["dina"]
    fin = w.employees["fin"]
    people.update_employee(fin.pk, {"dotted_line_manager_id": carol.pk})
    give(w.users["carol"], make_role("Lead", (VIEW, "reports")))
    seen = resolve(User.objects.get(pk=w.users["carol"].pk), VIEW)
    assert seen.contains_employee(dina)  # a line report
    assert not seen.contains_employee(fin)  # only a dotted-line report


# --- personal contact --------------------------------------------------------------------------


def onboard(client: APIClient, w: World) -> dict[str, Any]:
    response = client.post(
        f"{V}employees",
        {
            "first_name": "Rafi",
            "personal_email": "rafi.home@example.invalid",
            "personal_phone": "+880 1712-345678",
            "department_id": str(w.departments["HR"].pk),
            "branch_id": str(w.branches["HQ"].pk),
        },
        format="json",
    )
    assert response.status_code == 201, response.content
    return dict(response.json())


def test_personal_contact_is_entered_at_onboarding_and_private(w: World) -> None:
    holder = as_user(hr_officer(w, (PERSONAL, "organization")))
    created = onboard(holder, w)
    assert created["personal_email"] == "rafi.home@example.invalid"
    assert created["personal_phone"] == "+8801712345678"  # stored in E.164
    assert created["work_email"] == ""
    # A directory reader sees the employee but not the personal details, in detail or lists.
    give(w.users["carol"], make_role("Reader", (VIEW, "organization")))
    reader = as_user(User.objects.get(pk=w.users["carol"].pk))
    detail = reader.get(f"{V}employees/{created['id']}").json()
    assert "personal_email" not in detail and "personal_phone" not in detail
    listed = holder.get(f"{V}employees?q=Rafi").json()["results"][0]
    assert "personal_email" not in listed
    # The administrator manages the installation and is no data viewer.
    admin = as_user(w.users["dan"]).get(f"{V}employees/{created['id']}")
    assert admin.status_code in (200, 403, 404)
    assert "personal_email" not in admin.json()
    # Audit records that the values were set, never the values.
    entry = AuditEntry.objects.filter(action="employee.create", entity_id=created["id"]).get()
    assert "rafi.home" not in str(entry.changes)


def test_the_employee_sees_their_own_personal_contact(w: World) -> None:
    alice = w.employees["alice"]
    people.update_employee(alice.pk, {"personal_phone": "+8801811111111"})
    give(w.users["alice"], make_role("Self", (VIEW, "own")))
    mine = as_user(User.objects.get(pk=w.users["alice"].pk)).get(f"{V}employees/{alice.pk}")
    assert mine.json()["personal_phone"] == "+8801811111111"


def test_personal_contact_changes_need_the_right_to_see_it(w: World) -> None:
    creator = as_user(hr_officer(w))  # may create and update, not view personal details
    created = onboard(creator, w)
    assert "personal_email" not in created  # entered, then not shown back
    refused = creator.patch(
        f"{V}employees/{created['id']}", {"personal_phone": "+8801999999999"}, format="json"
    )
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "FORBIDDEN"
    assert (
        creator.patch(
            f"{V}employees/{created['id']}", {"job_title": "Clerk"}, format="json"
        ).status_code
        == 200
    )
    bad = as_user(User.objects.get(pk=w.users["bob"].pk)).post(
        f"{V}employees",
        {
            "first_name": "Bad",
            "personal_email": "not-an-email",
            "department_id": str(w.departments["HR"].pk),
            "branch_id": str(w.branches["HQ"].pk),
        },
        format="json",
    )
    assert bad.status_code == 400
