"""Forms: audience, answer validation, approval with the chain of command, retiring fields and
choices, scoped reading, the CSV export and the module gate."""

from typing import Any

import pytest

from orgflow.common.errors import DependencyViolation, ModuleDisabled, ValidationFailed
from orgflow.modules.accounts.models import Role, UserRole
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.forms import services
from orgflow.modules.forms.models import Submission
from orgflow.modules.modules import services as module_services
from tests.authz_world import give, make_role
from tests.p4_world import P4World, V

FIELDS = [
    {"label": "Subject", "type": "text", "required": True},
    {
        "label": "Priority",
        "type": "single_choice",
        "options": [{"label": "Low"}, {"label": "High"}],
    },
    {
        "label": "Tags",
        "type": "multi_choice",
        "options": [{"label": "Laptop"}, {"label": "Network"}],
    },
    {"label": "Contact", "type": "email"},
    {"label": "Phone", "type": "phone"},
    {"label": "Needs by", "type": "date"},
    {"label": "Urgent", "type": "yes_no"},
]


def make_form(p4: P4World, **extra: Any) -> Any:
    return services.create_form(
        {"name": "IT support", "fields": FIELDS, **extra}, user=p4.user("bob")
    )


def values(**extra: Any) -> dict[str, Any]:
    return {
        "values": {
            "subject": "Screen broken",
            "priority": "high",
            "tags": ["laptop"],
            "contact": "dina@example.com",
            "needs_by": "2031-03-10",
            "urgent": True,
            **extra,
        }
    }


# --- managing forms --------------------------------------------------------------------------


def test_managers_create_change_and_delete_forms(p4: P4World) -> None:
    p4.grant("bob", ("forms.form.manage", "organization"))
    bob = p4.client("bob")
    made = bob.post(
        f"{V}forms",
        {"name": "Feedback", "fields": FIELDS[:2], "requires_approval": False},
        format="json",
    )
    assert made.status_code == 201, made.content
    body = made.json()
    assert body["audience"] == "everyone" and body["fields"][1]["options"][1]["value"] == "high"
    assert bob.post(f"{V}forms", {"name": "feedback"}, format="json").status_code == 409
    assert bob.post(f"{V}forms", {"name": "Bad", "audience": "x"}, format="json").status_code == 400
    assert (
        bob.post(
            f"{V}forms", {"name": "Bad2", "audience": "branches", "audience_ids": []}, format="json"
        ).status_code
        == 400
    )
    assert (
        bob.post(
            f"{V}forms",
            {"name": "Bad3", "audience": "departments", "audience_ids": ["nope"]},
            format="json",
        ).status_code
        == 400
    )
    assert bob.get(f"{V}forms").json()[0]["submission_count"] == 0
    changed = bob.patch(f"{V}forms/{body['id']}", {"description": "Tell us"}, format="json")
    assert changed.json()["description"] == "Tell us"
    assert bob.delete(f"{V}forms/{body['id']}").status_code == 204
    assert p4.client("dina").get(f"{V}forms").status_code == 403
    assert AuditEntry.objects.filter(action__startswith="form.").count() == 3


def test_the_audience_picker_lists_access_levels_but_not_the_administrator(p4: P4World) -> None:
    p4.grant("bob", ("forms.form.manage", "organization"))
    make_role("Supporters")
    names = [r["name"] for r in p4.client("bob").get(f"{V}forms/access-levels").json()]
    assert "Supporters" in names and "Administrator" not in names
    assert p4.client("dina").get(f"{V}forms/access-levels").status_code == 403


# --- audience --------------------------------------------------------------------------------


def test_everyone_with_the_permission_may_fill_an_open_form(p4: P4World) -> None:
    form = make_form(p4)
    names = {f["name"] for f in p4.client("dina").get(f"{V}forms/open").json()}
    assert names == {"IT support"}
    assert p4.client("dina").get(f"{V}forms/open/{form.pk}").json()["fields"][0]["key"] == "subject"
    nobody = p4.client("dan")  # the Administrator holds no form permission
    assert nobody.get(f"{V}forms/open").status_code == 403


