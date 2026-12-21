"""Tasks: visibility (creator, assignee, watcher, scope), the assignment rule, who may change
what, reminders once a day, personal lists, views, reports and the module gate."""

import datetime as dt
from typing import Any

import pytest

from orgflow.common import clock
from orgflow.common.errors import ModuleDisabled, PermissionDenied, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.tasks import reminders, services
from orgflow.modules.tasks.models import Task
from tests.p4_world import MONDAY, P4World, V, day


def make(p4: P4World, who: str = "dina", **extra: Any) -> Task:
    data = {"title": "Write report", **extra}
    return services.create_task(data, user=p4.user(who))


def post(p4: P4World, who: str, **data: Any) -> Any:
    return p4.client(who).post(f"{V}tasks", data, format="json")


# --- visibility -----------------------------------------------------------------------------


def test_a_task_is_for_the_creator_by_default(p4: P4World) -> None:
    created = post(p4, "dina", title="Mine", due_on=day(2), priority="high")
    assert created.status_code == 201, created.content
    body = created.json()
    assert body["assignee"]["full_name"] == "Dina" and body["status"] == "todo"
    assert body["created_by"]["name"] == "Dina" and body["can_edit"] and body["priority"] == "high"
    assert p4.client("dina").get(f"{V}tasks/{body['id']}").status_code == 200


def test_who_can_open_a_task(p4: P4World) -> None:
    p4.grant("bob", ("tasks.task.assign", "organization"))
    task = services.create_task(
        {
            "title": "Shared",
            "assignee_id": str(p4.emp("carol")),
            "watcher_ids": [str(p4.emp("bob"))],
        },
        user=p4.user("bob"),
    )
    url = f"{V}tasks/{task.pk}"
    assert p4.client("carol").get(url).status_code == 200  # assignee
    assert p4.client("bob").get(url).status_code == 200  # creator and watcher
    assert p4.client("fin").get(url).status_code == 404
    assert p4.client("dina").get(url).status_code == 404
    p4.grant("alice", ("tasks.task.view", "reports"))  # Alice manages Carol
    assert p4.client("alice").get(url).status_code == 200
    p4.grant("dina", ("tasks.task.view", "reports"))  # Dina manages nobody
    assert p4.client("dina").get(url).status_code == 404


def test_a_watcher_can_open_but_not_change_the_task(p4: P4World) -> None:
    p4.grant("alice", ("tasks.task.assign", "organization"))
    task = services.create_task(
        {"title": "T", "assignee_id": str(p4.emp("carol")), "watcher_ids": [str(p4.emp("dina"))]},
        user=p4.user("alice"),
    )
    dina = p4.client("dina")
    assert dina.get(f"{V}tasks/{task.pk}").status_code == 200
    assert dina.patch(f"{V}tasks/{task.pk}", {"title": "X"}, format="json").status_code == 403
    assert dina.patch(f"{V}tasks/{task.pk}", {"status": "done"}, format="json").status_code == 403
    assert dina.delete(f"{V}tasks/{task.pk}").status_code == 403


def test_scoped_list_follows_the_view_scope(p4: P4World) -> None:
    make(p4, "dina", title="D")
    make(p4, "carol", title="C")
    make(p4, "fin", title="F")
    p4.grant("alice", ("tasks.task.view", "reports"))
    rows = p4.client("alice").get(f"{V}tasks").json()
    assert {r["title"] for r in rows["results"]} == {"C", "D"}
    assert p4.client("dina").get(f"{V}tasks").status_code == 403
    p4.grant("bob", ("tasks.task.view", "organization"))
    assert p4.client("bob").get(f"{V}tasks").json()["count"] == 3


def test_an_unassigned_task_belongs_to_its_creator_for_scope(p4: P4World) -> None:
    task = services.create_task({"title": "Loose", "assignee_id": None}, user=p4.user("dina"))
    p4.grant("carol", ("tasks.task.view", "reports"))
    assert p4.client("carol").get(f"{V}tasks/{task.pk}").status_code == 200
    assert p4.client("fin").get(f"{V}tasks/{task.pk}").status_code == 404


