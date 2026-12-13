"""Employee directory domain (P1-D): codes, placement, managers, hierarchy and deactivation."""

from typing import Any

import pytest
from django.core.management import CommandError, call_command
from django.db import IntegrityError, connection, transaction

from orgflow.common.errors import DependencyViolation, StateInvalid, ValidationFailed
from orgflow.modules.audit.interface import entries_for
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people

pytestmark = pytest.mark.django_db


def codes(exc: pytest.ExceptionInfo[ValidationFailed]) -> set[tuple[str, str]]:
    return {(d["field"], d["code"]) for d in exc.value.details}


@pytest.fixture
def place() -> dict[str, Any]:
    return {
        "department": org.create_department({"name": "D"}),
        "branch": org.create_branch({"name": "B"}),
    }


def make(place: dict[str, Any], code: str, manager: Any = None, **extra: Any) -> Any:
    return people.create_employee(
        {
            "employee_code": code,
            "first_name": f"First {code}",
            "department_id": place["department"].pk,
            "branch_id": place["branch"].pk,
            "manager_id": manager.pk if manager else None,
            **extra,
        }
    )


def test_create_employee_and_audit(place: dict[str, Any]) -> None:
    employee = make(
        place, "E001", last_name="Rahman", work_email="e1@example.invalid", joined_on="2026-01-05"
    )
    assert employee.full_name == "First E001 Rahman" and str(employee.joined_on) == "2026-01-05"
    entry = entries_for("people.employee", employee.pk).get()
    assert entry.action == "employee.create" and entry.module == "people"
    assert entry.changes["employee_code"] == {"old": None, "new": "E001"}


def test_employee_code_is_unique_case_insensitively(place: dict[str, Any]) -> None:
    make(place, "E001")
    with pytest.raises(ValidationFailed) as exc:
        make(place, "e001")
    assert ("employee_code", "DUPLICATE") in codes(exc)


@pytest.mark.parametrize(
    ("data", "field", "code"),
    [
        # An empty code on create now means "assign the next one" (PO, 2026-12-13); see
        # tests/test_codes_and_titles.py. Emptying it on edit is still refused there.
        ({"employee_code": "bad code!"}, "employee_code", "INVALID"),
        ({"first_name": ""}, "first_name", "REQUIRED"),
        ({"work_email": "nope"}, "work_email", "INVALID"),
        ({"joined_on": "05/01/2026"}, "joined_on", "INVALID"),
        ({"first_name": "x" * 101}, "first_name", "MAX_LENGTH"),
    ],
)
def test_profile_validation(
    place: dict[str, Any], data: dict[str, Any], field: str, code: str
) -> None:
    with pytest.raises(ValidationFailed) as exc:
        make(
            place, "E001", **{k: v for k, v in data.items() if k != "employee_code"}
        ) if "employee_code" not in data else people.create_employee(
            {
                "first_name": "A",
                "department_id": place["department"].pk,
                "branch_id": place["branch"].pk,
                **data,
            }
        )
    assert (field, code) in codes(exc)


def test_active_employee_needs_active_department_and_branch(place: dict[str, Any]) -> None:
    with pytest.raises(ValidationFailed) as exc:
        people.create_employee({"employee_code": "E1", "first_name": "A"})
    assert {("department_id", "REQUIRED"), ("branch_id", "REQUIRED")} <= codes(exc)
    other = org.create_department({"name": "Closed"})
    org.deactivate_department(other.pk)
    with pytest.raises(ValidationFailed) as exc:
        people.create_employee(
            {
                "employee_code": "E1",
                "first_name": "A",
                "department_id": other.pk,
                "branch_id": place["branch"].pk,
            }
        )
    assert ("department_id", "NOT_FOUND") in codes(exc)
    employee = make(place, "E2")
    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute(
            "UPDATE people_employee SET department_id = NULL WHERE id = %s", [employee.pk]
        )


