"""Equipment register and onboarding tasks that finish by evidence (PO decision 2026-12-21 08:12):
equipment CRUD and scope, the unique serial among issued items, equipment / account / document /
profile tasks finishing and reopening by themselves, the completion note of a manual task and its
evidence file, and the data command that splits the old demo tasks."""

from io import StringIO
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command

from orgflow.common.errors import ValidationFailed
from orgflow.modules.accounts import interface as accounts
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.hr import config, onboarding
from orgflow.modules.hr.models import (
    EmployeeEquipment,
    OnboardingChecklist,
    OnboardingTask,
    OnboardingTaskTemplate,
    OnboardingTemplate,
)
from tests.hr_world import HrWorld, V
from tests.test_files import PDF

pytestmark = pytest.mark.django_db
ONBOARDING = (("hr.onboarding.view", "organization"), ("hr.onboarding.manage", "organization"))
EQUIPMENT = (("hr.equipment.view", "organization"), ("hr.equipment.manage", "organization"))
DOCS = (("hr.document.view", "organization"), ("hr.document.manage", "organization"))
LAPTOP = {
    "kind": "laptop",
    "make_model": "Dell Latitude 5440",
    "serial_or_tag": "DL5440-ZJ-0091",
    "issued_on": "2026-11-21",
    "condition": "new",
}


def staff(hw: HrWorld) -> None:
    hw.grant("bob", *ONBOARDING, *EQUIPMENT, *DOCS)


def equipment_url(hw: HrWorld, who: str, tail: str = "") -> str:
    return f"{V}hr/employees/{hw.emp(who).pk}/equipment{tail}"


def checklist_for(hw: HrWorld, who: str, tasks: list[dict[str, Any]]) -> OnboardingChecklist:
    template = onboarding.create_template({"name": f"T-{who}-{len(tasks)}", "tasks": tasks})
    return onboarding.start_checklist(hw.emp(who).pk, template.pk)


def done_by_title(hw: HrWorld, who: str, viewer: str = "bob") -> dict[str, dict[str, Any]]:
    response = hw.client(viewer).get(f"{V}hr/employees/{hw.emp(who).pk}/onboarding")
    assert response.status_code == 200, response.content
    return {t["title"]: t for c in response.json() for t in c["tasks"]}


# --- equipment ----------------------------------------------------------------------------------


def test_equipment_is_recorded_edited_and_returned(hw: HrWorld) -> None:
    staff(hw)
    bob = hw.client("bob")
    created = bob.post(equipment_url(hw, "dina"), LAPTOP, format="json")
    assert created.status_code == 201, created.content
    item = created.json()
    assert item["status"] == "issued" and item["make_model"] == "Dell Latitude 5440"
    changed = bob.patch(
        equipment_url(hw, "dina", f"/{item['id']}"), {"note": "Charger"}, format="json"
    )
    assert changed.json()["note"] == "Charger"
    back = bob.patch(
        equipment_url(hw, "dina", f"/{item['id']}"),
        {"returned_on": "2026-12-01", "return_note": "Scratched lid"},
        format="json",
    )
    assert back.json()["status"] == "returned" and back.json()["return_note"] == "Scratched lid"
    listed = bob.get(equipment_url(hw, "dina")).json()
    assert [e["id"] for e in listed] == [item["id"]]
    actions = set(
        AuditEntry.objects.filter(entity_type="hr.equipment").values_list("action", flat=True)
    )
    assert {"hr_equipment.create", "hr_equipment.update", "hr_equipment.return"} <= actions
    early = bob.patch(
        equipment_url(hw, "dina", f"/{item['id']}"), {"returned_on": "2026-01-01"}, format="json"
    )
    assert early.status_code == 400


def test_equipment_validates_its_choices(hw: HrWorld) -> None:
    staff(hw)
    bob = hw.client("bob")
    for bad in (
        {**LAPTOP, "kind": "boat"},
        {**LAPTOP, "condition": "broken"},
        {**LAPTOP, "make_model": " "},
        {**LAPTOP, "issued_on": "yesterday"},
        {**LAPTOP, "returned_on": "2026-12-01"},
        {**LAPTOP, "surprise": 1},
    ):
        assert bob.post(equipment_url(hw, "dina"), bad, format="json").status_code == 400
    assert bob.post(equipment_url(hw, "dina"), {"kind": "laptop"}, format="json").status_code == 400