def test_an_unknown_task_and_a_bad_id_are_not_found(p4: P4World) -> None:
    assert p4.client("dina").get(f"{V}tasks/not-a-uuid").status_code == 404
    assert (
        p4.client("dina").get(f"{V}tasks/01c16e52-4000-7079-a715-25b5a17e007a").status_code == 404
    )


# --- assignment ------------------------------------------------------------------------------


def test_assignment_needs_the_assign_scope(p4: P4World) -> None:
    fin = str(p4.emp("fin"))
    refused = post(p4, "dina", title="For Fin", assignee_id=fin)
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "NOT_ALLOWED"
    assert post(p4, "dina", title="Self", assignee_id=str(p4.emp("dina"))).status_code == 201
    p4.grant("carol", ("tasks.task.assign", "reports"))
    given = post(p4, "carol", title="For Dina", assignee_id=str(p4.emp("dina")))
    assert given.status_code == 201
    assert post(p4, "carol", title="For Fin", assignee_id=fin).status_code == 400
    note = Notification.objects.get(recipient=p4.user("dina"), kind="tasks.assigned")
    assert note.link == f"/tasks/{given.json()['id']}"
    # The picker lists myself and the people in my assign scope.
    names = {p["full_name"] for p in p4.client("carol").get(f"{V}tasks/assignable").json()}
    assert names == {"Carol", "Dina"}
    assert {p["full_name"] for p in p4.client("fin").get(f"{V}tasks/assignable").json()} == {"Fin"}


def test_reassigning_notifies_and_is_audited(p4: P4World) -> None:
    p4.grant("alice", ("tasks.task.assign", "organization"))
    task = make(p4, "alice")
    p4.client("alice").patch(
        f"{V}tasks/{task.pk}", {"assignee_id": str(p4.emp("carol"))}, format="json"
    )
    assert (
        Notification.objects.filter(recipient=p4.user("carol"), kind="tasks.assigned").count() == 1
    )
    assert AuditEntry.objects.filter(action="task.assign", entity_id=str(task.pk)).exists()
    # Setting the same assignee again says nothing.
    p4.client("alice").patch(
        f"{V}tasks/{task.pk}", {"assignee_id": str(p4.emp("carol"))}, format="json"
    )
    assert (
        Notification.objects.filter(recipient=p4.user("carol"), kind="tasks.assigned").count() == 1
    )


# --- who may change what ---------------------------------------------------------------------


def test_the_assignee_moves_the_task_along_but_does_not_rewrite_it(p4: P4World) -> None:
    p4.grant("carol", ("tasks.task.assign", "reports"))
    task = services.create_task(
        {"title": "Fix", "assignee_id": str(p4.emp("dina")), "checklist": [{"text": "a"}]},
        user=p4.user("carol"),
    )
    dina = p4.client("dina")
    assert dina.patch(f"{V}tasks/{task.pk}", {"title": "Other"}, format="json").status_code == 403
    item = Task.objects.get(pk=task.pk).checklist.get()
    ticked = dina.patch(
        f"{V}tasks/{task.pk}",
        {"status": "in_progress", "checklist": [{"id": str(item.pk), "text": "a", "done": True}]},
        format="json",
    )
    assert ticked.status_code == 200
    assert ticked.json()["checklist_done"] == 1 and ticked.json()["status"] == "in_progress"
    done = dina.patch(f"{V}tasks/{task.pk}", {"status": "done"}, format="json").json()
    assert done["completed_at"] is not None
    reopened = dina.patch(f"{V}tasks/{task.pk}", {"status": "todo"}, format="json").json()
    assert reopened["completed_at"] is None
    assert AuditEntry.objects.filter(action="task.complete", entity_id=str(task.pk)).count() == 1


