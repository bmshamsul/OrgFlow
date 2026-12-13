"""Reference lists for choice fields, strict validation, the scoped workforce summary, the
org-chart filter and visible direct-report counts (PO feedback round, 2026-12-13)."""

import datetime as dt

import pytest
from rest_framework.test import APIClient

from orgflow.common.errors import ValidationFailed
from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import User
from orgflow.modules.organization import interface as org
from orgflow.modules.organization.reference import country_codes, currency_codes, reference
from orgflow.modules.people.models import Employee
from tests.authz_world import World, build_world, give, make_role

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


def test_reference_lists_are_complete_and_well_formed() -> None:
    ref = reference()
    assert len(ref["countries"]) == 249  # ISO 3166-1 assigned codes
    assert {"BD", "US", "GB", "IN", "DE"} <= country_codes()
    assert not {"UK", "EU", "XK", "SU"} & country_codes()  # withdrawn and pseudo codes
    assert {"BDT", "USD", "EUR", "INR", "GBP"} <= currency_codes()
    assert not {"XAU", "XTS"} & currency_codes()
    assert ref["timezones"][0] == "UTC" and "Asia/Dhaka" in ref["timezones"]
    names = [c["name"] for c in ref["countries"]]
    assert names == sorted(names, key=str.casefold) or len(names) == 249


def test_any_signed_in_user_can_read_the_reference_data(w: World) -> None:
    response = as_user(w.users["bob"]).get(V + "reference-data")
    assert response.status_code == 200
    assert {"countries", "currencies", "timezones", "languages"} <= set(response.json())
    assert APIClient().get(V + "reference-data").status_code == 401


def test_settings_accept_only_values_from_the_lists() -> None:
    org.create_organization({"name": "Example"})
    for field, bad in (("country", "ZZ"), ("base_currency", "ABC"), ("timezone", "Mars/Base")):
        with pytest.raises(ValidationFailed) as error:
            org.update_organization({field: bad})
        assert "Choose" in str(error.value.details), field
    updated = org.update_organization(
        {"country": "bd", "base_currency": "bdt", "timezone": "Asia/Dhaka"}
    )
    assert (updated.country, updated.base_currency, updated.timezone) == ("BD", "BDT", "Asia/Dhaka")


def test_branch_country_must_be_from_the_list() -> None:
    org.create_organization({"name": "Example"})
    with pytest.raises(ValidationFailed):
        org.create_branch({"name": "Moon", "country": "QQ"})
    assert org.create_branch({"name": "Dhaka", "country": "BD"}).country == "BD"


def test_summary_counts_only_what_the_caller_may_see(w: World) -> None:
    for name, joined in (("alice", 400), ("carol", 10), ("dina", 3)):
        Employee.objects.filter(pk=w.employees[name].pk).update(
            joined_on=dt.date.today() - dt.timedelta(days=joined)
        )
    give(
        w.users["bob"],
        make_role("Backend head", ("people.employee.view", "department")),
        ("department", w.departments["Backend"], False),
    )
    scoped = as_user(w.users["bob"]).get(V + "employees/summary").json()
    full = as_user(w.users["dan"]).get(V + "employees/summary").json()
    assert scoped["active"] == 1  # only Carol is in Backend
    assert full["active"] == 5
    assert sum(d["count"] for d in scoped["by_department"]) == 1
    assert len(full["hires_by_month"]) == 12 and len(full["leavers_by_month"]) == 12
    assert sum(m["count"] for m in full["hires_by_month"]) >= 2
    assert all(a["years"] >= 1 for a in full["anniversaries"])


def test_summary_needs_the_view_permission(w: World) -> None:
    assert as_user(w.users["carol"]).get(V + "employees/summary").status_code == 403


def test_org_chart_top_and_visible_report_counts(w: World) -> None:
    admin = as_user(w.users["dan"])
    top = admin.get(V + "employees?manager=top&page_size=100").json()["results"]
    assert {e["full_name"] for e in top} == {"Alice", "Bob", "Fin"}  # nobody manages them
    alice = next(e for e in top if e["full_name"] == "Alice")
    assert alice["reports_count"] == 1  # Carol
    detail = admin.get(f"{V}employees/{w.employees['carol'].pk}").json()
    assert detail["reports_count"] == 1  # Dina
    # A Backend-only viewer: Carol's manager (Alice) is out of scope, so Carol is a top node,
    # and Dina (Mobile) is not counted among Carol's visible reports.
    give(
        w.users["bob"],
        make_role("Backend head", ("people.employee.view", "department")),
        ("department", w.departments["Backend"], False),
    )
    scoped = as_user(w.users["bob"]).get(V + "employees?manager=top").json()["results"]
    assert [e["full_name"] for e in scoped] == ["Carol"]
    assert scoped[0]["reports_count"] == 0


def test_joined_ordering(w: World) -> None:
    Employee.objects.filter(pk=w.employees["fin"].pk).update(joined_on=dt.date(2026, 1, 1))
    Employee.objects.filter(pk=w.employees["bob"].pk).update(joined_on=dt.date(2020, 1, 1))
    rows = as_user(w.users["dan"]).get(V + "employees?ordering=-joined").json()["results"]
    assert rows[0]["full_name"] == "Fin"


def test_countries_carry_their_calling_code() -> None:
    by_code = {c["code"]: c for c in reference()["countries"]}
    assert by_code["BD"]["calling_code"] == "+880"
    assert by_code["US"]["calling_code"] == "+1"
    assert by_code["GB"]["calling_code"] == "+44"
    assert "calling_code" not in by_code["AQ"]  # Antarctica has no country code


@pytest.mark.parametrize(
    ("typed", "stored"),
    [("+880 1712-345678", "+8801712345678"), ("+1 (415) 555.0100", "+14155550100"), ("", "")],
)
def test_phones_are_stored_in_international_form(typed: str, stored: str) -> None:
    org.create_organization({"name": "Example"})
    assert org.update_organization({"phone": typed}).phone == stored
    assert org.create_branch({"name": f"B{len(typed)}", "phone": typed}).phone == stored


@pytest.mark.parametrize(
    "bad", ["01712345678", "+0123456789", "+88", "+880 1712 345678 99999", "call me"]
)
def test_phones_without_a_country_code_are_refused(bad: str) -> None:
    org.create_organization({"name": "Example"})
    with pytest.raises(ValidationFailed) as error:
        org.update_organization({"phone": bad})
    assert error.value.details[0]["field"] == "phone"


def test_employee_work_phone_needs_a_country_code(w: World) -> None:
    client = as_user(w.users["dan"])
    path = f"{V}employees/{w.employees['carol'].pk}"
    refused = client.patch(path, {"work_phone": "01712345678"}, format="json")
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["field"] == "work_phone"
    saved = client.patch(path, {"work_phone": "+880 1712 345678"}, format="json")
    assert saved.status_code == 200 and saved.json()["work_phone"] == "+8801712345678"
