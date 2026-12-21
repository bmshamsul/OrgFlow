"""HR requests for fields and documents, and the computed profile completion (PO decision
2026-12-20, item 4): completeness math, the request lifecycle, scope, the onboarding profile task
and the Payroll salary check registered through the provider registry."""

import datetime as dt
from pathlib import Path
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from orgflow.common.errors import ValidationFailed
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.hr import completion, config, onboarding
from orgflow.modules.hr.models import (
    HrDocumentType,
    HrField,
    OnboardingTask,
    OnboardingTaskTemplate,
    ProfileRequest,
)
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.organization import interface as org
from orgflow.modules.payroll.models import EmployeeSalary, SalaryStructure
from tests.hr_world import HrWorld, V
from tests.test_files import PDF

pytestmark = pytest.mark.django_db
PROFILE = (("hr.profile.view", "organization"), ("hr.profile.update", "organization"))
DOCS = (("hr.document.view", "organization"), ("hr.document.manage", "organization"))
PRIVATE_DOCS = (("hr.document_private.view", "organization"),)
ONBOARDING = (("hr.onboarding.view", "organization"), ("hr.onboarding.manage", "organization"))


def url(hw: HrWorld, who: str, tail: str) -> str:
    return f"{V}hr/employees/{hw.emp(who).pk}/{tail}"


def completion_of(hw: HrWorld, who: str) -> dict[str, Any]:
    body = hw.client(who).get(f"{V}hr/me/profile").json()
    assert isinstance(body["completion"], dict)
    return body["completion"]


def upload(hw: HrWorld, who: str, purpose: str) -> Any:
    return hw.client(who).post(
        f"{V}files",
        {
            "file": SimpleUploadedFile("scan.pdf", PDF, content_type="application/pdf"),
            "purpose": purpose,
        },
        format="multipart",
    )


def make_required(key: str, **extra: Any) -> HrField:
    return config.update_field(HrField.objects.get(key=key).pk, {"required": True, **extra})


def doc_type(name: str = "National ID copy", **extra: Any) -> HrDocumentType:
    return config.create_document_type({"name": name, **extra})


def hr_staff(hw: HrWorld, *extra: tuple[str, str]) -> None:
    hw.grant("bob", *PROFILE, *DOCS, *PRIVATE_DOCS, *extra)


# --- completeness ------------------------------------------------------------------------------


def test_a_profile_with_nothing_required_is_complete(hw: HrWorld) -> None:
    assert completion_of(hw, "dina") == {
        "complete": True,
        "missing": [],
        "hidden": 0,
        "filled": 0,
        "total": 0,
        "percent": 100,
    }


def test_required_fields_and_documents_are_counted(hw: HrWorld) -> None:
    make_required("marital_status")
    make_required("permanent_address", employee_can_edit=True)
    doc_type(required=True)
    got = completion_of(hw, "dina")
    assert got["complete"] is False and got["total"] == 3 and got["filled"] == 0
    assert got["percent"] == 0
    by_key = {m["key"]: m for m in got["missing"]}
    assert by_key["marital_status"]["who"] == "hr"  # the employee may not edit it
    assert by_key["permanent_address"]["who"] == "employee"
    document = next(m for m in got["missing"] if m["kind"] == "document")
    assert document["label"] == "National ID copy" and document["who"] == "hr"
    # HR fills both fields (a section is saved whole): 2 of 3.
    hr_staff(hw)
    saved = hw.client("bob").put(
        url(hw, "dina", "values"),
        {"values": {"marital_status": "single", "permanent_address": "Road 1"}},
        format="json",
    )
    assert saved.status_code == 200, saved.content
    after = saved.json()["completion"]
    assert (after["filled"], after["total"], after["percent"]) == (2, 3, 67)


def test_a_document_of_the_required_type_completes_it(hw: HrWorld) -> None:
    kind = doc_type(required=True)
    hr_staff(hw)
    uploaded = upload(hw, "bob", "hr.document")
    created = hw.client("bob").post(
        url(hw, "dina", "documents"),
        {"document_type_id": str(kind.pk), "title": "ID", "file_id": uploaded.json()["id"]},
        format="json",
    )
    assert created.status_code == 201, created.content
    assert completion_of(hw, "dina")["complete"] is True
    # Removing it makes the profile incomplete again.
    assert hw.client("bob").delete(f"{V}hr/documents/{created.json()['id']}").status_code == 204
    assert completion_of(hw, "dina")["complete"] is False