def test_manager_cycles_are_rejected_by_service_and_database(place: dict[str, Any]) -> None:
    top = make(place, "T")
    middle = make(place, "M", manager=top)
    low = make(place, "L", manager=middle)
    for candidate in (top, middle, low):
        with pytest.raises(ValidationFailed) as exc:
            people.update_employee(top.pk, {"manager_id": candidate.pk})
        assert ("manager_id", "CYCLE") in codes(exc)
    with (
        pytest.raises(IntegrityError, match="reporting cycle"),
        transaction.atomic(),
        connection.cursor() as cursor,
    ):
        cursor.execute("UPDATE people_employee SET manager_id = %s WHERE id = %s", [low.pk, top.pk])
    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute("UPDATE people_employee SET manager_id = id WHERE id = %s", [top.pk])


def test_manager_must_be_active(place: dict[str, Any]) -> None:
    gone = make(place, "G")
    people.deactivate_employee(gone.pk)
    with pytest.raises(ValidationFailed) as exc:
        make(place, "N", manager=gone)
    assert ("manager_id", "INACTIVE") in codes(exc)


def test_transfer_changes_placement_and_audits_before_and_after(place: dict[str, Any]) -> None:
    employee = make(place, "E1")
    new_department = org.create_department({"name": "New"})
    new_branch = org.create_branch({"name": "North"})
    people.transfer_employee(employee.pk, department_id=new_department.pk, branch_id=new_branch.pk)
    employee.refresh_from_db()
    assert (employee.department_id, employee.branch_id) == (new_department.pk, new_branch.pk)
    entry = entries_for("people.employee", employee.pk).filter(action="employee.transfer").get()
    assert entry.changes == {
        "branch_id": {"old": str(place["branch"].pk), "new": str(new_branch.pk)},
        "department_id": {"old": str(place["department"].pk), "new": str(new_department.pk)},
    }
    with pytest.raises(ValidationFailed):
        people.transfer_employee(employee.pk, department_id=new_department.pk)  # no change
    with pytest.raises(ValidationFailed):
        people.transfer_employee(employee.pk)
    with pytest.raises(ValidationFailed):
        people.update_employee(
            employee.pk, {"department_id": place["department"].pk}
        )  # only via transfer


def test_deactivation_with_active_reports_needs_a_replacement(place: dict[str, Any]) -> None:
    boss = make(place, "B")
    lead = make(place, "L", manager=boss)
    r1, r2 = make(place, "R1", manager=lead), make(place, "R2", manager=lead)
    with pytest.raises(DependencyViolation) as exc:
        people.deactivate_employee(lead.pk)
    assert exc.value.details[0]["field"] == "replacement_manager_id"
    with pytest.raises(ValidationFailed):
        people.deactivate_employee(lead.pk, replacement_manager_id=lead.pk)
    with pytest.raises(ValidationFailed) as cyc:
        people.deactivate_employee(lead.pk, replacement_manager_id=r1.pk)  # r1 cannot manage itself
    assert ("manager_id", "CYCLE") in codes(cyc)
    people.deactivate_employee(lead.pk, replacement_manager_id=boss.pk, left_on=None)
    for report in (r1, r2):
        report.refresh_from_db()
        assert report.manager_id == boss.pk
        entry = entries_for("people.employee", report.pk).filter(action="employee.update").get()
        assert entry.context["reason"] == "manager_deactivated"
    lead.refresh_from_db()
    assert lead.status == "inactive"
    with pytest.raises(StateInvalid):
        people.deactivate_employee(lead.pk)
    with pytest.raises(StateInvalid):
        people.update_employee(lead.pk, {"job_title": "x"})


def test_reactivation_clears_an_inactive_manager(place: dict[str, Any]) -> None:
    boss = make(place, "B")
    worker = make(place, "W", manager=boss)
    people.deactivate_employee(worker.pk)
    people.deactivate_employee(boss.pk)
    reactivated = people.reactivate_employee(worker.pk)
    assert reactivated.status == "active" and reactivated.manager_id is None
    with pytest.raises(StateInvalid):
        people.reactivate_employee(worker.pk)