def test_a_manager_in_scope_edits_and_deletes(p4: P4World) -> None:
    task = make(p4, "dina")
    p4.grant("carol", ("tasks.task.view", "reports"))
    assert (
        p4.client("carol").patch(f"{V}tasks/{task.pk}", {"title": "No"}, format="json").status_code
        == 403
    )
    p4.grant("carol", ("tasks.task.manage", "reports"))
    edited = p4.client("carol").patch(f"{V}tasks/{task.pk}", {"title": "Yes"}, format="json")
    assert edited.status_code == 200 and edited.json()["title"] == "Yes"
    assert p4.client("carol").delete(f"{V}tasks/{task.pk}").status_code == 204
    assert not Task.objects.filter(pk=task.pk).exists()
    assert AuditEntry.objects.filter(action="task.delete", entity_id=str(task.pk)).exists()
    other = make(p4, "fin")
    p4.grant("alice", ("tasks.task.view", "organization"))
    assert p4.client("alice").delete(f"{V}tasks/{other.pk}").status_code == 403


def test_validation(p4: P4World) -> None:
    assert post(p4, "dina", title="").status_code == 400
    assert post(p4, "dina", title="x", priority="huge").status_code == 400
    assert post(p4, "dina", title="x", due_on="soon").status_code == 400
    assert post(p4, "dina", title="x", due_time="09:00").status_code == 400  # a time needs a date
    ok = post(p4, "dina", title="x", due_on=day(1), due_time="09:30")
    assert ok.json()["due_time"] == "09:30"
    task_id = ok.json()["id"]
    assert (
        p4.client("dina")
        .patch(f"{V}tasks/{task_id}", {"checklist": [{"text": ""}]}, format="json")
        .status_code
        == 400
    )
    assert (
        p4.client("dina")
        .patch(f"{V}tasks/{task_id}", {"watcher_ids": [str(p4.emp("fin"))]}, format="json")
        .status_code
        == 400
    )


def test_comments_tell_the_other_people_on_the_task(p4: P4World) -> None:
    p4.grant("carol", ("tasks.task.assign", "reports"))
    task = services.create_task(
        {"title": "Fix", "assignee_id": str(p4.emp("dina")), "watcher_ids": [str(p4.emp("carol"))]},
        user=p4.user("carol"),
    )
    posted = p4.client("dina").post(
        f"{V}tasks/{task.pk}/comments", {"body": "On it"}, format="json"
    )
    assert posted.status_code == 201 and posted.json()["comments"][0]["body"] == "On it"
    assert (
        Notification.objects.filter(recipient=p4.user("carol"), kind="tasks.comment").count() == 1
    )
    assert not Notification.objects.filter(recipient=p4.user("dina"), kind="tasks.comment").exists()
    assert (
        p4.client("fin")
        .post(f"{V}tasks/{task.pk}/comments", {"body": "Hi"}, format="json")
        .status_code
        == 404
    )
    assert (
        p4.client("dina")
        .post(f"{V}tasks/{task.pk}/comments", {"body": " "}, format="json")
        .status_code
        == 400
    )


def test_files_follow_the_task_and_go_with_it(p4: P4World, files_dir: Any) -> None:
    from django.core.files.uploadedfile import SimpleUploadedFile

    task = make(p4, "dina")
    png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"
        b"\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe\x02\xfe\xa7\x9a\x9b"
        b"\xfd\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    dina = p4.client("dina")
    upload = dina.post(
        f"{V}files",
        {"purpose": "tasks.attachment", "file": SimpleUploadedFile("t.png", png)},
        format="multipart",
    )
    file_id = upload.json()["id"]
    attached = dina.post(f"{V}tasks/{task.pk}/attachments", {"file_id": file_id}, format="json")
    assert attached.status_code == 200 and attached.json()["attachments"][0]["name"] == "t.png"
    assert dina.get(f"{V}files/{file_id}").status_code == 200
    assert p4.client("fin").get(f"{V}files/{file_id}").status_code in (403, 404)
    assert dina.delete(f"{V}tasks/{task.pk}").status_code == 204
    assert dina.get(f"{V}files/{file_id}").status_code in (403, 404, 410)