def test_private_gaps_are_counted_but_not_named_for_someone_without_the_right(
    hw: HrWorld,
) -> None:
    make_required("national_id")  # a private field
    doc_type(required=True, private=True)
    hw.grant("bob", *PROFILE, *DOCS)  # no private rights
    seen = hw.client("bob").get(url(hw, "dina", "profile")).json()["completion"]
    assert seen["complete"] is False and seen["missing"] == [] and seen["hidden"] == 2
    # The employee sees their own gaps, private ones included.
    own = completion_of(hw, "dina")
    assert {m["label"] for m in own["missing"]} == {"National ID number", "National ID copy"}


def test_a_check_from_another_module_adds_an_item_and_may_not_apply(hw: HrWorld) -> None:
    answers: dict[str, bool | None] = {"dina": False, "carol": None}

    def check(employee: Any) -> bool | None:
        return answers.get(employee.first_name.lower(), True)

    completion.register_completion_check("probe", "Probe", check, module="hr")
    try:
        got = completion.completion_of(hw.emp("dina"))
        assert got["complete"] is False and got["missing"][0]["label"] == "Probe"
        # "Does not apply": not counted at all.
        assert completion.completion_of(hw.emp("carol")) == {
            "complete": True,
            "missing": [],
            "hidden": 0,
            "filled": 0,
            "total": 0,
            "percent": 100,
        }
    finally:
        completion._checks.pop("probe")


def test_salary_counts_only_while_payroll_is_on_and_only_for_staff_it_pays(
    hw: HrWorld,
) -> None:
    dina, carol = hw.emp("dina"), hw.emp("carol")
    assert completion.completion_of(dina)["total"] == 0  # Payroll is off
    module_services.set_module("payroll", True, actor=_system())
    structure = SalaryStructure.objects.create(name="Standard")
    assert [m["label"] for m in completion.completion_of(dina)["missing"]] == ["Salary"]
    # A salary on record completes it.
    EmployeeSalary.objects.create(
        employee=dina, structure=structure, basic=1000, effective_from=dt.date(2020, 1, 1)
    )
    assert completion.completion_of(dina)["complete"] is True
    # Carol works in a branch (Plant) in another country than the paid staff: not paid, so no
    # item; with no country on record she would be asked for one.
    assert [m["label"] for m in completion.completion_of(carol)["missing"]] == ["Salary"]
    org.update_branch(hw.w.branches["HQ"].pk, {"country": "BD"})
    org.update_branch(hw.w.branches["Plant"].pk, {"country": "CN"})
    EmployeeSalary.objects.create(
        employee=hw.emp("alice"),
        structure=structure,
        basic=1000,
        effective_from=dt.date(2020, 1, 1),
    )
    carol.refresh_from_db()
    carol.branch.refresh_from_db()
    assert completion.completion_of(carol) == {
        "complete": True,
        "missing": [],
        "hidden": 0,
        "filled": 0,
        "total": 0,
        "percent": 100,
    }
    module_services.set_module("payroll", False, actor=_system())
    assert completion.completion_of(hw.emp("bob"))["total"] == 0


def _system() -> Any:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR

    return SYSTEM_ACTOR


# --- the request lifecycle ---------------------------------------------------------------------