def test_equipment_follows_scope_and_the_employee_sees_only_their_own(hw: HrWorld) -> None:
    hw.grant("bob", *EQUIPMENT)
    hw.grant("carol", ("hr.equipment.view", "department"))  # Backend only
    bob = hw.client("bob")
    own = bob.post(equipment_url(hw, "carol"), LAPTOP, format="json").json()
    bob.post(equipment_url(hw, "dina"), {**LAPTOP, "serial_or_tag": "OTHER-1"}, format="json")
    carol = hw.client("carol")
    assert carol.get(equipment_url(hw, "carol")).status_code == 200
    assert carol.get(equipment_url(hw, "dina")).status_code == 404  # Mobile: out of scope
    assert carol.post(equipment_url(hw, "carol"), LAPTOP, format="json").status_code == 403
    assert (
        carol.patch(
            equipment_url(hw, "carol", f"/{own['id']}"), {"note": "x"}, format="json"
        ).status_code
        == 403
    )
    mine = hw.client("dina").get(f"{V}hr/me/equipment").json()
    assert [e["serial_or_tag"] for e in mine] == ["OTHER-1"]
    assert hw.client("dina").get(equipment_url(hw, "dina")).status_code == 403
    # An item of another employee is not reachable through this employee's URL.
    wrong = bob.patch(equipment_url(hw, "dina", f"/{own['id']}"), {"note": "x"}, format="json")
    assert wrong.status_code == 404


def test_the_administrator_holds_no_equipment_permission(hw: HrWorld) -> None:
    from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE

    assert not {"hr.equipment.view", "hr.equipment.manage"} & set(ADMINISTRATOR_BASELINE)


def test_a_serial_is_issued_to_one_person_at_a_time(hw: HrWorld) -> None:
    staff(hw)
    bob = hw.client("bob")
    first = bob.post(equipment_url(hw, "dina"), LAPTOP, format="json").json()
    same = bob.post(
        equipment_url(hw, "carol"), {**LAPTOP, "serial_or_tag": "dl5440-zj-0091"}, format="json"
    )
    assert same.status_code == 400
    detail = same.json()["error"]["details"][0]
    assert detail["code"] == "IN_USE" and detail["field"] == "serial_or_tag"
    assert "Dina" not in same.text and "carol" not in same.text.lower()
    bob.patch(
        equipment_url(hw, "dina", f"/{first['id']}"), {"returned_on": "2026-12-02"}, format="json"
    )
    again = bob.post(equipment_url(hw, "carol"), LAPTOP, format="json")
    assert again.status_code == 201
    # Un-returning the first record while the second is out is refused.
    undo = bob.patch(
        equipment_url(hw, "dina", f"/{first['id']}"), {"returned_on": None}, format="json"
    )
    assert undo.status_code == 400


# --- tasks that finish by evidence ----------------------------------------------------------------


def test_an_equipment_task_finishes_with_the_recorded_laptop_and_reopens(hw: HrWorld) -> None:
    staff(hw)
    checklist_for(
        hw,
        "dina",
        [
            {
                "title": "Laptop",
                "assignee_rule": "hr",
                "kind": "equipment",
                "equipment_kind": "laptop",
            },
            {"title": "Other", "assignee_rule": "hr"},
        ],
    )
    bob = hw.client("bob")
    assert done_by_title(hw, "dina")["Laptop"]["done_at"] is None
    phone = bob.post(
        equipment_url(hw, "dina"),
        {**LAPTOP, "kind": "phone", "serial_or_tag": "PH-1", "make_model": "Pixel"},
        format="json",
    ).json()
    assert done_by_title(hw, "dina")["Laptop"]["done_at"] is None  # a phone is not a laptop
    laptop = bob.post(equipment_url(hw, "dina"), LAPTOP, format="json").json()
    task = done_by_title(hw, "dina")["Laptop"]
    assert task["done_at"] is not None and task["done_by"] is None
    assert task["evidence"]["equipment"]["serial_or_tag"] == "DL5440-ZJ-0091"
    assert OnboardingChecklist.objects.get().status == "in_progress"
    bob.patch(
        equipment_url(hw, "dina", f"/{laptop['id']}"), {"returned_on": "2026-12-03"}, format="json"
    )
    reopened = done_by_title(hw, "dina")["Laptop"]
    assert reopened["done_at"] is None
    assert OnboardingChecklist.objects.get().status == "in_progress"
    assert phone["status"] == "issued"