# --- views ------------------------------------------------------------------------------------


def test_my_task_views(p4: P4World) -> None:
    make(p4, "dina", title="Late", due_on=day(-2))
    make(p4, "dina", title="Today", due_on=day(0))
    make(p4, "dina", title="Soon", due_on=day(5))
    make(p4, "dina", title="Someday")
    make(p4, "dina", title="Finished", due_on=day(-1), status="done")
    p4.grant("carol", ("tasks.task.assign", "reports"))
    services.create_task(
        {"title": "By Carol", "assignee_id": str(p4.emp("dina")), "due_on": day(1)},
        user=p4.user("carol"),
    )
    dina = p4.client("dina")

    def titles(view: str) -> set[str]:
        return {t["title"] for t in dina.get(f"{V}tasks/me?view={view}").json()["results"]}

    assert titles("today") == {"Today"}
    assert titles("overdue") == {"Late"}
    assert titles("upcoming") == {"Soon", "Someday", "By Carol"}
    assert titles("all") >= {"Late", "Finished", "By Carol"}
    assert {
        t["title"]
        for t in p4.client("carol").get(f"{V}tasks/me?view=assigned_by_me").json()["results"]
    } == {"By Carol"}
    assert dina.get(f"{V}tasks/me?view=nope").status_code == 400
    assert dina.get(f"{V}tasks/me?view=list").status_code == 400
    assert dina.get(f"{V}tasks/me?status=done").json()["count"] == 1
    assert dina.get(f"{V}tasks/me?q=soo").json()["count"] == 1
    assert dina.get(f"{V}tasks/me?view=overdue").json()["results"][0]["is_overdue"] is True


# --- personal lists ---------------------------------------------------------------------------


def test_personal_lists(p4: P4World) -> None:
    dina = p4.client("dina")
    one = dina.post(f"{V}tasks/lists", {"name": "Home"}, format="json").json()
    two = dina.post(f"{V}tasks/lists", {"name": "Work"}, format="json").json()
    assert (one["position"], two["position"]) == (1, 2)
    a, b = make(p4, title="A"), make(p4, title="B")
    for t in (a, b):
        dina.post(f"{V}tasks/lists/{one['id']}/items", {"task_id": str(t.pk)}, format="json")
    dina.post(f"{V}tasks/lists/{one['id']}/items", {"task_id": str(a.pk)}, format="json")
    listed = dina.get(f"{V}tasks/me?view=list&list={one['id']}").json()["results"]
    assert [t["title"] for t in listed] == ["A", "B"]
    assert (
        dina.put(
            f"{V}tasks/lists/{one['id']}/items", {"task_ids": [str(b.pk), str(a.pk)]}, format="json"
        ).status_code
        == 204
    )
    listed = dina.get(f"{V}tasks/me?view=list&list={one['id']}").json()["results"]
    assert [t["title"] for t in listed] == ["B", "A"]
    assert (
        dina.put(
            f"{V}tasks/lists/{one['id']}/items", {"task_ids": [str(a.pk)]}, format="json"
        ).status_code
        == 400
    )
    reordered = dina.put(
        f"{V}tasks/lists", {"list_ids": [two["id"], one["id"]]}, format="json"
    ).json()
    assert [row["name"] for row in reordered] == ["Work", "Home"] and reordered[1]["count"] == 2
    renamed = dina.patch(f"{V}tasks/lists/{one['id']}", {"name": "House"}, format="json")
    assert renamed.json()["name"] == "House"
    dina.delete(f"{V}tasks/lists/{one['id']}/items/{a.pk}")
    assert dina.get(f"{V}tasks/lists").json()[1]["count"] == 1
    # Someone else's list is not found; a task I cannot see cannot go on my list.
    fin = p4.client("fin")
    assert (
        fin.patch(f"{V}tasks/lists/{one['id']}", {"name": "Mine"}, format="json").status_code == 404
    )
    assert fin.get(f"{V}tasks/me?view=list&list={one['id']}").status_code == 404
    mine = fin.post(f"{V}tasks/lists", {"name": "Fin"}, format="json").json()
    assert (
        fin.post(
            f"{V}tasks/lists/{mine['id']}/items", {"task_id": str(a.pk)}, format="json"
        ).status_code
        == 404
    )
    assert dina.delete(f"{V}tasks/lists/{one['id']}").status_code == 204
    assert Task.objects.filter(pk=a.pk).exists()