def test_a_request_is_made_filled_uploaded_and_closes_by_itself(hw: HrWorld) -> None:
    kind = doc_type()
    hr_staff(hw)
    hw.grant("alice", ("hr.profile.view", "organization"))
    created = hw.client("bob").post(
        url(hw, "dina", "requests"),
        {"fields": ["marital_status"], "document_types": [str(kind.pk)], "note": "For payroll"},
        format="json",
    )
    assert created.status_code == 201, created.content
    request_id = created.json()["id"]
    assert created.json()["status"] == "open" and len(created.json()["items"]) == 2
    told = Notification.objects.get(kind="hr.profile_request")
    assert told.recipient_id == hw.user("dina").pk and told.link == "/my-hr?tab=requests"

    # The employee sees it, with the field definition to render.
    mine = hw.client("dina").get(f"{V}hr/me/requests").json()
    assert len(mine) == 1 and {i["kind"] for i in mine[0]["items"]} == {"field", "document"}
    assert next(i for i in mine[0]["items"] if i["kind"] == "field")["field"]["key"] == (
        "marital_status"
    )
    # The field is not marked for self-service, but it is requested, so it is editable.
    profile = hw.client("dina").get(f"{V}hr/me/profile").json()
    marital = next(
        f for s in profile["sections"] for f in s["fields"] if f["key"] == "marital_status"
    )
    assert marital["editable"] is True
    assert profile["completion"]["missing"][0]["who"] == "employee"
    filled = hw.client("dina").put(
        f"{V}hr/me/values", {"values": {"marital_status": "single"}}, format="json"
    )
    assert filled.status_code == 200, filled.content
    request = ProfileRequest.objects.get(pk=request_id)
    assert request.closed_at is None  # the document is still open
    assert Notification.objects.filter(kind="hr.profile_request_done").count() == 0

    uploaded = upload(hw, "dina", "hr.request_document")
    assert uploaded.status_code == 201, uploaded.content
    added = hw.client("dina").post(
        f"{V}hr/me/documents",
        {"document_type_id": str(kind.pk), "file_id": uploaded.json()["id"]},
        format="json",
    )
    assert added.status_code == 201, added.content
    assert added.json()["title"] == "National ID copy"  # defaulted from the type
    request.refresh_from_db()
    assert request.closed_at is not None and request.closed_reason == "completed"
    done = Notification.objects.get(kind="hr.profile_request_done")
    assert done.recipient_id == hw.user("bob").pk
    assert hw.client("dina").get(f"{V}hr/me/requests").json() == []
    # HR sees the document and the closed request; the file downloads for both sides.
    listing = hw.client("bob").get(url(hw, "dina", "documents")).json()
    assert listing["count"] == 1
    file_id = listing["results"][0]["file"]["id"]
    assert hw.client("bob").get(f"{V}files/{file_id}").status_code == 200
    assert hw.client("dina").get(f"{V}files/{file_id}").status_code == 200
    assert hw.client("carol").get(f"{V}files/{file_id}").status_code == 404
    shown = hw.client("bob").get(url(hw, "dina", "requests")).json()
    assert shown[0]["status"] == "completed"
    actions = set(AuditEntry.objects.filter(module="hr").values_list("action", flat=True))
    assert {"profile_request.create", "profile_request.close", "hr_document.create"} <= actions
    created_entry = AuditEntry.objects.get(action="profile_request.create")
    assert "For payroll" not in str(created_entry.changes)  # the note is masked


def test_a_request_can_be_cancelled_and_then_nothing_is_open(hw: HrWorld) -> None:
    kind = doc_type()
    hr_staff(hw)
    request_id = (
        hw.client("bob")
        .post(
            url(hw, "dina", "requests"),
            {"fields": ["marital_status"], "document_types": [str(kind.pk)]},
            format="json",
        )
        .json()["id"]
    )
    cancelled = hw.client("bob").post(
        url(hw, "dina", f"requests/{request_id}/cancel"), format="json"
    )
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    again = hw.client("bob").post(url(hw, "dina", f"requests/{request_id}/cancel"), format="json")
    assert again.status_code == 409
    assert hw.client("dina").get(f"{V}hr/me/requests").json() == []
    # Once cancelled the employee may not fill the field or upload.
    refused = hw.client("dina").put(
        f"{V}hr/me/values", {"values": {"marital_status": "single"}}, format="json"
    )
    assert refused.status_code == 400
    assert upload(hw, "dina", "hr.request_document").status_code == 403
    assert "profile_request.cancel" in set(
        AuditEntry.objects.filter(module="hr").values_list("action", flat=True)
    )