@pytest.mark.parametrize(
    ("audience", "pick", "inside", "outside"),
    [
        ("departments", "Engineering", "dina", "bob"),  # Dina is in Mobile, below Engineering
        ("branches", "Plant", "carol", "dina"),
    ],
)
def test_audience_by_department_and_branch(
    p4: P4World, audience: str, pick: str, inside: str, outside: str
) -> None:
    source = p4.w.departments if audience == "departments" else p4.w.branches
    form = make_form(p4, audience=audience, audience_ids=[str(source[pick].pk)])
    assert p4.client(inside).get(f"{V}forms/open").json()[0]["name"] == "IT support"
    assert p4.client(outside).get(f"{V}forms/open").json() == []
    assert p4.client(outside).get(f"{V}forms/open/{form.pk}").status_code == 404
    assert (
        p4.client(outside).post(f"{V}forms/open/{form.pk}", values(), format="json").status_code
        == 404
    )


def test_audience_by_access_level(p4: P4World) -> None:
    role = make_role("Supporters")
    give(p4.user("carol"), role)
    form = make_form(p4, audience="access_levels", audience_ids=[str(role.pk)])
    assert [f["name"] for f in p4.client("carol").get(f"{V}forms/open").json()] == ["IT support"]
    assert p4.client("dina").get(f"{V}forms/open").json() == []
    assert p4.client("dina").get(f"{V}forms/open/{form.pk}").status_code == 404
    UserRole.objects.filter(user=p4.user("carol"), role=role).delete()
    assert p4.client("carol").get(f"{V}forms/open").json() == []
    assert Role.objects.filter(pk=role.pk).exists()


def test_closed_and_inactive_forms_are_not_offered(p4: P4World) -> None:
    form = make_form(p4)
    services.update_form(form.pk, {"accepts_submissions": False}, user=p4.user("bob"))
    assert p4.client("dina").get(f"{V}forms/open").json() == []
    services.update_form(
        form.pk, {"accepts_submissions": True, "is_active": False}, user=p4.user("bob")
    )
    assert p4.client("dina").get(f"{V}forms/open").json() == []


# --- answers ---------------------------------------------------------------------------------


def test_answers_are_validated(p4: P4World) -> None:
    form = make_form(p4)
    dina = p4.client("dina")
    url = f"{V}forms/open/{form.pk}"
    ok = dina.post(url, values(), format="json")
    assert ok.status_code == 201, ok.content
    body = ok.json()
    assert body["status"] == "submitted" and body["can_cancel"] is False
    answers = {a["label"]: a["value"] for a in body["answers"]}
    assert (
        answers["Priority"] == "High" and answers["Tags"] == "Laptop" and answers["Urgent"] == "Yes"
    )
    problems = dina.post(
        url,
        {
            "values": {
                "priority": "medium",
                "tags": ["ghost"],
                "contact": "nope",
                "needs_by": "tomorrow",
                "urgent": "yes",
                "ghost": 1,
            }
        },
        format="json",
    ).json()["error"]["details"]
    fields = {d["field"] for d in problems}
    assert fields == {
        "values.subject",
        "values.priority",
        "values.tags",
        "values.contact",
        "values.needs_by",
        "values.urgent",
        "values.ghost",
    }
    assert Submission.objects.count() == 1


def test_a_phone_number_is_normalised(p4: P4World) -> None:
    form = make_form(p4)
    done = p4.client("dina").post(
        f"{V}forms/open/{form.pk}", values(phone="+880 1712-345678"), format="json"
    )
    assert done.status_code == 201
    assert Submission.objects.get().values["phone"] == "+8801712345678"


def test_a_file_field_takes_an_uploaded_file(p4: P4World, files_dir: Any) -> None:
    from django.core.files.uploadedfile import SimpleUploadedFile

    form = services.create_form(
        {"name": "Docs", "fields": [{"label": "Scan", "type": "file", "required": True}]},
        user=p4.user("bob"),
    )
    png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"
        b"\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe\x02\xfe\xa7\x9a\x9b"
        b"\xfd\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    dina = p4.client("dina")
    upload = dina.post(
        f"{V}files",
        {"purpose": "forms.attachment", "file": SimpleUploadedFile("s.png", png)},
        format="multipart",
    )
    file_id = upload.json()["id"]
    made = dina.post(f"{V}forms/open/{form.pk}", {"values": {"scan": file_id}}, format="json")
    assert made.status_code == 201, made.content
    assert made.json()["attachments"][0]["name"] == "s.png"
    assert dina.get(f"{V}files/{file_id}").status_code == 200
    assert p4.client("fin").get(f"{V}files/{file_id}").status_code in (403, 404)
    again = dina.post(f"{V}forms/open/{form.pk}", {"values": {"scan": file_id}}, format="json")
    assert again.status_code == 400  # a file is attached once