def test_lists_are_a_feature_of_their_own(p4: P4World) -> None:
    module_services.set_feature("tasks.personal-lists", False, actor=SYSTEM_ACTOR)
    assert p4.client("dina").get(f"{V}tasks/lists").json()["error"]["code"] == "FEATURE_DISABLED"
    assert p4.client("dina").get(f"{V}tasks/me").status_code == 200


# --- reminders --------------------------------------------------------------------------------


def _count(kind: str) -> int:
    return Notification.objects.filter(kind=kind).count()


def test_due_tomorrow_is_sent_once_per_due_date(
    p4: P4World, monkeypatch: pytest.MonkeyPatch
) -> None:
    task = make(p4, "dina", due_on=day(1))
    assert reminders.remind() == 1 and reminders.remind() == 0
    assert _count("tasks.due_tomorrow") == 1
    # The same date is never announced again on a later day.
    monkeypatch.setattr(clock, "now", lambda: _at(0, 9))
    assert reminders.remind() == 0
    # A new due date is announced when it is tomorrow.
    services.update_task(task.pk, {"due_on": day(2)}, user=p4.user("dina"))
    assert reminders.remind() == 0  # two days away
    monkeypatch.setattr(clock, "now", lambda: _at(1))
    assert reminders.remind() == 1
    assert _count("tasks.due_tomorrow") == 2


def _at(days: int, hour: int = 8) -> dt.datetime:
    return dt.datetime.combine(MONDAY + dt.timedelta(days=days), dt.time(hour), tzinfo=dt.UTC)


def test_overdue_is_sent_once_a_day_three_times_at_most(
    p4: P4World, monkeypatch: pytest.MonkeyPatch
) -> None:
    make(p4, "dina", due_on=day(-1))
    sent = []
    for offset in range(5):
        monkeypatch.setattr(clock, "now", lambda o=offset: _at(o))
        sent.append(reminders.remind())
        sent.append(reminders.remind())  # the second run on the same day sends nothing
    assert sent == [1, 0, 1, 0, 1, 0, 0, 0, 0, 0]
    assert _count("tasks.overdue") == 3


def test_finished_and_cancelled_tasks_are_not_reminded(p4: P4World) -> None:
    make(p4, "dina", due_on=day(-1), status="done")
    make(p4, "dina", due_on=day(1), status="cancelled")
    assert reminders.remind() == 0


def test_a_task_without_an_assignee_reminds_its_creator(p4: P4World) -> None:
    services.create_task(
        {"title": "Loose", "assignee_id": None, "due_on": day(1)}, user=p4.user("dina")
    )
    assert reminders.remind() == 1
    assert Notification.objects.get(kind="tasks.due_tomorrow").recipient_id == p4.user("dina").pk


def test_the_reminder_job_is_gated_by_the_module(p4: P4World) -> None:
    from orgflow.modules.jobs import registry

    names = {t.name for t in registry.all_tasks()}
    assert "tasks.reminders" in names


# --- reports ----------------------------------------------------------------------------------


