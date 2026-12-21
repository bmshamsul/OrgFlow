"""The Phase 4 lists run the same number of queries however many rows they hold (no N+1)."""

from typing import Any

from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.modules.forms import services as forms
from orgflow.modules.projects import services as projects
from orgflow.modules.requisitions import services as requisitions
from orgflow.modules.tasks import services as tasks
from tests.p4_world import P4World, V, day


def _count(client: Any, path: str) -> int:
    with CaptureQueriesContext(connection) as queries:
        response = client.get(f"{V}{path}")
    assert response.status_code == 200, (path, response.content)
    return len(queries)


def _grow(p4: P4World, kind: Any, project: Any, form: Any, rounds: int) -> None:
    for i in range(rounds):
        who = ("dina", "carol")[i % 2]
        user = p4.user(who)
        requisitions.create_and_submit(
            {"requisition_type_id": str(kind.pk), "title": f"R{i}", "amount": "10"}, user=user
        )
        mine = tasks.create_task(
            {
                "title": f"T{i}",
                "due_on": day(i),
                "watcher_ids": [str(p4.emp("dina"))],
                "checklist": [{"text": "a"}, {"text": "b", "done": True}],
            },
            user=user,
        )
        tasks.add_comment(mine.pk, "hello", user=user)
        projects.create_task(
            project.pk,
            {"title": f"P{i}", "assignee_id": str(p4.emp("dina"))},
            user=p4.user("carol"),
        )
        forms.submit(form.pk, {"values": {"subject": f"S{i}"}}, user=user)
        projects.create_project(
            {"name": f"Project {i}", "owner_id": str(p4.emp("carol"))}, user=p4.user("carol")
        )


def test_lists_do_not_grow_with_the_data(p4: P4World) -> None:
    p4.grant("alice", ("requisitions.request.view", "organization"))
    p4.grant("alice", ("requisitions.request.fulfil", "organization"))
    p4.grant("alice", ("tasks.task.view", "organization"))
    p4.grant("alice", ("forms.submission.view", "organization"))
    p4.grant("alice", ("projects.project.view", "organization"))
    p4.grant("alice", ("projects.report.view", "organization"))
    p4.grant("alice", ("tasks.report.view", "organization"))
    p4.grant("alice", ("requisitions.report.view", "organization"))
    p4.grant("carol", ("projects.project.create", "organization"))
    p4.grant("carol", ("tasks.task.assign", "organization"))
    kind = requisitions.create_type({"name": "Chairs"})
    form = forms.create_form(
        {"name": "Hello", "fields": [{"label": "Subject", "type": "text"}]}, user=p4.user("bob")
    )
    project = projects.create_project({"name": "Base"}, user=p4.user("carol"))
    projects.add_member(project.pk, {"employee_id": str(p4.emp("dina"))}, user=p4.user("carol"))
    _grow(p4, kind, project, form, 2)
    alice, dina, carol = p4.client("alice"), p4.client("dina"), p4.client("carol")
    paths = [
        (alice, "requisitions?page_size=100"),
        (dina, "requisitions/me?page_size=100"),
        (dina, "tasks/me?view=all&page_size=100"),
        (alice, "tasks?page_size=100"),
        (alice, "projects?page_size=100"),
        (carol, f"projects/{project.pk}/tasks"),
        (carol, f"projects/{project.pk}/board"),
        (alice, "forms/submissions?page_size=100"),
        (dina, "forms/me/submissions?page_size=100"),
        (alice, "requisitions/reports/summary?group=department"),
        (alice, "tasks/reports/summary?group=assignee"),
        (alice, "projects/reports/summary"),
    ]
    before = {path: _count(client, path) for client, path in paths}
    _grow(p4, kind, project, form, 8)
    for client, path in paths:
        assert _count(client, path) == before[path], path