# --- retiring --------------------------------------------------------------------------------


def test_fields_with_answers_keep_their_type_and_choices_are_retired(p4: P4World) -> None:
    form = make_form(p4)
    first = p4.client("dina").post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    fields = [dict(f) for f in services.get_form(form.pk).fields]  # type: ignore[union-attr]
    with pytest.raises(ValidationFailed) as removed:
        services.update_form(form.pk, {"fields": fields[:-1]}, user=p4.user("bob"))
    assert removed.value.details[0]["code"] == "IN_USE"
    retyped = [dict(f) for f in fields]
    retyped[0]["type"] = "long_text"
    with pytest.raises(ValidationFailed):
        services.update_form(form.pk, {"fields": retyped}, user=p4.user("bob"))
    fewer = [dict(f) for f in fields]
    fewer[1] = {**fewer[1], "options": fewer[1]["options"][:1]}
    with pytest.raises(ValidationFailed) as option:
        services.update_form(form.pk, {"fields": fewer}, user=p4.user("bob"))
    assert "retire it" in option.value.details[0]["message"]
    retired = [dict(f) for f in fields]
    retired[1]["options"] = [
        retired[1]["options"][0],
        {**retired[1]["options"][1], "retired": True},
    ]
    retired[2]["retired"] = True
    retired[0]["label"] = "What is wrong"
    services.update_form(form.pk, {"fields": retired}, user=p4.user("bob"))
    offered = p4.client("dina").get(f"{V}forms/open/{form.pk}").json()["fields"]
    assert "tags" not in {f["key"] for f in offered}
    bad = p4.client("dina").post(f"{V}forms/open/{form.pk}", values(), format="json")
    assert bad.status_code == 400  # "high" is retired
    ok = p4.client("dina").post(
        f"{V}forms/open/{form.pk}", {"values": {"subject": "x", "priority": "low"}}, format="json"
    )
    assert ok.status_code == 201
    # The old answers are still shown with their labels.
    detail = p4.client("dina").get(f"{V}forms/me/submissions/{first['id']}").json()
    assert {a["label"] for a in detail["answers"]} >= {"What is wrong", "Tags", "Priority"}
    with pytest.raises(DependencyViolation):
        services.delete_form(form.pk, user=p4.user("bob"))


# --- approval --------------------------------------------------------------------------------