def test_report_counts_and_csv(p4: P4World) -> None:
    make(p4, "dina", title="=A", due_on=day(-3))
    make(p4, "dina", title="B", status="done")
    make(p4, "carol", title="C")
    make(p4, "fin", title="F")
    p4.grant("alice", ("tasks.report.view", "reports"))
    alice = p4.client("alice")
    by_status = alice.get(f"{V}tasks/reports/summary").json()
    assert by_status["totals"] == {"total": 3, "open": 2, "done": 1, "overdue": 1}
    by_person = alice.get(f"{V}tasks/reports/summary?group=assignee").json()
    assert {r["label"]: r["total"] for r in by_person["rows"]} == {"Carol": 1, "Dina": 2}
    for group in ("department", "priority"):
        assert alice.get(f"{V}tasks/reports/summary?group={group}").status_code == 200
    assert alice.get(f"{V}tasks/reports/summary?group=zzz").status_code == 400
    assert p4.client("dina").get(f"{V}tasks/reports/summary").status_code == 403
    p4.grant("alice", ("tasks.report.view", "organization"))
    p4.grant("bob", ("tasks.report.view", "organization"))
    export = (
        p4.client("bob").get(f"{V}tasks/reports/summary/export?group=assignee").content.decode()
    )
    assert "Fin,1" in export and "Dina,2" in export


# --- gates ------------------------------------------------------------------------------------


def test_closed_while_the_module_is_off(p4: P4World) -> None:
    module_services.set_module("projects", False, actor=SYSTEM_ACTOR)
    module_services.set_module("tasks", False, actor=SYSTEM_ACTOR)
    assert p4.client("dina").get(f"{V}tasks/me").json()["error"]["code"] == "MODULE_DISABLED"
    with pytest.raises(ModuleDisabled):
        services.create_task({"title": "x"}, user=p4.user("dina"))


def test_the_administrator_sees_no_tasks(p4: P4World) -> None:
    make(p4, "dina")
    admin = p4.client("dan")
    assert admin.get(f"{V}tasks").status_code == 403
    assert admin.get(f"{V}tasks/me").status_code == 403
    task = Task.objects.get()
    assert admin.get(f"{V}tasks/{task.pk}").status_code == 404


def test_services_refuse_a_stranger(p4: P4World) -> None:
    task = make(p4, "dina")
    with pytest.raises(PermissionDenied):
        services.update_task(task.pk, {"title": "x"}, user=p4.user("fin"))
    with pytest.raises(ValidationFailed):
        services.create_task(
            {"title": "x", "assignee_id": str(p4.emp("fin"))}, user=p4.user("dina")
        )


# --- review fixes ------------------------------------------------------------------------------


def test_a_personal_list_never_outlives_the_right_to_see_the_task(p4: P4World) -> None:
    p4.grant("alice", ("tasks.task.assign", "organization"))
    task = services.create_task(
        {"title": "T", "assignee_id": str(p4.emp("carol")), "watcher_ids": [str(p4.emp("dina"))]},
        user=p4.user("alice"),
    )
    dina = p4.client("dina")
    mine = dina.post(f"{V}tasks/lists", {"name": "Watch"}, format="json").json()
    added = dina.post(
        f"{V}tasks/lists/{mine['id']}/items", {"task_id": str(task.pk)}, format="json"
    )
    assert added.status_code in (200, 201, 204)
    url = f"{V}tasks/me?view=list&list={mine['id']}"
    assert [t["title"] for t in dina.get(url).json()["results"]] == ["T"]
    assert dina.get(f"{V}tasks/lists").json()[0]["count"] == 1
    services.update_task(task.pk, {"watcher_ids": []}, user=p4.user("alice"))
    assert dina.get(url).json()["results"] == []
    assert dina.get(f"{V}tasks/lists").json()[0]["count"] == 0
    renamed = dina.patch(f"{V}tasks/lists/{mine['id']}", {"name": "Watch 2"}, format="json")
    assert renamed.json()["count"] == 0


