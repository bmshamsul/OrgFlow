"""P2-B review fixes: making private data ordinary (B1), file values that are cleared or replaced
(S1), audit masking (S4), open checklists (S5), the saved-values response (S6), the label rule (S7),
notification links (S2), the dry-run file check and query counts."""

import datetime as dt
import threading
from pathlib import Path
from typing import Any

import pytest
from django.db import IntegrityError, connection, connections, transaction
from django.test.utils import CaptureQueriesContext

from orgflow.common.errors import Conflict, PermissionDenied, ValidationFailed
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.models import FileLink, FileObject
from orgflow.modules.hr import config, onboarding
from orgflow.modules.hr.models import HrField, HrFieldSection, OnboardingChecklist
from orgflow.modules.notifications.models import Notification
from tests.hr_world import HrWorld, V
from tests.test_hr_documents import upload
from tests.test_hr_onboarding import template

pytestmark = pytest.mark.django_db
FIELD_MANAGE = ("hr.field.manage", "organization")
PRIVATE_VIEW = ("hr.private.view", "organization")
PRIVATE_VIEW_BRANCH = ("hr.private.view", "branch")
DOCUMENT_PRIVATE = ("hr.document_private.view", "organization")
DOCUMENT_VIEW = ("hr.document.view", "organization")
DOCUMENT_MANAGE = ("hr.document.manage", "organization")
VIEW = ("hr.profile.view", "organization")
UPDATE = ("hr.profile.update", "organization")
MANAGE = ("hr.onboarding.manage", "organization")


def field_url(key: str, hw: HrWorld) -> str:
    return f"{V}hr/fields/{hw.field_id(key)}"


# --- B1 ---------------------------------------------------------------------------------------


def test_a_private_field_cannot_be_made_ordinary_without_the_right_to_see_it(hw: HrWorld) -> None:
    hw.grant("bob", FIELD_MANAGE)
    url = field_url("national_id", hw)
    assert hw.client("bob").patch(url, {"private": False}, format="json").status_code == 403
    assert HrField.objects.get(key="national_id").private is True
    assert not AuditEntry.objects.filter(action="hr_field.update").exists()
    # Seeing private data for one branch only is not enough: the whole organization is needed.
    hw.grant("bob", PRIVATE_VIEW_BRANCH)
    assert hw.client("bob").patch(url, {"private": False}, format="json").status_code == 403
    # Other edits are not affected.
    assert hw.client("bob").patch(url, {"label": "National no"}, format="json").status_code == 200


def test_a_holder_of_private_view_may_make_a_field_ordinary_and_it_is_a_security_event(
    hw: HrWorld,
) -> None:
    hw.grant("bob", FIELD_MANAGE, PRIVATE_VIEW)
    done = hw.client("bob").patch(field_url("national_id", hw), {"private": False}, format="json")
    assert done.status_code == 200 and done.json()["private"] is False
    entry = AuditEntry.objects.get(action="hr_field.update")
    assert entry.severity == "security"
    assert entry.changes["private"] == {"old": True, "new": False}
    # Making a field private is a change of privacy too, and also a security event.
    hw.client("bob").patch(field_url("gender", hw), {"private": True}, format="json")
    assert AuditEntry.objects.filter(action="hr_field.update", severity="security").count() == 2
    # An edit that leaves privacy alone is an ordinary entry.
    hw.client("bob").patch(field_url("gender", hw), {"label": "Sex"}, format="json")
    assert AuditEntry.objects.filter(action="hr_field.update", severity="info").count() == 1


def test_a_private_document_type_cannot_be_made_ordinary_without_the_right_to_see_it(
    hw: HrWorld,
) -> None:
    kind = config.create_document_type({"name": "Contract", "private": True})
    url = f"{V}hr/document-types/{kind.pk}"
    hw.grant("bob", FIELD_MANAGE)
    assert hw.client("bob").patch(url, {"private": False}, format="json").status_code == 403
    kind.refresh_from_db()
    assert kind.private is True
    hw.grant("carol", FIELD_MANAGE, DOCUMENT_PRIVATE)
    assert hw.client("carol").patch(url, {"private": False}, format="json").status_code == 200
    entry = AuditEntry.objects.get(action="hr_document_type.update")
    assert entry.severity == "security" and entry.changes["private"] == {"old": True, "new": False}
    assert hw.client("carol").patch(url, {"name": "Agreement"}, format="json").status_code == 200
    assert AuditEntry.objects.filter(action="hr_document_type.update", severity="info").count() == 1


