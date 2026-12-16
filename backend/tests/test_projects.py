"""Projects: membership and visibility, progress, the board, the report, the task link through
Tasks, and that Tasks keeps working when Projects is off."""

from typing import Any

import pytest

from orgflow.common.errors import DependencyViolation, PermissionDenied, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.projects import services
from orgflow.modules.tasks import services as task_services
from orgflow.modules.tasks.models import Task
from tests.p4_world import P4World, V, day

CREATE = ("projects.project.create", "organization")


def new_project(p4: P4World, who: str = "carol", **extra: Any) -> Any:
    p4.grant(who, CREATE)
    return services.create_project({"name": "Website", **extra}, user=p4.user(who))


def add(p4: P4World, project: Any, who: str, role: str = "member") -> None:
    services.add_member(
        project.pk, {"employee_id": str(p4.emp(who)), "role": role}, user=p4.user("carol")
    )


def task(p4: P4World, project: Any, who: str, **data: Any) -> dict[str, Any]:
    return services.create_task(project.pk, {"title": "T", **data}, user=p4.user(who))


# --- creating and membership -----------------------------------------------------------------


def test_creating_a_project(p4: P4World) -> None:
    p4.grant("carol", CREATE)
    carol = p4.client("carol")
    made = carol.post(
        f"{V}projects",
        {"name": "Website", "start_on": day(0), "due_on": day(30), "description": "New site"},
        format="json",
    )
    assert made.status_code == 201, made.content
    body = made.json()
    assert body["code"] == "PRJ-0001" and body["status"] == "planned" and body["my_role"] == "owner"
    assert body["owner"]["full_name"] == "Carol" and body["progress"]["percent"] == 0
    assert [m["role"] for m in body["members"]] == ["owner"]
    second = carol.post(f"{V}projects", {"name": "Intranet", "code": "web2"}, format="json")
    assert second.json()["code"] == "WEB2"
    assert (
        carol.post(f"{V}projects", {"name": "Clash", "code": "web2"}, format="json").status_code
        == 409
    )
    assert (
        carol.post(
            f"{V}projects", {"name": "Bad", "start_on": day(5), "due_on": day(1)}, format="json"
        ).status_code
        == 400
    )
    assert p4.client("dina").post(f"{V}projects", {"name": "No"}, format="json").status_code == 403
    assert AuditEntry.objects.filter(action="project.create").count() == 2


def test_the_owner_may_be_someone_else_only_within_the_create_scope(p4: P4World) -> None:
    p4.grant("carol", ("projects.project.create", "reports"))
    carol = p4.client("carol")
    made = carol.post(
        f"{V}projects", {"name": "Dina's", "owner_id": str(p4.emp("dina"))}, format="json"
    )
    assert made.status_code == 201
    roles = {m["employee"]["full_name"]: m["role"] for m in made.json()["members"]}
    assert roles == {"Dina": "owner", "Carol": "manager"}
    refused = carol.post(
        f"{V}projects", {"name": "Fin's", "owner_id": str(p4.emp("fin"))}, format="json"
    )
    assert refused.status_code == 400