def test_an_equipment_task_without_a_kind_accepts_any_equipment(hw: HrWorld) -> None:
    staff(hw)
    checklist_for(hw, "dina", [{"title": "Kit", "assignee_rule": "hr", "kind": "equipment"}])
    hw.client("bob").post(
        equipment_url(hw, "dina"),
        {**LAPTOP, "kind": "id_card", "serial_or_tag": "ID-9"},
        format="json",
    )
    assert done_by_title(hw, "dina")["Kit"]["done_at"] is not None


def test_an_account_task_follows_the_active_sign_in_account(hw: HrWorld) -> None:
    staff(hw)
    employee = hw.emp("fin")
    checklist_for(
        hw,
        "fin",
        [
            {"title": "Account", "assignee_rule": "hr", "kind": "account"},
            {"title": "Other", "assignee_rule": "hr"},
        ],
    )
    assert done_by_title(hw, "fin")["Account"]["done_at"] is None
    created = accounts.create_user(
        {"email": "fin@example.test", "display_name": "Fin", "employee_id": str(employee.pk)}
    )
    task = done_by_title(hw, "fin")["Account"]
    assert task["done_at"] is not None and task["evidence"]["account_email"] == "fin@example.test"
    accounts.deactivate_user(created.user.pk)
    assert done_by_title(hw, "fin")["Account"]["done_at"] is None
    accounts.reactivate_user(created.user.pk)
    assert done_by_title(hw, "fin")["Account"]["done_at"] is not None


def test_my_tasks_settle_an_account_task_made_in_the_meantime(hw: HrWorld) -> None:
    staff(hw)
    checklist_for(hw, "fin", [{"title": "Account", "assignee_rule": "hr", "kind": "account"}])
    mine = hw.client("bob").get(f"{V}hr/me/onboarding/tasks").json()
    assert [t["title"] for t in mine] == ["Account"]
    accounts.create_user({"email": "fin@example.test", "employee_id": str(hw.emp("fin").pk)})
    assert hw.client("bob").get(f"{V}hr/me/onboarding/tasks").json() == []


def test_a_document_task_finishes_with_the_uploaded_document(hw: HrWorld) -> None:
    staff(hw)
    contract = config.create_document_type({"name": "Signed employment contract"})
    other = config.create_document_type({"name": "Certificate"})
    checklist_for(
        hw,
        "dina",
        [
            {
                "title": "Contract",
                "assignee_rule": "hr",
                "kind": "document",
                "document_type_id": str(contract.pk),
            },
            {"title": "Other", "assignee_rule": "hr"},
        ],
    )
    bob = hw.client("bob")

    def add(type_id: Any) -> Any:
        uploaded = bob.post(
            f"{V}files",
            {
                "file": SimpleUploadedFile("scan.pdf", PDF, content_type="application/pdf"),
                "purpose": "hr.document",
            },
            format="multipart",
        )
        return bob.post(
            f"{V}hr/employees/{hw.emp('dina').pk}/documents",
            {"document_type_id": str(type_id), "title": "Scan", "file_id": uploaded.json()["id"]},
            format="json",
        ).json()

    add(other.pk)
    assert done_by_title(hw, "dina")["Contract"]["done_at"] is None
    document = add(contract.pk)
    task = done_by_title(hw, "dina")["Contract"]
    assert task["done_at"] is not None and task["document_type"]["name"] == contract.name
    assert task["evidence"]["document"]["file"]["name"] == "scan.pdf"
    assert bob.delete(f"{V}hr/documents/{document['id']}").status_code == 204
    assert done_by_title(hw, "dina")["Contract"]["done_at"] is None


def test_a_document_task_needs_an_active_document_type(hw: HrWorld) -> None:
    for extra in ({}, {"document_type_id": "nope"}):
        with pytest.raises(ValidationFailed):
            onboarding.create_template(
                {
                    "name": "Bad",
                    "tasks": [{"title": "x", "assignee_rule": "hr", "kind": "document", **extra}],
                }
            )
    with pytest.raises(ValidationFailed):
        onboarding.create_template(
            {
                "name": "Bad2",
                "tasks": [
                    {
                        "title": "x",
                        "assignee_rule": "hr",
                        "kind": "equipment",
                        "equipment_kind": "car",
                    }
                ],
            }
        )