def test_the_service_refuses_by_default(hw: HrWorld) -> None:
    with pytest.raises(PermissionDenied):
        config.update_field(HrField.objects.get(key="national_id").pk, {"private": False})


def test_field_management_is_sensitive_and_listed_in_the_sensitive_access_report(
    hw: HrWorld,
) -> None:
    hw.grant("alice", FIELD_MANAGE)
    report = hw.client("dan").get(f"{V}sensitive-access")
    assert report.status_code == 200
    by_code = {row["permission"]: row["users"] for row in report.json()["results"]}
    assert [u["email"] for u in by_code["hr.field.manage"]] == [hw.user("alice").email]
    listed = {
        p["code"]: p
        for p in hw.client("dan").get(f"{V}permissions?page_size=100").json()["results"]
    }
    assert listed["hr.field.manage"]["sensitive"] is True
    # The Administrator role does not carry it.
    assert "hr.field.manage" not in hw.client("dan").get(f"{V}me").json()["permissions"]


# --- S1 ---------------------------------------------------------------------------------------


@pytest.fixture
def photo(hw: HrWorld) -> HrFieldSection:
    section = HrFieldSection.objects.get(key="personal")
    config.create_field(
        {
            "label": "Photo ID",
            "key": "photo_id",
            "field_type": "file",
            "section_id": str(section.pk),
        }
    )
    hw.grant("bob", VIEW, UPDATE)
    return section


def save_file(hw: HrWorld, value: str | None) -> Any:
    return hw.client("bob").put(
        f"{V}hr/employees/{hw.emp('dina').pk}/values",
        {"values": {"photo_id": value}},
        format="json",
    )


def photo_of(response: Any) -> dict[str, Any]:
    found = {f["key"]: f for s in response.json()["sections"] for f in s["fields"]}
    return dict(found["photo_id"])


def new_file(hw: HrWorld) -> str:
    return str(upload(hw, "bob", purpose="hr.field_file").json()["id"])


def test_clearing_a_file_value_retires_the_file(hw: HrWorld, photo: Any) -> None:
    first = new_file(hw)
    assert save_file(hw, first).status_code == 200
    assert hw.client("bob").get(f"{V}files/{first}").status_code == 200
    cleared = save_file(hw, None)
    assert cleared.status_code == 200
    assert photo_of(cleared)["value"] is None and photo_of(cleared)["file"] is None
    # Not even the uploader can fetch it any more.
    assert hw.client("bob").get(f"{V}files/{first}").status_code == 404
    assert hw.client("dina").get(f"{V}files/{first}").status_code == 404
    assert FileObject.objects.get(pk=first).status == "purged"
    assert not FileLink.objects.filter(file__pk=first).exists()
    entry = AuditEntry.objects.get(action="file.retire")
    assert entry.entity_id == first and "scan" not in str(entry.changes)
    again = hw.client("bob").get(f"{V}hr/employees/{hw.emp('dina').pk}/profile")
    assert photo_of(again)["file"] is None


def test_replacing_a_file_value_retires_the_previous_file(hw: HrWorld, photo: Any) -> None:
    first, second = new_file(hw), new_file(hw)
    save_file(hw, first)
    replaced = save_file(hw, second)
    assert replaced.status_code == 200
    assert photo_of(replaced)["file"]["id"] == second
    assert hw.client("bob").get(f"{V}files/{first}").status_code == 404
    assert hw.client("bob").get(f"{V}files/{second}").status_code == 200
    assert FileObject.objects.get(pk=first).status == "purged"