def test_members_see_the_project_others_do_not(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina")
    url = f"{V}projects/{project.pk}"
    assert p4.client("dina").get(url).json()["my_role"] == "member"
    assert p4.client("fin").get(url).status_code == 404
    assert p4.client("fin").get(f"{V}projects").json()["count"] == 0
    assert p4.client("dina").get(f"{V}projects").json()["count"] == 1
    assert p4.client("dina").get(f"{V}projects?mine=true").json()["count"] == 1
    # Holders of the view permission see projects owned by people they reach.
    p4.grant("alice", ("projects.project.view", "reports"))
    assert p4.client("alice").get(url).status_code == 200  # Alice manages Carol, the owner
    assert p4.client("alice").patch(url, {"name": "X"}, format="json").status_code == 403
    p4.grant("bob", ("projects.project.view", "department"))
    assert p4.client("bob").get(url).status_code == 404
    assert Notification.objects.filter(
        recipient=p4.user("dina"), kind="projects.member_added"
    ).exists()


def test_only_the_owner_manages_members(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina", "manager")
    dina = p4.client("dina")
    body = {"employee_id": str(p4.emp("fin")), "role": "member"}
    assert dina.post(f"{V}projects/{project.pk}/members", body, format="json").status_code == 403
    carol = p4.client("carol")
    assert carol.post(f"{V}projects/{project.pk}/members", body, format="json").status_code == 201
    assert carol.post(f"{V}projects/{project.pk}/members", body, format="json").status_code == 409
    assert (
        carol.post(
            f"{V}projects/{project.pk}/members",
            {"employee_id": str(p4.emp("bob")), "role": "owner"},
            format="json",
        ).status_code
        == 400
    )
    changed = carol.patch(
        f"{V}projects/{project.pk}/members/{p4.emp('fin')}", {"role": "viewer"}, format="json"
    )
    assert changed.status_code == 200
    assert (
        carol.patch(
            f"{V}projects/{project.pk}/members/{p4.emp('carol')}", {"role": "member"}, format="json"
        ).status_code
        == 409
    )
    assert carol.delete(f"{V}projects/{project.pk}/members/{p4.emp('carol')}").status_code == 409
    assert carol.delete(f"{V}projects/{project.pk}/members/{p4.emp('fin')}").status_code == 200
    assert p4.client("fin").get(f"{V}projects/{project.pk}").status_code == 404


def test_handing_the_project_over(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina")
    handed = p4.client("carol").patch(
        f"{V}projects/{project.pk}", {"owner_id": str(p4.emp("dina"))}, format="json"
    )
    assert handed.status_code == 200
    roles = {m["employee"]["full_name"]: m["role"] for m in handed.json()["members"]}
    assert roles == {"Carol": "manager", "Dina": "owner"}


# --- tasks of a project ---------------------------------------------------------------------


def test_members_add_tasks_and_viewers_do_not(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina")
    add(p4, project, "bob", "viewer")
    made = p4.client("dina").post(
        f"{V}projects/{project.pk}/tasks", {"title": "Wire it", "due_on": day(3)}, format="json"
    )
    assert made.status_code == 201, made.content
    assert made.json()["context"]["label"] == "PRJ-0001 Website"
    assert (
        p4.client("bob")
        .post(f"{V}projects/{project.pk}/tasks", {"title": "No"}, format="json")
        .status_code
        == 403
    )
    assert (
        p4.client("fin")
        .post(f"{V}projects/{project.pk}/tasks", {"title": "No"}, format="json")
        .status_code
        == 404
    )
    listing = p4.client("bob").get(f"{V}projects/{project.pk}/tasks").json()["tasks"]
    assert [t["title"] for t in listing] == ["Wire it"]


def test_project_tasks_are_visible_to_members_and_managed_by_managers(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina")
    add(p4, project, "bob", "viewer")
    created = task(p4, project, "dina", title="Dina's")
    url = f"{V}tasks/{created['id']}"
    assert p4.client("bob").get(url).status_code == 200  # a viewer sees every project task
    assert p4.client("bob").patch(url, {"title": "X"}, format="json").status_code == 403
    assert p4.client("carol").patch(url, {"title": "Fixed"}, format="json").status_code == 200
    assert p4.client("fin").get(url).status_code == 404
    got = p4.client("bob").get(url).json()
    assert got["context"]["id"] == str(project.pk)


def test_tasks_of_a_project_go_only_to_members(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina")
    assert (
        task(p4, project, "carol", assignee_id=str(p4.emp("dina")))["assignee"]["full_name"]
        == "Dina"
    )
    with pytest.raises(ValidationFailed):
        task(p4, project, "carol", assignee_id=str(p4.emp("fin")))
    other = p4.client("dina").post(
        f"{V}projects/{project.pk}/tasks",
        {"title": "Mine", "assignee_id": str(p4.emp("carol"))},
        format="json",
    )
    assert other.status_code == 201  # a member may hand a task to another member


def test_removing_a_member_frees_their_open_tasks(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina")
    open_task = task(p4, project, "carol", assignee_id=str(p4.emp("dina")), title="Open")
    done_task = task(p4, project, "carol", assignee_id=str(p4.emp("dina")), title="Done")
    task_services.update_task(done_task["id"], {"status": "done"}, user=p4.user("carol"))
    services.remove_member(project.pk, p4.emp("dina"), user=p4.user("carol"))
    assert Task.objects.get(pk=open_task["id"]).assignee_id is None
    assert Task.objects.get(pk=done_task["id"]).assignee_id == p4.emp("dina")


def test_progress_counts_tasks_and_milestones(p4: P4World) -> None:
    project = new_project(p4)
    carol = p4.client("carol")
    url = f"{V}projects/{project.pk}"
    assert carol.get(url).json()["progress"]["percent"] == 0
    a, b, c = (task(p4, project, "carol", title=t) for t in "abc")
    task_services.update_task(a["id"], {"status": "done"}, user=p4.user("carol"))
    task_services.update_task(c["id"], {"status": "cancelled"}, user=p4.user("carol"))
    milestone = carol.post(f"{url}/milestones", {"name": "Launch", "due_on": day(9)}, format="json")
    assert milestone.status_code == 201
    progress = carol.get(url).json()["progress"]
    assert progress["tasks_total"] == 2 and progress["tasks_done"] == 1  # cancelled left out
    assert progress["milestones_total"] == 1 and progress["percent"] == 33
    mid = milestone.json()["milestones"][0]["id"]
    ticked = carol.patch(f"{url}/milestones/{mid}", {"done": True}, format="json")
    assert ticked.json()["progress"]["percent"] == 67
    del b
    assert carol.delete(f"{url}/milestones/{mid}").json()["milestones"] == []
    assert (
        p4.client("dina").post(f"{url}/milestones", {"name": "x"}, format="json").status_code == 404
    )
    add(p4, project, "dina")
    assert (
        p4.client("dina").post(f"{url}/milestones", {"name": "x"}, format="json").status_code == 403
    )


def test_board_groups_tasks_by_status(p4: P4World) -> None:
    project = new_project(p4)
    for title, status in (("a", "todo"), ("b", "in_progress"), ("c", "done"), ("d", "cancelled")):
        made = task(p4, project, "carol", title=title)
        if status != "todo":
            task_services.update_task(made["id"], {"status": status}, user=p4.user("carol"))
    board = p4.client("carol").get(f"{V}projects/{project.pk}/board").json()["columns"]
    assert [(c["status"], [t["title"] for t in c["tasks"]]) for c in board] == [
        ("todo", ["a"]),
        ("in_progress", ["b"]),
        ("blocked", []),
        ("done", ["c"]),
    ]
    assert p4.client("fin").get(f"{V}projects/{project.pk}/board").status_code == 404


def test_updating_status_and_deleting(p4: P4World) -> None:
    project = new_project(p4)
    carol = p4.client("carol")
    updated = carol.patch(f"{V}projects/{project.pk}", {"status": "active"}, format="json")
    assert updated.json()["status"] == "active"
    assert (
        carol.patch(f"{V}projects/{project.pk}", {"status": "x"}, format="json").status_code == 400
    )
    completed = carol.patch(f"{V}projects/{project.pk}", {"status": "completed"}, format="json")
    assert completed.status_code == 200
    with pytest.raises(PermissionDenied):
        task(p4, project, "carol")  # a completed project takes no new tasks
    carol.patch(f"{V}projects/{project.pk}", {"status": "active"}, format="json")
    task(p4, project, "carol")
    with pytest.raises(DependencyViolation):
        services.delete_project(project.pk, user=p4.user("carol"))
    empty = services.create_project({"name": "Empty"}, user=p4.user("carol"))
    assert carol.delete(f"{V}projects/{empty.pk}").status_code == 204


def test_manage_scope_edits_projects_of_people_it_reaches(p4: P4World) -> None:
    project = new_project(p4)
    p4.grant("alice", ("projects.project.manage", "reports"))
    alice = p4.client("alice")
    assert (
        alice.patch(f"{V}projects/{project.pk}", {"name": "Renamed"}, format="json").status_code
        == 200
    )
    assert (
        alice.post(
            f"{V}projects/{project.pk}/members", {"employee_id": str(p4.emp("dina"))}, format="json"
        ).status_code
        == 201
    )
    assert (
        alice.post(f"{V}projects/{project.pk}/tasks", {"title": "x"}, format="json").status_code
        == 201
    )


def test_the_people_picker_is_limited_to_the_scopes(p4: P4World) -> None:
    p4.grant("carol", ("projects.project.create", "reports"))
    names = {p["full_name"] for p in p4.client("carol").get(f"{V}projects/people").json()}
    assert names == {"Carol", "Dina"}
    assert {p["full_name"] for p in p4.client("fin").get(f"{V}projects/people").json()} == {"Fin"}


# --- reports ----------------------------------------------------------------------------------


def test_project_report_and_csv(p4: P4World) -> None:
    project = new_project(p4, name="=Evil")
    add(p4, project, "dina")
    a = task(p4, project, "carol", assignee_id=str(p4.emp("dina")), due_on=day(-1))
    task(p4, project, "carol", assignee_id=str(p4.emp("dina")))
    task_services.update_task(a["id"], {"status": "done"}, user=p4.user("carol"))
    task(p4, project, "carol", assignee_id=str(p4.emp("carol")), due_on=day(-2))
    other = services.create_project({"name": "Hidden"}, user=p4.user("carol"))
    services.update_project(other.pk, {"owner_id": str(p4.emp("carol"))}, user=p4.user("carol"))
    p4.grant("alice", ("projects.report.view", "reports"))
    alice = p4.client("alice")
    report = alice.get(f"{V}projects/reports/summary").json()
    row = next(r for r in report["projects"] if r["code"] == "PRJ-0001")
    assert row["tasks_total"] == 3 and row["tasks_done"] == 1 and row["tasks_overdue"] == 1
    assert {s["status"]: s["count"] for s in report["by_status"]}["planned"] == 2
    load = {w["name"]: w for w in report["workload"]}
    assert load["Dina"]["open"] == 1 and load["Dina"]["done"] == 1 and load["Carol"]["overdue"] == 1
    export = alice.get(f"{V}projects/reports/summary/export").content.decode()
    assert "'=Evil" in export
    work = alice.get(f"{V}projects/reports/summary/export?report=workload").content.decode()
    assert "Dina,1,1,0" in work
    assert alice.get(f"{V}projects/reports/summary/export?report=x").status_code == 400
    assert p4.client("dina").get(f"{V}projects/reports/summary").status_code == 403
    # Only projects owned by people in the report scope.
    p4.grant("fin", ("projects.report.view", "own"))
    assert p4.client("fin").get(f"{V}projects/reports/summary").json()["projects"] == []


# --- Tasks without Projects ------------------------------------------------------------------


def test_tasks_keep_working_when_projects_is_off(p4: P4World) -> None:
    project = new_project(p4)
    add(p4, project, "dina", "viewer")
    made = task(p4, project, "carol", title="Shared")
    module_services.set_module("projects", False, actor=SYSTEM_ACTOR)
    carol, dina = p4.client("carol"), p4.client("dina")
    # The creator still has the task; the project label is gone and so is the project's reach.
    got = carol.get(f"{V}tasks/{made['id']}").json()
    assert got["title"] == "Shared" and got["context"] is None
    assert dina.get(f"{V}tasks/{made['id']}").status_code == 404
    assert carol.get(f"{V}tasks/me").json()["count"] == 1
    assert carol.get(f"{V}projects").json()["error"]["code"] == "MODULE_DISABLED"
    module_services.set_module("projects", True, actor=SYSTEM_ACTOR)
    assert dina.get(f"{V}tasks/{made['id']}").status_code == 200


def test_projects_cannot_be_enabled_without_tasks(p4: P4World) -> None:
    from orgflow.common.errors import DependencyViolation as Blocked

    module_services.set_module("projects", False, actor=SYSTEM_ACTOR)
    module_services.set_module("tasks", False, actor=SYSTEM_ACTOR)
    with pytest.raises(Blocked):
        module_services.set_module("projects", True, actor=SYSTEM_ACTOR)


def test_the_administrator_sees_no_projects(p4: P4World) -> None:
    new_project(p4)
    admin = p4.client("dan")
    assert admin.get(f"{V}projects").json()["count"] == 0
    assert admin.get(f"{V}projects/reports/summary").status_code == 403
    assert admin.post(f"{V}projects", {"name": "x"}, format="json").status_code == 403


def test_a_typed_code_does_not_stop_the_automatic_series(p4: P4World) -> None:
    p4.grant("carol", CREATE)
    carol = p4.client("carol")
    typed = carol.post(f"{V}projects", {"name": "A", "code": "PRJ-0002"}, format="json")
    assert typed.status_code == 201
    first = carol.post(f"{V}projects", {"name": "B"}, format="json")
    second = carol.post(f"{V}projects", {"name": "C"}, format="json")
    third = carol.post(f"{V}projects", {"name": "D"}, format="json")
    codes = [r.json()["code"] for r in (first, second, third)]
    assert codes == ["PRJ-0001", "PRJ-0003", "PRJ-0004"]