def test_the_task_copies_the_settings_of_its_template(hw: HrWorld) -> None:
    contract = config.create_document_type({"name": "Signed employment contract"})
    checklist = checklist_for(
        hw,
        "dina",
        [
            {"title": "A", "assignee_rule": "hr", "kind": "equipment", "equipment_kind": "laptop"},
            {
                "title": "B",
                "assignee_rule": "hr",
                "kind": "document",
                "document_type_id": str(contract.pk),
            },
        ],
    )
    tasks = {t.title: t for t in checklist.tasks.all()}
    assert tasks["A"].equipment_kind == "laptop" and tasks["B"].document_type_id == contract.pk


def test_a_manual_task_needs_a_note_and_keeps_its_evidence(hw: HrWorld) -> None:
    staff(hw)
    checklist_for(hw, "dina", [{"title": "Welcome", "assignee_rule": "hr"}])
    task = OnboardingTask.objects.get()
    bob = hw.client("bob")
    url = f"{V}hr/onboarding/tasks/{task.pk}"
    for bad in ({"done": True}, {"done": True, "note": "  "}, {"done": True, "note": "x" * 501}):
        refused = bob.patch(url, bad, format="json")
        assert refused.status_code == 400, bad
    assert refused.json()["error"]["details"][0]["field"] == "note"
    uploaded = bob.post(
        f"{V}files",
        {
            "file": SimpleUploadedFile("proof.pdf", PDF, content_type="application/pdf"),
            "purpose": "hr.onboarding_evidence",
        },
        format="multipart",
    )
    assert uploaded.status_code == 201, uploaded.content
    done = bob.patch(
        url, {"done": True, "note": "Met the team", "file_id": uploaded.json()["id"]}, format="json"
    )
    assert done.status_code == 200, done.content
    body = done.json()
    assert body["note"] == "Met the team" and body["done_by"]["id"] and body["done_at"]
    assert body["evidence"]["file"]["name"] == "proof.pdf"
    undone = bob.patch(url, {"done": False}, format="json").json()
    assert undone["done_at"] is None and undone["evidence"] is None
    updates = AuditEntry.objects.filter(entity_type="hr.onboarding_task", entity_id=task.pk)
    assert updates.count() == 2  # marked done, then undone: both stay in the audit trail
    assert "Met the team" in str([e.changes for e in updates])


def test_a_file_can_be_attached_only_to_a_done_manual_task(hw: HrWorld) -> None:
    staff(hw)
    checklist_for(hw, "dina", [{"title": "Welcome", "assignee_rule": "hr"}])
    task = OnboardingTask.objects.get()
    bob = hw.client("bob")
    uploaded = bob.post(
        f"{V}files",
        {
            "file": SimpleUploadedFile("proof.pdf", PDF, content_type="application/pdf"),
            "purpose": "hr.onboarding_evidence",
        },
        format="multipart",
    ).json()
    refused = bob.patch(
        f"{V}hr/onboarding/tasks/{task.pk}",
        {"note": "later", "file_id": uploaded["id"]},
        format="json",
    )
    assert refused.status_code == 400
    # Somebody with no onboarding task and no onboarding right cannot upload evidence at all.
    stranger = hw.client("alice").post(
        f"{V}files",
        {
            "file": SimpleUploadedFile("proof.pdf", PDF, content_type="application/pdf"),
            "purpose": "hr.onboarding_evidence",
        },
        format="multipart",
    )
    assert stranger.status_code == 403
    # The evidence file is not readable by a stranger.
    done = bob.patch(
        f"{V}hr/onboarding/tasks/{task.pk}",
        {"done": True, "note": "ok", "file_id": uploaded["id"]},
        format="json",
    )
    assert done.status_code == 200
    assert hw.client("alice").get(f"{V}files/{uploaded['id']}").status_code in (403, 404)
    assert bob.get(f"{V}files/{uploaded['id']}").status_code == 200