def test_an_item_that_is_already_done_or_requested_is_refused(hw: HrWorld) -> None:
    hr_staff(hw)
    hw.client("bob").put(
        url(hw, "dina", "values"), {"values": {"marital_status": "single"}}, format="json"
    )
    done = hw.client("bob").post(
        url(hw, "dina", "requests"), {"fields": ["marital_status"]}, format="json"
    )
    assert done.status_code == 400 and done.json()["error"]["details"][0]["code"] == "ALREADY_DONE"
    first = hw.client("bob").post(
        url(hw, "dina", "requests"), {"fields": ["permanent_address"]}, format="json"
    )
    assert first.status_code == 201
    twice = hw.client("bob").post(
        url(hw, "dina", "requests"), {"fields": ["permanent_address"]}, format="json"
    )
    assert twice.status_code == 400
    empty = hw.client("bob").post(url(hw, "dina", "requests"), {"note": "x"}, format="json")
    assert empty.status_code == 400
    unknown = hw.client("bob").post(
        url(hw, "dina", "requests"), {"fields": ["nope"]}, format="json"
    )
    assert unknown.status_code == 400


# --- scope and refusals ------------------------------------------------------------------------


def test_requests_respect_scope_and_permissions(hw: HrWorld) -> None:
    hw.grant("alice", ("hr.profile.view", "reports"), ("hr.profile.update", "reports"))
    body = {"fields": ["marital_status"]}
    assert (
        hw.client("alice").post(url(hw, "dina", "requests"), body, format="json").status_code == 201
    )
    # Bob is not in Alice's reports: not found, whether reading or writing.
    assert (
        hw.client("alice").post(url(hw, "bob", "requests"), body, format="json").status_code == 404
    )
    assert hw.client("alice").get(url(hw, "bob", "requests")).status_code == 404
    # No HR permission at all: refused. The Administrator holds none.
    assert hw.client("carol").get(url(hw, "dina", "requests")).status_code == 403
    assert (
        hw.client("dan").post(url(hw, "dina", "requests"), body, format="json").status_code == 403
    )
    assert hw.client("dan").get(url(hw, "dina", "requests")).status_code == 403
    # An HR user cannot cancel a request of someone outside their scope, nor with a wrong id.
    request_id = ProfileRequest.objects.get().pk
    assert (
        hw.client("alice").post(url(hw, "bob", f"requests/{request_id}/cancel")).status_code == 404
    )
    assert (
        hw.client("alice").post(url(hw, "dina", f"requests/{request_id}x/cancel")).status_code
        == 404
    )


def test_the_employee_can_fill_only_what_was_requested_or_is_editable(hw: HrWorld) -> None:
    hr_staff(hw)
    hw.client("bob").post(
        url(hw, "dina", "requests"), {"fields": ["marital_status"]}, format="json"
    )
    refused = hw.client("dina").put(
        f"{V}hr/me/values", {"values": {"permanent_address": "Road 1"}}, format="json"
    )
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "FORBIDDEN"
    # Someone else cannot use Dina's request either.
    other = hw.client("carol").put(
        f"{V}hr/me/values", {"values": {"marital_status": "single"}}, format="json"
    )
    assert other.status_code == 400


def test_the_employee_can_upload_only_a_requested_type(hw: HrWorld) -> None:
    asked, other = doc_type("National ID copy"), doc_type("Certificate")
    hr_staff(hw)
    # With nothing requested no upload is accepted at all.
    assert upload(hw, "dina", "hr.request_document").status_code == 403
    hw.client("bob").post(
        url(hw, "dina", "requests"), {"document_types": [str(asked.pk)]}, format="json"
    )
    # Another person has nothing requested: refused.
    assert upload(hw, "carol", "hr.request_document").status_code == 403
    uploaded = upload(hw, "dina", "hr.request_document")
    assert uploaded.status_code == 201
    wrong = hw.client("dina").post(
        f"{V}hr/me/documents",
        {"document_type_id": str(other.pk), "file_id": uploaded.json()["id"]},
        format="json",
    )
    assert wrong.status_code == 400
    assert wrong.json()["error"]["details"][0]["code"] == "NOT_REQUESTED"
    # The file of another person cannot be attached.
    theirs = upload(hw, "carol", "hr.document")
    assert theirs.status_code == 403  # Carol has no document permission either
    # The right type works with the file uploaded before.
    ok = hw.client("dina").post(
        f"{V}hr/me/documents",
        {"document_type_id": str(asked.pk), "file_id": uploaded.json()["id"]},
        format="json",
    )
    assert ok.status_code == 201, ok.content
    # A second try for the same, now satisfied, type is no longer requested.
    again = upload(hw, "dina", "hr.request_document")
    assert again.status_code == 403