def test_a_form_with_approval_goes_to_the_line_manager(p4: P4World) -> None:
    from orgflow.modules.approvals import services as engine

    form = make_form(p4, requires_approval=True)
    dina = p4.client("dina")
    sent = dina.post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    assert sent["status"] == "submitted" and sent["can_cancel"] and sent["approval_request_id"]
    carol = p4.client("carol")
    inbox = carol.get(f"{V}approvals/inbox").json()
    assert inbox["results"][0]["title"] == "IT support from Dina"
    detail = carol.get(f"{V}approvals/requests/{inbox['results'][0]['id']}").json()
    assert {f["label"] for f in detail["subject"]["fields"]} >= {"Subject", "Priority"}
    assert (
        carol.post(
            f"{V}approvals/requests/{inbox['results'][0]['id']}/approve", {}, format="json"
        ).status_code
        == 200
    )
    assert dina.get(f"{V}forms/me/submissions/{sent['id']}").json()["status"] == "approved"
    second = dina.post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    engine.decide(second["approval_request_id"], p4.user("carol"), "rejected", "No")
    assert dina.get(f"{V}forms/me/submissions/{second['id']}").json()["status"] == "rejected"
    third = dina.post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    cancelled = dina.post(f"{V}forms/me/submissions/{third['id']}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    assert carol.get(f"{V}approvals/inbox").json()["count"] == 0
    assert dina.post(f"{V}forms/me/submissions/{sent['id']}/cancel").status_code == 409
    assert {"form_submission.approve", "form_submission.reject", "form_submission.cancel"} <= set(
        AuditEntry.objects.values_list("action", flat=True)
    )


def test_approval_follows_the_chain_of_command(p4: P4World) -> None:
    from orgflow.modules.accounts.interface import deactivate_user
    from orgflow.modules.approvals.models import ApprovalRequest

    form = make_form(p4, requires_approval=True)
    deactivate_user(p4.user("carol").pk)
    sent = p4.client("dina").post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    step = ApprovalRequest.objects.get(pk=sent["approval_request_id"]).steps.get()
    assert step.approver is not None
    assert step.approver.email.startswith("alice")


def test_a_form_without_approval_is_final(p4: P4World) -> None:
    form = make_form(p4)
    sent = p4.client("dina").post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    assert sent["approval_request_id"] is None and sent["status"] == "submitted"
    assert p4.client("dina").post(f"{V}forms/me/submissions/{sent['id']}/cancel").status_code == 409


# --- reading submissions ---------------------------------------------------------------------


def test_submissions_are_read_by_the_submitter_and_scoped_viewers(p4: P4World) -> None:
    form = make_form(p4)
    sent = p4.client("dina").post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    fin = p4.client("fin").post(f"{V}forms/open/{form.pk}", values(), format="json").json()
    assert p4.client("dina").get(f"{V}forms/me/submissions").json()["count"] == 1
    assert p4.client("fin").get(f"{V}forms/me/submissions/{sent['id']}").status_code == 404
    p4.grant("carol", ("forms.submission.view", "reports"))
    carol = p4.client("carol")
    assert carol.get(f"{V}forms/submissions").json()["count"] == 1
    assert carol.get(f"{V}forms/submissions/{sent['id']}").status_code == 200
    assert carol.get(f"{V}forms/submissions/{fin['id']}").status_code == 404
    assert carol.get(f"{V}forms/submissions?form={form.pk}&status=approved").json()["count"] == 0
    assert p4.client("dina").get(f"{V}forms/submissions").status_code == 403
    assert p4.client("dan").get(f"{V}forms/submissions").status_code == 403


def test_managing_a_form_does_not_show_the_answers(p4: P4World) -> None:
    p4.grant("bob", ("forms.form.manage", "organization"))
    form = make_form(p4)
    p4.client("dina").post(f"{V}forms/open/{form.pk}", values(), format="json")
    assert p4.client("bob").get(f"{V}forms/submissions").status_code == 403


def test_csv_export_is_formula_safe_and_scoped(p4: P4World) -> None:
    form = make_form(p4)
    p4.client("dina").post(
        f"{V}forms/open/{form.pk}", values(subject="=HYPERLINK(1)"), format="json"
    )
    p4.client("fin").post(f"{V}forms/open/{form.pk}", values(subject="Other"), format="json")
    p4.grant("carol", ("forms.submission.view", "reports"))
    export = p4.client("carol").get(f"{V}forms/submissions/export?form={form.pk}")
    text = export.content.decode()
    assert export.status_code == 200 and export["Content-Type"].startswith("text/csv")
    assert "'=HYPERLINK(1)" in text and "Other" not in text
    assert text.splitlines()[0].startswith("Submitted at,Submitted by,Employee code")
    assert "Tags" in text.splitlines()[0] and "Laptop" in text
    assert p4.client("carol").get(f"{V}forms/submissions/export").status_code == 404
    assert AuditEntry.objects.filter(action="form_submission.export").exists()


# --- gates -----------------------------------------------------------------------------------


def test_closed_while_the_module_is_off(p4: P4World) -> None:
    form = make_form(p4)
    module_services.set_module("forms", False, actor=SYSTEM_ACTOR)
    assert p4.client("dina").get(f"{V}forms/open").json()["error"]["code"] == "MODULE_DISABLED"
    with pytest.raises(ModuleDisabled):
        services.submit(form.pk, values(), user=p4.user("dina"))


def test_the_form_permission_is_needed_even_inside_the_audience(p4: P4World) -> None:
    from orgflow.modules.accounts.models import RolePermission

    form = make_form(p4)
    p4.grant("dina", ("forms.submission.create", "own"))  # already held through staff()
    RolePermission.objects.filter(permission__code="forms.submission.create").delete()
    assert (
        p4.client("dina").post(f"{V}forms/open/{form.pk}", values(), format="json").status_code
        == 403
    )
