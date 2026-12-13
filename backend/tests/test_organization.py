"""Organization, departments and branches (P1-D)."""

from typing import Any

import pytest
from django.db import IntegrityError, connection, transaction

from orgflow.common.errors import (
    Conflict,
    DependencyViolation,
    NotFound,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.audit.interface import entries_for
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people

pytestmark = pytest.mark.django_db

SECOND_ORGANIZATION = (
    "INSERT INTO organization_organization (id, created_at, updated_at, singleton, name,"
    " legal_name, email, phone, address, website, country, base_currency, timezone, language,"
    " weekly_off_days) VALUES (gen_random_uuid(), now(), now(), true, 'X', '', '', '', '', '',"
    " '', '', 'UTC', 'en', '[]')"
)


def codes(exc: pytest.ExceptionInfo[ValidationFailed]) -> set[tuple[str, str]]:
    return {(d["field"], d["code"]) for d in exc.value.details}


@pytest.fixture
def organization() -> Any:
    return org.create_organization({"name": "Acme", "timezone": "UTC"})


def test_create_organization_and_settings(organization: Any) -> None:
    updated = org.update_organization(
        {
            "country": "bd",
            "base_currency": "bdt",
            "timezone": "Asia/Dhaka",
            "weekly_off_days": ["saturday", "friday"],
            "email": "info@acme.example",
        }
    )
    assert (updated.country, updated.base_currency, updated.timezone) == ("BD", "BDT", "Asia/Dhaka")
    assert updated.weekly_off_days == ["friday", "saturday"]  # normalized to week order
    assert org.get_organization().pk == organization.pk
    entry = entries_for("organization.organization", organization.pk).first()
    assert entry is not None and entry.action == "organization.update"
    assert entry.changes["timezone"] == {"old": "UTC", "new": "Asia/Dhaka"}


@pytest.mark.parametrize(
    ("data", "field"),
    [
        ({"timezone": "Mars/Base"}, "timezone"),
        ({"country": "BGD"}, "country"),
        ({"base_currency": "TAKA"}, "base_currency"),
        ({"language": "fr"}, "language"),
        ({"weekly_off_days": ["funday"]}, "weekly_off_days"),
        (
            {
                "weekly_off_days": [
                    "monday",
                    "tuesday",
                    "wednesday",
                    "thursday",
                    "friday",
                    "saturday",
                    "sunday",
                ]
            },
            "weekly_off_days",
        ),
        ({"name": ""}, "name"),
        ({"website": "ftp://x"}, "website"),
        ({"tenant_id": "x"}, "tenant_id"),
    ],
)
def test_invalid_organization_settings(organization: Any, data: dict[str, Any], field: str) -> None:
    with pytest.raises(ValidationFailed) as exc:
        org.update_organization(data)
    assert field in {f for f, _ in codes(exc)}


def test_singleton_is_enforced_by_service_and_database(organization: Any) -> None:
    with pytest.raises(Conflict):
        org.create_organization({"name": "Second"})
    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute(SECOND_ORGANIZATION)
    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute("UPDATE organization_organization SET singleton = false")


def test_get_organization_before_setup() -> None:
    with pytest.raises(NotFound):
        org.get_organization()


def test_department_tree_and_sibling_unique_names() -> None:
    root = org.create_department({"name": "Operations", "code": "OPS"})
    child = org.create_department({"name": "Logistics", "parent_id": root.pk})
    other = org.create_department({"name": "Finance"})
    org.create_department({"name": "Logistics", "parent_id": other.pk})  # same name, other parent
    with pytest.raises(ValidationFailed) as exc:
        org.create_department({"name": "logistics", "parent_id": root.pk})
    assert ("name", "DUPLICATE") in codes(exc)
    with pytest.raises(ValidationFailed) as exc:
        org.create_department({"name": "OPERATIONS"})  # roots are siblings too
    assert ("name", "DUPLICATE") in codes(exc)
    with pytest.raises(ValidationFailed) as exc:
        org.create_department({"name": "Other", "code": "ops"})
    assert ("code", "DUPLICATE") in codes(exc)
    assert set(org.subtree_ids(root.pk)) == {root.pk, child.pk}
    assert org.ancestor_ids(child.pk) == [root.pk]


def test_department_cycles_are_rejected_by_service_and_database() -> None:
    a = org.create_department({"name": "A"})
    b = org.create_department({"name": "B", "parent_id": a.pk})
    c = org.create_department({"name": "C", "parent_id": b.pk})
    for target in (a, b, c):
        with pytest.raises(ValidationFailed) as exc:
            org.update_department(a.pk, {"parent_id": target.pk})
        assert ("parent_id", "CYCLE") in codes(exc)
    with (
        pytest.raises(IntegrityError, match="department cycle"),
        transaction.atomic(),
        connection.cursor() as cursor,
    ):
        cursor.execute(
            "UPDATE organization_department SET parent_id = %s WHERE id = %s", [c.pk, a.pk]
        )
    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute("UPDATE organization_department SET parent_id = id WHERE id = %s", [a.pk])


def test_move_department_is_audited() -> None:
    a = org.create_department({"name": "A"})
    b = org.create_department({"name": "B"})
    org.update_department(b.pk, {"parent_id": a.pk})
    entry = entries_for("organization.department", b.pk).first()
    assert entry is not None and entry.changes == {"parent_id": {"old": None, "new": str(a.pk)}}
    assert [e.action for e in entries_for("organization.department", b.pk).order_by("at")] == [
        "department.create",
        "department.update",
    ]


def _placed_employee(code: str, department: Any, branch: Any, **extra: Any) -> Any:
    return people.create_employee(
        {
            "employee_code": code,
            "first_name": code,
            "department_id": department.pk,
            "branch_id": branch.pk,
            **extra,
        }
    )


def test_department_deactivation_rules() -> None:
    parent = org.create_department({"name": "Parent"})
    child = org.create_department({"name": "Child", "parent_id": parent.pk})
    branch = org.create_branch({"name": "HQ"})
    employee = _placed_employee("E1", child, branch)
    with pytest.raises(DependencyViolation, match="sub-departments"):
        org.deactivate_department(parent.pk)
    with pytest.raises(DependencyViolation, match="active employees"):
        org.deactivate_department(child.pk)
    people.transfer_employee(employee.pk, department_id=parent.pk)
    org.deactivate_department(child.pk)
    with pytest.raises(StateInvalid):
        org.update_department(child.pk, {"name": "Renamed"})
    with pytest.raises(ValidationFailed) as exc:
        org.create_department({"name": "Under inactive", "parent_id": child.pk})
    assert ("parent_id", "INACTIVE") in codes(exc)
    assert child.pk not in {d.pk for d in org.departments()}
    assert child.pk in {d.pk for d in org.departments(include_inactive=True)}
    org.create_department({"name": "Child", "parent_id": parent.pk})  # name free again among active
    with pytest.raises(ValidationFailed):
        org.reactivate_department(child.pk)  # would duplicate the active "Child"


def test_reactivation_needs_an_active_parent() -> None:
    parent = org.create_department({"name": "P"})
    child = org.create_department({"name": "C", "parent_id": parent.pk})
    org.deactivate_department(child.pk)
    org.deactivate_department(parent.pk)
    with pytest.raises(StateInvalid, match="parent"):
        org.reactivate_department(child.pk)
    org.reactivate_department(parent.pk)
    assert org.reactivate_department(child.pk).is_active


def test_department_head_must_be_an_active_employee() -> None:
    department = org.create_department({"name": "D"})
    branch = org.create_branch({"name": "B"})
    head = _placed_employee("H1", department, branch)
    assert org.update_department(department.pk, {"head_id": head.pk}).head_id == head.pk
    people.deactivate_employee(head.pk)
    with pytest.raises(ValidationFailed) as exc:
        org.update_department(department.pk, {"head_id": head.pk})
    assert ("head_id", "INACTIVE") in codes(exc)
    with pytest.raises(ValidationFailed):
        org.update_department(department.pk, {"head_id": "00000000-0000-7000-8000-000000000000"})


def test_branch_rules() -> None:
    department = org.create_department({"name": "D"})
    branch = org.create_branch({"name": "Head Office", "code": "HQ", "country": "bd"})
    assert branch.country == "BD"
    with pytest.raises(ValidationFailed) as exc:
        org.create_branch({"name": "head office"})
    assert ("name", "DUPLICATE") in codes(exc)
    employee = _placed_employee("E1", department, branch)
    with pytest.raises(DependencyViolation):
        org.deactivate_branch(branch.pk)
    people.deactivate_employee(employee.pk)
    org.deactivate_branch(branch.pk)
    with pytest.raises(StateInvalid):
        org.deactivate_branch(branch.pk)
    assert (
        org.branch(branch.pk) is None and org.branch(branch.pk, include_inactive=True) is not None
    )
    assert org.reactivate_branch(branch.pk).is_active
    actions = [e.action for e in entries_for("organization.branch", branch.pk).order_by("at")]
    assert actions == ["branch.create", "branch.deactivate", "branch.reactivate"]


def test_unknown_ids_are_not_found() -> None:
    with pytest.raises(NotFound):
        org.update_department("not-a-uuid", {"name": "x"})
    with pytest.raises(NotFound):
        org.deactivate_branch("00000000-0000-7000-8000-000000000000")