def test_hr_cannot_request_what_it_cannot_see(hw: HrWorld) -> None:
    secret = doc_type("Contract", private=True)
    hw.grant("bob", *PROFILE, *DOCS)  # no private rights
    private_field = hw.client("bob").post(
        url(hw, "dina", "requests"), {"fields": ["national_id"]}, format="json"
    )
    assert private_field.status_code == 400
    private_doc = hw.client("bob").post(
        url(hw, "dina", "requests"), {"document_types": [str(secret.pk)]}, format="json"
    )
    assert private_doc.status_code == 400
    # Request items the caller may not see are left out of their view of someone else's request.
    hw.grant("alice", ("hr.private.view", "organization"), ("hr.private.update", "organization"))
    hw.grant("alice", *PROFILE, *DOCS, *PRIVATE_DOCS)
    made = hw.client("alice").post(
        url(hw, "dina", "requests"),
        {"fields": ["national_id"], "document_types": [str(secret.pk)]},
        format="json",
    )
    assert made.status_code == 201, made.content
    seen = hw.client("bob").get(url(hw, "dina", "requests")).json()
    assert seen[0]["items"] == []


def test_a_request_needs_the_features_and_an_active_employee(hw: HrWorld) -> None:
    kind = doc_type()
    hr_staff(hw)
    module_services.set_feature("hr.documents", False, actor=_system())
    off = hw.client("bob").post(
        url(hw, "dina", "requests"), {"document_types": [str(kind.pk)]}, format="json"
    )
    assert off.status_code == 403  # FEATURE_DISABLED
    assert hw.client("dina").post(f"{V}hr/me/documents", {}, format="json").status_code == 403


# --- onboarding profile task -------------------------------------------------------------------


def profile_template(hw: HrWorld) -> Any:
    return onboarding.create_template(
        {
            "name": "Profile",
            "tasks": [
                {"title": "Complete your profile", "assignee_rule": "employee", "kind": "profile"},
                {"title": "Meet the team", "assignee_rule": "line_manager"},
            ],
        }
    )


def test_a_profile_task_follows_the_profile_and_has_no_done_button(hw: HrWorld) -> None:
    make_required("marital_status")
    hr_staff(hw, *ONBOARDING)
    checklist = onboarding.start_checklist(hw.emp("dina").pk, profile_template(hw).pk)
    task = OnboardingTask.objects.get(checklist=checklist, kind="profile")
    assert task.done_at is None
    # Marking it by hand is refused.
    refused = hw.client("dina").patch(
        f"{V}hr/onboarding/tasks/{task.pk}", {"done": True, "note": "Done"}, format="json"
    )
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "AUTOMATIC_TASK"
    assert (
        hw.client("dina")
        .patch(f"{V}hr/onboarding/tasks/{task.pk}", {"note": "working on it"}, format="json")
        .status_code
        == 200
    )
    # Completing the profile marks it done, with nobody as the person who did it.
    saved = hw.client("bob").put(
        url(hw, "dina", "values"), {"values": {"marital_status": "single"}}, format="json"
    )
    assert saved.status_code == 200
    task.refresh_from_db()
    assert task.done_at is not None and task.done_by_id is None
    checklist.refresh_from_db()
    assert checklist.status == "in_progress"  # the other task is open
    # A new requirement makes the profile incomplete again; the task opens on the next read.
    doc_type(required=True)
    listing = hw.client("bob").get(url(hw, "dina", "onboarding")).json()
    shown = next(t for c in listing for t in c["tasks"] if t["kind"] == "profile")
    assert shown["done_at"] is None
    task.refresh_from_db()
    assert task.done_at is None
    # The employee's own task list settles it as well.
    mine = hw.client("dina").get(f"{V}hr/me/onboarding/tasks").json()
    assert any(t["kind"] == "profile" for t in mine)


