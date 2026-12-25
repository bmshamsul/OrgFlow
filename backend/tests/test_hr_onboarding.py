"""Onboarding templates and checklists: assignee rules, notifications, task rules and the
default template."""

import datetime as dt
from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import pytest

from orgflow.common.errors import Conflict, DependencyViolation, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.hr import onboarding
from orgflow.modules.hr.models import OnboardingChecklist, OnboardingTask
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from tests.hr_world import HrWorld, V

pytestmark = pytest.mark.django_db
Capture = Callable[..., AbstractContextManager[list[Any]]]
VIEW = ("hr.onboarding.view", "organization")
MANAGE = ("hr.onboarding.manage", "organization")


def template(hw: HrWorld, **extra: Any) -> Any:
    tasks = extra.pop(
        "tasks",
        [
            {"title": "Prepare laptop", "assignee_rule": "hr", "due_offset_days": 0},
            {"title": "Introduce the team", "assignee_rule": "line_manager", "due_offset_days": 1},
            {"title": "Read the handbook", "assignee_rule": "employee", "due_offset_days": 7},
            {
                "title": "Open payroll record",
                "assignee_rule": "specific_user",
                "assignee_user_id": str(hw.user("alice").pk),
                "due_offset_days": 3,
            },
        ],
    )
    return onboarding.create_template({"name": "Standard", "tasks": tasks, **extra})


def tasks_of(checklist: Any) -> dict[str, OnboardingTask]:
    return {t.title: t for t in checklist.tasks.all()}


def test_a_template_validates_its_tasks(hw: HrWorld) -> None:
    for tasks in (
        [],
        [{"title": "", "assignee_rule": "hr"}],
        [{"title": "x", "assignee_rule": "boss"}],
        [{"title": "x", "assignee_rule": "specific_user"}],
        [{"title": "x", "assignee_rule": "hr", "due_offset_days": -1}],
        [{"title": "x", "assignee_rule": "hr", "due_offset_days": 999}],
    ):
        with pytest.raises(ValidationFailed):
            onboarding.create_template({"name": "Bad", "tasks": tasks})
    with pytest.raises(ValidationFailed):
        onboarding.create_template({"name": "", "tasks": [{"title": "x", "assignee_rule": "hr"}]})


def test_the_tasks_are_assigned_by_rule(hw: HrWorld) -> None:
    hw.grant("bob", MANAGE)
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    tasks = tasks_of(checklist)
    assert tasks["Prepare laptop"].assignee_user_id is None  # HR: whoever manages onboarding
    assert tasks["Introduce the team"].assignee_user_id == hw.user("carol").pk  # line manager
    assert tasks["Read the handbook"].assignee_user_id == hw.user("dina").pk  # the employee
    assert tasks["Open payroll record"].assignee_user_id == hw.user("alice").pk  # chosen person
    assert tasks["Introduce the team"].due_on == dt.date(2031, 3, 4)
    assert tasks["Read the handbook"].due_on == dt.date(2031, 3, 10)
    assert checklist.template_name == "Standard" and checklist.status == "in_progress"


def test_the_line_manager_rule_skips_people_without_an_account(hw: HrWorld) -> None:
    from orgflow.modules.accounts.models import User

    User.objects.filter(pk=hw.user("carol").pk).update(is_active=False)
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    assert tasks_of(checklist)["Introduce the team"].assignee_user_id == hw.user("alice").pk
    # An employee without an account has no one to do their own tasks yet.
    fin = onboarding.start_checklist(
        hw.emp("fin").pk, template(hw, name="Other").pk, actor=SYSTEM_ACTOR
    )
    assert tasks_of(fin)["Read the handbook"].assignee_user_id is None


def test_assignees_are_notified(hw: HrWorld) -> None:
    hw.grant("bob", MANAGE)
    onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    by_user = {n.recipient_id: n for n in Notification.objects.filter(source_module="hr")}
    assert set(by_user) == {hw.user(n).pk for n in ("carol", "dina", "alice", "bob")}
    assert by_user[hw.user("dina").pk].title == "Welcome: your onboarding tasks"
    assert by_user[hw.user("bob").pk].title == "Onboarding to arrange"  # HR's task
    assert "Dina" in by_user[hw.user("carol").pk].body