def test_the_profile_shows_only_the_file_the_value_names(hw: HrWorld, photo: Any) -> None:
    first, stray = new_file(hw), new_file(hw)
    save_file(hw, first)
    row = HrField.objects.get(key="photo_id").values.get()
    FileLink.objects.create(
        file=FileObject.objects.get(pk=stray),
        owner_module="hr",
        owner_type="hr.field_value",
        owner_id=str(row.pk),
        purpose="hr.field_file",
    )
    shown = hw.client("bob").get(f"{V}hr/employees/{hw.emp('dina').pk}/profile")
    assert photo_of(shown)["file"]["id"] == first


def test_a_retired_file_is_deleted_from_the_store_after_commit(
    hw: HrWorld, photo: Any, django_capture_on_commit_callbacks: Any, files_dir: Path
) -> None:
    first = new_file(hw)
    save_file(hw, first)
    key = FileObject.objects.get(pk=first).storage_key
    assert (files_dir / key).exists()
    with django_capture_on_commit_callbacks(execute=True):
        save_file(hw, None)
    assert not (files_dir / key).exists()


# --- dry run ----------------------------------------------------------------------------------


def test_the_dry_run_checks_that_a_file_exists_and_is_the_callers(hw: HrWorld, photo: Any) -> None:
    HrField.objects.filter(key="photo_id").update(on_onboarding=True)
    url = f"{V}hr/values/validate"
    mine = new_file(hw)
    ok = hw.client("bob").post(url, {"values": {"photo_id": mine}}, format="json")
    assert ok.status_code == 200, ok.content
    ghost = hw.client("bob").post(
        url, {"values": {"photo_id": "0194c4a2-8b1e-7f00-8a3c-123456789abc"}}, format="json"
    )
    assert ghost.status_code == 400
    assert ghost.json()["error"]["details"][0]["field"] == "values.photo_id"
    hw.grant("alice", VIEW, UPDATE)
    theirs = hw.client("alice").post(url, {"values": {"photo_id": mine}}, format="json")
    assert theirs.status_code == 400


# --- S4 ---------------------------------------------------------------------------------------


def test_the_administrator_sees_no_hr_value_in_the_audit_log(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, UPDATE, PRIVATE_VIEW, ("hr.private.update", "organization"))
    saved = hw.client("bob").put(
        f"{V}hr/employees/{hw.emp('dina').pk}/values",
        {"values": {"gender": "female", "national_id": "NID-4242", "marital_status": "single"}},
        format="json",
    )
    assert saved.status_code == 200, saved.content
    shown = hw.client("dan").get(f"{V}audit-entries?action=hr_profile.update")
    assert shown.status_code == 200 and shown.json()["results"]
    text = str(shown.json())
    for secret in ("female", "NID-4242", "single"):
        assert secret not in text
    changes = shown.json()["results"][0]["changes"]
    assert set(changes) == {"gender", "national_id", "marital_status"}


# --- S6 / S7 ----------------------------------------------------------------------------------


def test_saving_returns_the_profile_only_to_a_caller_who_may_view_it(hw: HrWorld) -> None:
    url = f"{V}hr/employees/{hw.emp('dina').pk}/values"
    hw.grant("bob", UPDATE)  # may save but not view
    blind = hw.client("bob").put(url, {"values": {"gender": "male"}}, format="json")
    assert blind.status_code == 200 and blind.json() == {"changed": 1}
    hw.grant("carol", UPDATE, VIEW)
    sighted = hw.client("carol").put(url, {"values": {"gender": "female"}}, format="json")
    assert sighted.status_code == 200 and "sections" in sighted.json()
    # Viewing one's own profile only does not reach someone else's.
    hw.grant("alice", UPDATE, ("hr.profile.view", "own"))
    other = hw.client("alice").put(url, {"values": {"gender": "male"}}, format="json")
    assert other.status_code == 200 and other.json() == {"changed": 1}


def test_a_label_that_is_sent_must_not_be_empty(hw: HrWorld) -> None:
    for bad in ("", "   "):
        with pytest.raises(ValidationFailed):
            config.update_field(HrField.objects.get(key="gender").pk, {"label": bad})
    hw.grant("bob", FIELD_MANAGE)
    response = hw.client("bob").patch(field_url("gender", hw), {"label": ""}, format="json")
    assert response.status_code == 400
    assert HrField.objects.get(key="gender").label


# --- S2: notification links ---------------------------------------------------------------------