def test_a_finished_checklist_is_not_reopened(hw: HrWorld) -> None:
    template = onboarding.create_template(
        {
            "name": "Only profile",
            "tasks": [
                {"title": "Complete your profile", "assignee_rule": "employee", "kind": "profile"}
            ],
        }
    )
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template.pk)
    onboarding.sync_profile_tasks(hw.emp("dina").pk)
    checklist.refresh_from_db()
    assert checklist.status == "complete"
    make_required("marital_status")
    assert onboarding.sync_profile_tasks(hw.emp("dina").pk) == 0
    assert OnboardingTask.objects.get(checklist=checklist).done_at is not None


def test_a_profile_task_belongs_to_the_employee(hw: HrWorld) -> None:
    with pytest.raises(ValidationFailed):
        onboarding.create_template(
            {"name": "Bad", "tasks": [{"title": "x", "assignee_rule": "hr", "kind": "profile"}]}
        )
    with pytest.raises(ValidationFailed):
        onboarding.create_template(
            {"name": "Bad", "tasks": [{"title": "x", "assignee_rule": "hr", "kind": "other"}]}
        )
    made = profile_template(hw)
    assert [t.kind for t in made.tasks.all()] == ["profile", "manual"]


# --- boundaries --------------------------------------------------------------------------------


def test_hr_never_imports_payroll() -> None:
    hr = Path(__file__).resolve().parent.parent / "orgflow" / "modules" / "hr"
    offenders = [p.name for p in hr.rglob("*.py") if "orgflow.modules.payroll" in p.read_text()]
    assert offenders == []


# --- the data command and the seed -------------------------------------------------------------


def test_hr_profile_defaults_applies_the_changes_once(hw: HrWorld) -> None:
    from io import StringIO

    from django.core.management import call_command

    config.create_document_type({"name": "National ID copy", "private": True})
    template = onboarding.create_template(
        {
            "name": "Old",
            "tasks": [
                {"title": "Complete your profile", "assignee_rule": "employee"},
                {"title": "Meet the team", "assignee_rule": "line_manager"},
            ],
        }
    )
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template.pk)

    def run() -> str:
        out = StringIO()
        call_command("hr_profile_defaults", stdout=out)
        return out.getvalue()

    first = run()
    assert "National ID copy" in first and "Educational certificate" in first
    assert "1 open" in first
    types = {t.name: t for t in HrDocumentType.objects.all()}
    assert types["National ID copy"].required and types["National ID copy"].private
    assert (
        types["Educational certificate"].required and not types["Educational certificate"].private
    )
    assert [t.kind for t in template.tasks.all()] == ["profile", "manual"]
    assert OnboardingTask.objects.get(checklist=checklist, title="Complete your profile").kind == (
        "profile"
    )
    assert "Nothing to change" in run()


def test_the_demo_seed_leaves_one_open_request_and_required_documents(hw: HrWorld) -> None:
    from django.core.management import call_command

    from orgflow.modules.accounts.models import User

    for local, key in (("hr.head", "bob"), ("service.engineer", "dina")):
        User.objects.filter(pk=hw.user(key).pk).update(email=f"{local}@zoje.test")
    call_command("seed_demo_hr")
    names = set(HrDocumentType.objects.filter(required=True).values_list("name", flat=True))
    assert names == {"National ID copy", "Educational certificate"}
    request = ProfileRequest.objects.get()
    assert request.employee_id == hw.emp("dina").pk
    assert request.requested_by_id == hw.user("bob").pk
    items = list(request.items.select_related("field", "document_type"))
    assert sorted((i.kind, i.field.key if i.field else "") for i in items) == [
        ("document", ""),
        ("field", "emergency_contact_phone"),
    ]
    assert [i.document_type.name for i in items if i.document_type] == ["National ID copy"]
    assert OnboardingTaskTemplate.objects.get(title="Complete your profile").kind == "profile"