def test_a_notification_that_cannot_be_sent_never_blocks_the_checklist(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.common.errors import FeatureDisabled

    def off(*args: Any, **kwargs: Any) -> None:
        raise FeatureDisabled()

    monkeypatch.setattr(onboarding, "notify", off)
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    assert checklist.tasks.count() == 4 and not Notification.objects.exists()


def test_my_tasks_lists_assigned_own_and_managed_tasks(hw: HrWorld) -> None:
    hw.grant("bob", MANAGE)
    onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    mine = {
        who: {t["title"] for t in hw.client(who).get(f"{V}hr/me/onboarding/tasks").json()}
        for who in ("bob", "carol", "dina", "alice", "fin" if False else "dina")
    }
    assert mine["bob"] == {"Prepare laptop"}
    assert mine["carol"] == {"Introduce the team"}
    assert mine["dina"] == {"Read the handbook"}
    assert mine["alice"] == {"Open payroll record"}
    assert (
        hw.client("dina").get(f"{V}hr/me/onboarding/tasks").json()[0]["employee"]["full_name"]
        == "Dina"
    )


def test_a_task_is_marked_done_by_its_assignee_and_the_checklist_completes(hw: HrWorld) -> None:
    hw.grant("bob", MANAGE)
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    tasks = tasks_of(checklist)

    def url(title: str) -> str:
        return f"{V}hr/onboarding/tasks/{tasks[title].pk}"

    # Not the assignee, no manage right: the task does not exist for them.
    assert (
        hw.client("dina")
        .patch(url("Prepare laptop"), {"done": True, "note": "Done"}, format="json")
        .status_code
        == 404
    )
    assert (
        hw.client("carol")
        .patch(url("Read the handbook"), {"done": True, "note": "Done"}, format="json")
        .status_code
        == 404
    )
    done = hw.client("carol").patch(
        url("Introduce the team"), {"done": True, "note": "Met all"}, format="json"
    )
    assert done.status_code == 200 and done.json()["done_at"] and done.json()["note"] == "Met all"
    assert done.json()["done_by"]["display_name"] == "Carol"
    for who, title in (
        ("bob", "Prepare laptop"),
        ("dina", "Read the handbook"),
        ("alice", "Open payroll record"),
    ):
        assert (
            hw.client(who)
            .patch(url(title), {"done": True, "note": "Done"}, format="json")
            .status_code
            == 200
        )
    checklist.refresh_from_db()
    assert checklist.status == "complete"
    from orgflow.modules.audit.models import AuditEntry

    assert AuditEntry.objects.filter(action="onboarding_checklist.complete").count() == 1
    undone = hw.client("bob").patch(url("Prepare laptop"), {"done": False}, format="json")
    assert undone.status_code == 200 and undone.json()["done_at"] is None
    checklist.refresh_from_db()
    assert checklist.status == "in_progress"
    assert (
        hw.client("bob").patch(url("Prepare laptop"), {"done": "yes"}, format="json").status_code
        == 400
    )
    assert (
        hw.client("bob").patch(url("Prepare laptop"), {"bogus": 1}, format="json").status_code
        == 400
    )


def test_an_onboarding_manager_may_finish_any_task_of_employees_in_scope(hw: HrWorld) -> None:
    hw.grant("bob", ("hr.onboarding.manage", "branch"))
    hw.grant("bob", ("hr.onboarding.manage", "department"))
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    handbook = tasks_of(checklist)["Read the handbook"]
    assert (
        hw.client("bob")
        .patch(
            f"{V}hr/onboarding/tasks/{handbook.pk}", {"done": True, "note": "Done"}, format="json"
        )
        .status_code
        == 200
    )
    fin = onboarding.start_checklist(
        hw.emp("fin").pk, template(hw, name="Other").pk, actor=SYSTEM_ACTOR
    )
    other = tasks_of(fin)[
        "Prepare laptop"
    ]  # Fin works at the Plant, in Finance: out of Bob's scope
    assert (
        hw.client("bob")
        .patch(f"{V}hr/onboarding/tasks/{other.pk}", {"done": True, "note": "Done"}, format="json")
        .status_code
        == 404
    )


def test_a_template_is_started_once_per_employee_while_in_progress(hw: HrWorld) -> None:
    chosen = template(hw)
    onboarding.start_checklist(hw.emp("dina").pk, chosen.pk, actor=SYSTEM_ACTOR)
    with pytest.raises(Conflict):
        onboarding.start_checklist(hw.emp("dina").pk, chosen.pk, actor=SYSTEM_ACTOR)
    onboarding.update_template(chosen.pk, {"is_active": False})
    with pytest.raises(ValidationFailed):
        onboarding.start_checklist(hw.emp("carol").pk, chosen.pk, actor=SYSTEM_ACTOR)


def test_a_running_checklist_is_a_copy_of_the_template(hw: HrWorld) -> None:
    chosen = template(hw)
    checklist = onboarding.start_checklist(hw.emp("dina").pk, chosen.pk, actor=SYSTEM_ACTOR)
    onboarding.update_template(
        chosen.pk, {"name": "Renamed", "tasks": [{"title": "Only one", "assignee_rule": "hr"}]}
    )
    checklist.refresh_from_db()
    assert checklist.template_name == "Standard" and checklist.tasks.count() == 4
    with pytest.raises(DependencyViolation):
        onboarding.delete_template(chosen.pk)  # still in progress
    onboarding.cancel_checklist(checklist.pk)
    onboarding.delete_template(chosen.pk)
    checklist.refresh_from_db()
    assert checklist.template is None and checklist.status == "cancelled"


def test_a_cancelled_checklist_cannot_be_changed(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, MANAGE)
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    response = hw.client("bob").post(f"{V}hr/onboarding/checklists/{checklist.pk}/cancel")
    assert response.status_code == 200 and response.json()["status"] == "cancelled"
    assert (
        hw.client("bob").post(f"{V}hr/onboarding/checklists/{checklist.pk}/cancel").status_code
        == 409
    )
    task = checklist.tasks.get(order=10)
    assert (
        hw.client("bob")
        .patch(f"{V}hr/onboarding/tasks/{task.pk}", {"done": True, "note": "Done"}, format="json")
        .status_code
        == 409
    )


def test_the_default_template_starts_for_every_new_employee(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture
) -> None:
    first = template(hw, is_default=True)
    second = template(hw, name="Newer", is_default=True)
    first.refresh_from_db()
    assert not first.is_default and second.is_default  # only one default
    with django_capture_on_commit_callbacks(execute=True):
        created = people.create_employee(
            {
                "first_name": "Nila",
                "department_id": hw.w.departments["HR"].pk,
                "branch_id": hw.w.branches["HQ"].pk,
                "manager_id": hw.emp("bob").pk,
            }
        )
    started = OnboardingChecklist.objects.get(employee=created)
    assert started.template_id == second.pk and started.tasks.count() == 4
    # Not for updates, not when the feature is off.
    with django_capture_on_commit_callbacks(execute=True):
        people.update_employee(created.pk, {"job_title": "X"})
    assert OnboardingChecklist.objects.filter(employee=created).count() == 1
    module_services.set_feature("hr.onboarding", False, actor=SYSTEM_ACTOR)
    with django_capture_on_commit_callbacks(execute=True):
        other = people.create_employee(
            {
                "first_name": "Omar",
                "department_id": hw.w.departments["HR"].pk,
                "branch_id": hw.w.branches["HQ"].pk,
            }
        )
    assert not OnboardingChecklist.objects.filter(employee=other).exists()


def test_checklists_are_listed_and_started_over_http(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, MANAGE, ("hr.field.manage", "organization"))
    client = hw.client("bob")
    made = client.post(
        f"{V}hr/onboarding/templates",
        {"name": "Sales", "tasks": [{"title": "Meet sales", "assignee_rule": "line_manager"}]},
        format="json",
    )
    assert made.status_code == 201 and made.json()["tasks"][0]["assignee_rule"] == "line_manager"
    url = f"{V}hr/employees/{hw.emp('dina').pk}/onboarding"
    started = client.post(url, {"template_id": made.json()["id"]}, format="json")
    assert started.status_code == 201 and started.json()["progress"] == {"done": 0, "total": 1}
    assert client.post(url, {"template_id": made.json()["id"]}, format="json").status_code == 409
    assert client.post(url, {"template_id": "nope"}, format="json").status_code == 400
    listing = client.get(url).json()
    assert len(listing) == 1 and listing[0]["tasks"][0]["assignee"]["display_name"] == "Carol"
    templates = client.get(f"{V}hr/onboarding/templates").json()
    # The seeded "Offboarding" template is there too (delivery B).
    assert [t["name"] for t in templates] == ["Offboarding", "Sales"]


def test_only_org_wide_configuration_rights_edit_templates(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, MANAGE)
    response = hw.client("bob").post(
        f"{V}hr/onboarding/templates",
        {"name": "X", "tasks": [{"title": "x", "assignee_rule": "hr"}]},
        format="json",
    )
    assert response.status_code == 403