def test_onboarding_notifications_link_to_the_right_screens(hw: HrWorld) -> None:
    hw.grant("bob", MANAGE)
    onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    links = {n.recipient_id: n.link for n in Notification.objects.filter(source_module="hr")}
    for who in ("carol", "dina", "alice"):
        assert links[hw.user(who).pk] == "/my-hr?tab=tasks"
    assert links[hw.user("bob").pk] == f"/employees/{hw.emp('dina').pk}?tab=onboarding"


def test_my_tasks_work_for_an_account_without_an_employee(hw: HrWorld) -> None:
    User.objects.filter(pk=hw.user("bob").pk).update(employee=None)
    hw.grant("bob", MANAGE)
    onboarding.start_checklist(hw.emp("dina").pk, template(hw).pk, actor=SYSTEM_ACTOR)
    response = hw.client("bob").get(f"{V}hr/me/onboarding/tasks")
    assert response.status_code == 200
    assert [t["title"] for t in response.json()] == ["Prepare laptop"]


# --- S5: concurrency ----------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_two_people_finishing_the_last_two_tasks_complete_the_checklist(hw: HrWorld) -> None:
    hw.grant("bob", MANAGE)
    kind = onboarding.create_template(
        {
            "name": "Two",
            "tasks": [
                {"title": "One", "assignee_rule": "hr"},
                {"title": "Two", "assignee_rule": "hr"},
            ],
        }
    )
    checklist = onboarding.start_checklist(hw.emp("dina").pk, kind.pk, actor=SYSTEM_ACTOR)
    tasks = list(checklist.tasks.order_by("order"))
    bob = hw.user("bob")
    barrier = threading.Barrier(2)
    failures: list[BaseException] = []

    def tick(task_id: Any) -> None:
        try:
            barrier.wait(timeout=10)
            onboarding.update_task(
                task_id, {"done": True, "note": "Done"}, user=bob, manages=True, actor=SYSTEM_ACTOR
            )
        except BaseException as exc:  # noqa: BLE001 - reported below
            failures.append(exc)
        finally:
            connections.close_all()

    threads = [threading.Thread(target=tick, args=(t.pk,)) for t in tasks]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert not failures
    checklist.refresh_from_db()
    assert checklist.status == "complete"
    assert AuditEntry.objects.filter(action="onboarding_checklist.complete").count() == 1


@pytest.mark.django_db(transaction=True)
def test_a_double_start_creates_one_checklist_and_one_conflict(hw: HrWorld) -> None:
    kind = template(hw)
    results: list[str] = []
    barrier = threading.Barrier(2)

    def start() -> None:
        try:
            barrier.wait(timeout=10)
            onboarding.start_checklist(hw.emp("dina").pk, kind.pk, actor=SYSTEM_ACTOR)
            results.append("started")
        except Conflict:
            results.append("conflict")
        finally:
            connections.close_all()

    threads = [threading.Thread(target=start) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)
    assert sorted(results) == ["conflict", "started"]
    assert OnboardingChecklist.objects.filter(status="in_progress").count() == 1


def test_the_database_allows_one_open_checklist_per_employee_and_template(hw: HrWorld) -> None:
    kind = template(hw)
    first = onboarding.start_checklist(hw.emp("dina").pk, kind.pk, actor=SYSTEM_ACTOR)
    with pytest.raises(IntegrityError), transaction.atomic():
        OnboardingChecklist.objects.create(
            employee_id=first.employee_id,
            template=kind,
            template_name="x",
            started_on=first.started_on,
        )
    first.status = "complete"
    first.save()
    onboarding.start_checklist(hw.emp("dina").pk, kind.pk, actor=SYSTEM_ACTOR)  # allowed again