@pytest.mark.parametrize("kind", ["profile", "equipment", "account", "document"])
def test_marking_an_automatic_task_done_is_refused(hw: HrWorld, kind: str) -> None:
    staff(hw)
    extra: dict[str, Any] = {}
    if kind == "document":
        extra["document_type_id"] = str(config.create_document_type({"name": "Paper"}).pk)
    rule = "employee" if kind == "profile" else "hr"
    checklist_for(hw, "dina", [{"title": "Auto", "assignee_rule": rule, "kind": kind, **extra}])
    task = OnboardingTask.objects.get()
    for body in ({"done": True, "note": "x"}, {"done": False}):
        refused = hw.client("bob").patch(f"{V}hr/onboarding/tasks/{task.pk}", body, format="json")
        assert refused.status_code == 400
        detail = refused.json()["error"]["details"][0]
        assert detail["code"] == "AUTOMATIC_TASK" and "finishes by itself when" in detail["message"]


# --- the data command ---------------------------------------------------------------------------


def old_template() -> OnboardingTemplate:
    template = OnboardingTemplate.objects.create(name="Old", is_default=True)
    for order, (title, rule, offset) in enumerate(
        (
            ("Prepare laptop and accounts", "hr", 0),
            ("Welcome", "line_manager", 1),
            ("Collect signed contract and ID copy", "hr", 7),
        ),
        1,
    ):
        OnboardingTaskTemplate.objects.create(
            template=template,
            order=order * 10,
            title=title,
            assignee_rule=rule,
            due_offset_days=offset,
        )
    return template


def run_defaults() -> str:
    out = StringIO()
    call_command("hr_profile_defaults", stdout=out)
    return out.getvalue()


def test_the_data_command_splits_the_old_tasks_in_templates_and_running_checklists(
    hw: HrWorld,
) -> None:
    template = old_template()
    checklist = onboarding.start_checklist(hw.emp("dina").pk, template.pk)
    finished = onboarding.start_checklist(
        hw.emp("carol").pk, template.pk
    )  # one with a task already done
    OnboardingTask.objects.filter(
        checklist=finished, title="Collect signed contract and ID copy"
    ).update(done_at=checklist.created_at, kind="manual")
    printed = run_defaults()
    assert "Prepare a laptop" in printed and "Collect the signed contract" in printed
    titles = list(template.tasks.order_by("order").values_list("title", "kind"))
    assert titles == [
        ("Prepare a laptop", "equipment"),
        ("Create the sign-in account", "account"),
        ("Welcome", "manual"),
        ("Collect the signed contract", "document"),
        ("Collect the National ID copy", "document"),
    ]
    laptop = template.tasks.get(title="Prepare a laptop")
    assert laptop.equipment_kind == "laptop" and laptop.assignee_rule == "hr"
    contract = template.tasks.get(title="Collect the signed contract")
    assert (
        contract.document_type
        and contract.document_type.name == "Signed employment contract"
        and contract.due_offset_days == 7
    )
    national = template.tasks.get(title="Collect the National ID copy")
    assert national.document_type and national.document_type.name == "National ID copy"
    running = {t.title: t for t in checklist.tasks.all()}
    assert set(running) == {
        "Prepare a laptop",
        "Create the sign-in account",
        "Welcome",
        "Collect the signed contract",
        "Collect the National ID copy",
    }
    assert running["Create the sign-in account"].due_on == running["Prepare a laptop"].due_on
    assert (
        running["Collect the National ID copy"].due_on
        == running["Collect the signed contract"].due_on
    )
    assert running["Collect the National ID copy"].kind == "document"
    assert finished.tasks.filter(
        title="Collect signed contract and ID copy"
    ).exists()  # done: untouched
    again = run_defaults()
    assert "Nothing to change" in again
    assert checklist.tasks.count() == 5


def test_a_converted_running_task_finishes_by_evidence(hw: HrWorld) -> None:
    staff(hw)
    template = old_template()
    onboarding.start_checklist(hw.emp("dina").pk, template.pk)
    run_defaults()
    hw.client("bob").post(equipment_url(hw, "dina"), LAPTOP, format="json")
    assert done_by_title(hw, "dina")["Prepare a laptop"]["done_at"] is not None
    assert EmployeeEquipment.objects.count() == 1


# --- "not needed for this employee" (PO decision 2026-12-21 08:52) -------------------------------