def test_selectors_exclude_inactive_unless_asked(place: dict[str, Any]) -> None:
    keep, gone = make(place, "K"), make(place, "G")
    people.deactivate_employee(gone.pk)
    assert [e.pk for e in people.employees()] == [keep.pk]
    assert {e.pk for e in people.employees(include_inactive=True)} == {keep.pk, gone.pk}
    assert (
        people.employee(gone.pk) is None
        and people.employee(gone.pk, include_inactive=True) is not None
    )
    assert people.employee("not-a-uuid") is None


def test_directory_filters_and_search(place: dict[str, Any]) -> None:
    sub = org.create_department({"name": "Sub", "parent_id": place["department"].pk})
    north = org.create_branch({"name": "North"})
    a = make(place, "A1", last_name="Rahman", job_title="Analyst")
    b = people.create_employee(
        {
            "employee_code": "B1",
            "first_name": "Nadia",
            "department_id": sub.pk,
            "branch_id": north.pk,
        }
    )
    assert [e.pk for e in people.employees(q="rahman")] == [a.pk]
    assert [e.pk for e in people.employees(q="nadia b1")] == [b.pk]
    assert [e.pk for e in people.employees(department_id=place["department"].pk)] == [a.pk]
    assert {
        e.pk
        for e in people.employees(
            department_id=place["department"].pk, include_sub_departments=True
        )
    } == {a.pk, b.pk}
    assert [e.pk for e in people.employees(branch_id=north.pk)] == [b.pk]


@pytest.fixture
def seeded() -> list[Any]:
    call_command("seed_demo_data", "--employees", "500", stdout=open("/dev/null", "w"))  # noqa: SIM115
    return list(people.employees().order_by("employee_code"))


def test_seeded_organization(seeded: list[Any]) -> None:
    assert len(seeded) == 500
    assert org.get_organization().weekly_off_days == ["saturday", "sunday"]
    assert len(list(org.departments())) == 14 and len(list(org.branches())) == 4
    with pytest.raises(CommandError, match="already has employees"):
        call_command("seed_demo_data")


def test_hierarchy_queries_on_500_employees(
    seeded: list[Any], django_assert_num_queries: Any
) -> None:
    top = seeded[0]
    with django_assert_num_queries(1):
        everyone = people.reports_of(top.pk)
    assert len(everyone) == 499 and top.pk not in everyone
    with django_assert_num_queries(1):
        direct = people.reports_of(top.pk, transitive=False)
    assert len(direct) == 6
    leaf = seeded[-1]
    with django_assert_num_queries(1):
        chain = people.manager_chain(leaf.pk)
    assert chain[-1] == top.pk and len(chain) == len(set(chain))
    assert people.reports_of(leaf.pk) == []
    # Inactive employees and their subtrees are skipped unless asked for.
    branch_head = seeded[1]
    below = set(people.reports_of(branch_head.pk))
    people.deactivate_employee(branch_head.pk, replacement_manager_id=top.pk)
    after = set(people.reports_of(top.pk))
    assert len(after) == 498 and below <= after and branch_head.pk not in after
    assert branch_head.pk in people.reports_of(top.pk, include_inactive=True)


def test_directory_list_uses_a_fixed_number_of_queries(
    seeded: list[Any], django_assert_num_queries: Any
) -> None:
    with django_assert_num_queries(1):
        rows = [
            (
                getattr(e.department, "name", None),
                getattr(e.branch, "name", None),
                getattr(e.manager, "employee_code", None),
            )
            for e in people.employees()[:100]
        ]
    assert len(rows) == 100 and all(r[0] and r[1] for r in rows)


def test_seed_refuses_outside_development_and_test(settings: Any) -> None:
    settings.ORGFLOW_ENV = "production"
    with pytest.raises(CommandError, match="development or test"):
        call_command("seed_demo_data", "--employees", "1")