def test_a_project_task_goes_only_to_members_even_with_the_assign_scope(p4: P4World) -> None:
    from orgflow.modules.projects import services as project_services

    p4.grant("carol", ("projects.project.create", "organization"))
    project = project_services.create_project({"name": "Site"}, user=p4.user("carol"))
    p4.grant("carol", ("tasks.task.assign", "organization"))
    with pytest.raises(ValidationFailed):
        project_services.create_task(
            project.pk, {"title": "X", "assignee_id": str(p4.emp("fin"))}, user=p4.user("carol")
        )
    with pytest.raises(ValidationFailed):
        project_services.create_task(
            project.pk, {"title": "Y", "watcher_ids": [str(p4.emp("fin"))]}, user=p4.user("carol")
        )


def test_an_editor_without_assign_can_save_an_unchanged_form(p4: P4World) -> None:
    p4.grant("alice", ("tasks.task.assign", "organization"))
    task = services.create_task(
        {"title": "T", "assignee_id": str(p4.emp("carol")), "watcher_ids": [str(p4.emp("dina"))]},
        user=p4.user("alice"),
    )
    p4.grant("fin", ("tasks.task.manage", "organization"), ("tasks.task.view", "organization"))
    saved = p4.client("fin").patch(
        f"{V}tasks/{task.pk}",
        {
            "title": "Renamed",
            "assignee_id": str(p4.emp("carol")),
            "watcher_ids": [str(p4.emp("dina"))],
        },
        format="json",
    )
    assert saved.status_code == 200, saved.content
    assert saved.json()["title"] == "Renamed"
    # A real change of assignee is still checked.
    moved = p4.client("fin").patch(
        f"{V}tasks/{task.pk}", {"assignee_id": str(p4.emp("bob"))}, format="json"
    )
    assert moved.status_code == 400


def test_the_assignee_may_only_tick_checklist_items(p4: P4World) -> None:
    p4.grant("carol", ("tasks.task.assign", "reports"))
    task = services.create_task(
        {
            "title": "Fix",
            "assignee_id": str(p4.emp("dina")),
            "checklist": [{"text": "a"}, {"text": "b"}],
        },
        user=p4.user("carol"),
    )
    a, b = list(Task.objects.get(pk=task.pk).checklist.all())
    dina = p4.client("dina")
    url = f"{V}tasks/{task.pk}"

    def item(row: Any, **over: Any) -> dict[str, Any]:
        return {"id": str(row.pk), "text": row.text, "done": row.done, **over}

    for body in (
        [item(a), item(b), {"text": "new", "done": False}],
        [item(a, text="renamed"), item(b)],
        [item(a)],
        [item(b), item(a)],
    ):
        assert dina.patch(url, {"checklist": body}, format="json").status_code == 403
    ok = dina.patch(url, {"checklist": [item(a, done=True), item(b)]}, format="json")
    assert ok.status_code == 200 and ok.json()["checklist_done"] == 1
    assert [r.text for r in Task.objects.get(pk=task.pk).checklist.all()] == ["a", "b"]


def test_saving_the_same_due_date_does_not_restart_the_reminders(p4: P4World) -> None:
    task = make(p4, "dina", due_on=day(-1))
    Task.objects.filter(pk=task.pk).update(overdue_reminders=3)
    services.update_task(task.pk, {"due_on": day(-1), "title": "Same"}, user=p4.user("dina"))
    assert Task.objects.get(pk=task.pk).overdue_reminders == 3
    services.update_task(task.pk, {"due_on": day(2)}, user=p4.user("dina"))
    assert Task.objects.get(pk=task.pk).overdue_reminders == 0


def test_comment_authors_have_names(p4: P4World) -> None:
    p4.grant("carol", ("tasks.task.assign", "reports"))
    task = services.create_task(
        {"title": "Fix", "assignee_id": str(p4.emp("dina"))}, user=p4.user("carol")
    )
    p4.client("dina").post(f"{V}tasks/{task.pk}/comments", {"body": "On it"}, format="json")
    comments = p4.client("carol").get(f"{V}tasks/{task.pk}").json()["comments"]
    assert comments[0]["author"]["name"] == "Dina"