def _waive(hw: HrWorld, task: OnboardingTask, body: dict[str, Any], who: str = "bob") -> Any:
    return hw.client(who).patch(f"{V}hr/onboarding/tasks/{task.pk}", body, format="json")


@pytest.mark.parametrize("kind", ["equipment", "account"])
def test_hr_closes_a_task_as_not_needed_with_a_reason_and_can_undo_it(
    hw: HrWorld, kind: str
) -> None:
    staff(hw)
    checklist_for(
        hw,
        "fin",
        [{"title": "Thing", "assignee_rule": "hr", "kind": kind, "equipment_kind": ""}],
    )
    task = OnboardingTask.objects.get()
    assert _waive(hw, task, {"not_needed": True}).status_code == 400
    blank = _waive(hw, task, {"not_needed": True, "reason": "   "})
    assert blank.status_code == 400
    assert blank.json()["error"]["details"][0]["code"] == "REASON_REQUIRED"
    ok = _waive(hw, task, {"not_needed": True, "reason": "Works from a shared kiosk"})
    assert ok.status_code == 200, ok.content
    shown = ok.json()["not_needed"]
    assert shown["reason"] == "Works from a shared kiosk" and shown["by"] is not None
    assert ok.json()["done_at"] is not None
    # the checklist can finish without the laptop / account
    assert OnboardingChecklist.objects.get().status == "complete"
    assert AuditEntry.objects.filter(action="onboarding_task.not_needed").count() == 1
    # evidence appearing later does not touch a waived task, and reads leave it alone
    assert done_by_title(hw, "fin")["Thing"]["not_needed"]["reason"]
    again = _waive(hw, task, {"not_needed": True, "reason": "x"})
    assert again.status_code == 409
    back = _waive(hw, task, {"not_needed": False})
    assert back.status_code == 200, back.content
    assert back.json()["not_needed"] is None and back.json()["done_at"] is None
    assert OnboardingChecklist.objects.get().status == "in_progress"
    assert AuditEntry.objects.filter(action="onboarding_task.needed_again").count() == 1
    assert _waive(hw, task, {"not_needed": False}).status_code == 409


def test_not_needed_is_for_hr_and_for_equipment_and_account_tasks_only(hw: HrWorld) -> None:
    staff(hw)
    checklist_for(
        hw,
        "dina",
        [
            {"title": "Laptop", "assignee_rule": "line_manager", "kind": "equipment"},
            {"title": "Manual", "assignee_rule": "hr"},
        ],
    )
    laptop = OnboardingTask.objects.get(title="Laptop")
    manual = OnboardingTask.objects.get(title="Manual")
    refused = _waive(hw, manual, {"not_needed": True, "reason": "No"})
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["code"] == "NOT_WAIVABLE"
    mixed = _waive(hw, laptop, {"not_needed": True, "reason": "No", "note": "x"})
    assert mixed.status_code == 400
    # a person who may act on the task but does not manage onboarding is refused (403)
    laptop.assignee_user = hw.user("carol")
    laptop.save()
    assert _waive(hw, laptop, {"not_needed": True, "reason": "No"}, who="carol").status_code == 403
    # a person outside the task is told nothing (404)
    assert _waive(hw, laptop, {"not_needed": True, "reason": "No"}, who="dina").status_code == 404


def test_a_waived_task_is_not_settled_by_evidence_and_is_not_marked_done_again(
    hw: HrWorld,
) -> None:
    staff(hw)
    checklist_for(
        hw,
        "dina",
        [
            {"title": "Laptop", "assignee_rule": "hr", "kind": "equipment"},
            {"title": "Other", "assignee_rule": "hr"},
        ],
    )
    task = OnboardingTask.objects.get(title="Laptop")
    assert _waive(hw, task, {"not_needed": True, "reason": "Uses own device"}).status_code == 200
    hw.client("bob").post(equipment_url(hw, "dina"), LAPTOP, format="json")
    shown = done_by_title(hw, "dina")["Laptop"]
    assert shown["not_needed"]["reason"] == "Uses own device"
    assert shown["evidence"] is None  # the waiver stands; the record is on the Equipment tab
    # undoing the waiver lets the evidence settle the task
    assert _waive(hw, task, {"not_needed": False}).status_code == 200
    assert done_by_title(hw, "dina")["Laptop"]["done_at"] is not None