def test_unticking_a_task_of_a_finished_checklist_is_refused_while_another_run_is_open(
    hw: HrWorld,
) -> None:
    hw.grant("bob", MANAGE)
    bob = hw.user("bob")
    kind = onboarding.create_template(
        {"name": "One", "tasks": [{"title": "Only", "assignee_rule": "hr"}]}
    )
    first = onboarding.start_checklist(hw.emp("dina").pk, kind.pk, actor=SYSTEM_ACTOR)
    task = first.tasks.get()
    onboarding.update_task(
        task.pk, {"done": True, "note": "Done"}, user=bob, manages=True, actor=SYSTEM_ACTOR
    )
    first.refresh_from_db()
    assert first.status == "complete"
    onboarding.start_checklist(hw.emp("dina").pk, kind.pk, actor=SYSTEM_ACTOR)
    response = hw.client("bob").patch(
        f"{V}hr/onboarding/tasks/{task.pk}", {"done": False}, format="json"
    )
    assert response.status_code == 409
    first.refresh_from_db()
    task.refresh_from_db()
    assert first.status == "complete" and task.done_at is not None
    assert not AuditEntry.objects.filter(action="onboarding_checklist.reopen").exists()


def test_a_finished_checklist_still_reopens_when_nothing_else_is_open(hw: HrWorld) -> None:
    hw.grant("bob", MANAGE)
    bob = hw.user("bob")
    kind = onboarding.create_template(
        {"name": "One", "tasks": [{"title": "Only", "assignee_rule": "hr"}]}
    )
    first = onboarding.start_checklist(hw.emp("dina").pk, kind.pk, actor=SYSTEM_ACTOR)
    task = first.tasks.get()
    onboarding.update_task(
        task.pk, {"done": True, "note": "Done"}, user=bob, manages=True, actor=SYSTEM_ACTOR
    )
    onboarding.update_task(task.pk, {"done": False}, user=bob, manages=True, actor=SYSTEM_ACTOR)
    first.refresh_from_db()
    assert first.status == "in_progress"


# --- query counts -------------------------------------------------------------------------------


def _grow_hr(hw: HrWorld, count: int, start: int) -> None:
    for index in range(start, start + count):
        kind = config.create_document_type({"name": f"Kind {index}"})
        for who in ("dina", "carol"):
            created = upload(hw, "bob")
            hw.client("bob").post(
                f"{V}hr/employees/{hw.emp(who).pk}/documents",
                {
                    "document_type_id": str(kind.pk),
                    "title": f"Doc {index}",
                    "file_id": created.json()["id"],
                    "expires_on": "2031-03-20",
                },
                format="json",
            )
        hw.client("bob").post(
            f"{V}hr/employees/{hw.emp('dina').pk}/history",
            {"kind": "note", "effective_date": "2031-03-01", "text": f"Note {index}"},
            format="json",
        )
        made = onboarding.create_template(
            {
                "name": f"List {index}",
                "tasks": [
                    {"title": "T", "assignee_rule": "hr"},
                    {"title": "U", "assignee_rule": "employee"},
                ],
            }
        )
        onboarding.start_checklist(hw.emp("dina").pk, made.pk, actor=SYSTEM_ACTOR)


@pytest.mark.parametrize(
    "path",
    [
        "hr/employees/{dina}/documents",
        "hr/employees/{dina}/history",
        "hr/employees/{dina}/onboarding",
        "hr/me/onboarding/tasks",
        "hr/documents/expiring?days=365",
    ],
)
def test_hr_lists_do_not_grow_with_the_data(hw: HrWorld, path: str) -> None:
    hw.grant(
        "bob",
        VIEW,
        DOCUMENT_VIEW,
        DOCUMENT_MANAGE,
        ("hr.history.view", "organization"),
        ("hr.history.manage", "organization"),
        ("hr.onboarding.view", "organization"),
        MANAGE,
    )
    url = f"{V}{path.format(dina=hw.emp('dina').pk)}"
    client = hw.client("bob")
    _grow_hr(hw, 1, 0)
    client.get(url)

    def count() -> int:
        with CaptureQueriesContext(connection) as queries:
            assert client.get(url).status_code == 200
        return len(queries)

    before = count()
    _grow_hr(hw, 6, 1)
    assert count() == before


# --- S8 -----------------------------------------------------------------------------------------


def test_the_reroute_runs_hourly_as_a_periodic_job() -> None:
    from orgflow.modules.jobs import registry

    spec = registry.get("approvals.reroute_unavailable")
    assert spec is not None and spec.every == dt.timedelta(hours=1) and spec.module == "approvals"
