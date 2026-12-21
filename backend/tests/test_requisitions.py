"""Requisitions: types, numbering, validation, the approval flow with the chain of command,
fulfilment, visibility, the report and its CSV, and the consumer gate."""

import datetime as dt
import threading
from typing import Any

import pytest
from django.db import connection

from orgflow.common.errors import ModuleDisabled, ValidationFailed
from orgflow.modules.accounts.interface import deactivate_user
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.requisitions import services
from orgflow.modules.requisitions.models import Requisition
from tests.p4_world import MONDAY, P4World, V

OFFICER = (
    ("requisitions.request.view", "organization"),
    ("requisitions.request.fulfil", "organization"),
)


def make_type(**extra: Any) -> Any:
    data = {
        "name": "Purchase",
        "category": "purchase",
        "amount_required": True,
        "fields": [
            {"label": "Vendor", "type": "text", "required": True},
            {
                "label": "Urgency",
                "type": "single_choice",
                "options": [{"label": "Normal"}, {"label": "Rush"}],
            },
            {"label": "Quantity", "type": "number"},
        ],
        **extra,
    }
    return services.create_type(data)


def data(kind: Any, **extra: Any) -> dict[str, Any]:
    return {
        "requisition_type_id": str(kind.pk),
        "title": "Laptops",
        "amount": "1200.50",
        "values": {"vendor": "Acme", "urgency": "rush", "quantity": 2},
        **extra,
    }


def submitted(p4: P4World, kind: Any, who: str = "dina", **extra: Any) -> Requisition:
    return services.create_and_submit(data(kind, **extra), user=p4.user(who))


# --- types and values ------------------------------------------------------------------------


def test_type_fields_are_validated_and_protected_once_used(p4: P4World) -> None:
    kind = make_type()
    assert [f["key"] for f in kind.fields] == ["vendor", "urgency", "quantity"]
    with pytest.raises(ValidationFailed):
        services.create_type({"name": "X", "fields": [{"label": "A", "type": "file"}]})
    submitted(p4, kind)
    with pytest.raises(ValidationFailed) as removed:
        services.update_type(kind.pk, {"fields": kind.fields[:2]})
    assert removed.value.details[0]["code"] == "IN_USE"
    changed = [dict(f) for f in kind.fields]
    changed[2]["type"] = "text"
    with pytest.raises(ValidationFailed):
        services.update_type(kind.pk, {"fields": changed})
    retired = [dict(f) for f in kind.fields]
    retired[1]["options"] = [
        {"value": "normal", "label": "Normal", "retired": False},
        {"value": "rush", "label": "Rush", "retired": True},
    ]
    retired[2]["retired"] = True
    services.update_type(kind.pk, {"fields": retired})
    with pytest.raises(ValidationFailed) as picked:
        services.create_draft(data(kind), user=p4.user("dina"))
    assert any(d["field"] == "values.urgency" for d in picked.value.details)
    with pytest.raises(Exception, match="has requisitions"):
        services.delete_type(kind.pk)


def test_values_are_checked_when_submitting(p4: P4World) -> None:
    kind = make_type()
    user = p4.user("dina")
    draft = services.create_draft(
        {"requisition_type_id": str(kind.pk), "title": "Half done"}, user=user
    )
    assert draft.status == "draft" and draft.number == ""
    with pytest.raises(ValidationFailed) as problems:
        services.submit_requisition(draft.pk, user=user)
    fields = {d["field"] for d in problems.value.details}
    assert {"amount", "values.vendor"} <= fields
    with pytest.raises(ValidationFailed) as unknown:
        services.update_draft(draft.pk, {"values": {"ghost": 1, "quantity": "x"}}, user=user)
    assert {d["code"] for d in unknown.value.details} == {"UNKNOWN_FIELD", "INVALID"}
    with pytest.raises(ValidationFailed):
        services.create_draft(data(kind, amount="-5"), user=user)
    with pytest.raises(ValidationFailed):
        services.create_draft(data(kind, amount="1.234"), user=user)
    with pytest.raises(ValidationFailed) as late:
        services.create_and_submit(data(kind, needed_by="2031-03-01"), user=user)
    assert late.value.details[0]["field"] == "needed_by"
    services.update_draft(
        draft.pk,
        {**data(kind), "needed_by": (MONDAY + dt.timedelta(days=9)).isoformat()},
        user=user,
    )
    sent = services.submit_requisition(draft.pk, user=user)
    assert sent.status == "submitted" and sent.number == "REQ-2031-00001"
    assert sent.department_id == p4.w.employees["dina"].department_id
    assert sent.values["quantity"] == 2 and sent.currency == ""


def test_an_inactive_type_cannot_be_used(p4: P4World) -> None:
    kind = make_type(is_active=False)
    with pytest.raises(ValidationFailed):
        services.create_draft(data(kind), user=p4.user("dina"))


# --- numbering -------------------------------------------------------------------------------


def test_numbers_run_in_sequence_per_year(p4: P4World) -> None:
    kind = make_type()
    first = submitted(p4, kind)
    second = submitted(p4, kind)
    assert (first.number, second.number) == ("REQ-2031-00001", "REQ-2031-00002")
    assert services.next_number(2032) == "REQ-2032-00001"


@pytest.mark.django_db(transaction=True)
def test_numbers_are_unique_under_concurrency(p4: P4World) -> None:
    kind = make_type()
    user = p4.user("dina")
    drafts = [services.create_draft(data(kind, title=f"R{i}"), user=user).pk for i in range(6)]
    barrier = threading.Barrier(len(drafts))
    done: list[str] = []
    errors: list[Exception] = []

    def go(pk: Any) -> None:
        try:
            barrier.wait(timeout=10)
            done.append(services.submit_requisition(pk, user=user).number)
        except Exception as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=go, args=(pk,)) for pk in drafts]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors, errors
    assert sorted(done) == [f"REQ-2031-{i:05d}" for i in range(1, 7)]


# --- approval --------------------------------------------------------------------------------


def test_approval_flow_then_fulfilment(p4: P4World) -> None:
    p4.grant("bob", *OFFICER)
    kind = make_type()
    request = submitted(p4, kind)
    carol = p4.client("carol")
    inbox = carol.get(f"{V}approvals/inbox").json()
    assert inbox["count"] == 1 and inbox["results"][0]["subject_type"] == "requisitions.request"
    detail = carol.get(f"{V}approvals/requests/{inbox['results'][0]['id']}").json()
    labels = {f["label"]: f["value"] for f in detail["subject"]["fields"]}
    assert labels["Vendor"] == "Acme" and labels["Urgency"] == "Rush"
    assert labels["Number"] == request.number and "1,200.50" in labels["Estimated amount"]
    approved = carol.post(
        f"{V}approvals/requests/{inbox['results'][0]['id']}/approve", {}, format="json"
    )
    assert approved.status_code == 200
    request.refresh_from_db()
    assert request.status == "approved"
    bob = p4.client("bob")
    # Only the requester is told about the decision; the fulfiller finds it in the list.
    assert not [
        n for n in bob.get(f"{V}notifications").json()["results"] if n["kind"].startswith("requis")
    ]
    done = bob.post(f"{V}requisitions/{request.pk}/fulfil", {"note": "Ordered"}, format="json")
    assert done.status_code == 200 and done.json()["status"] == "fulfilled"
    assert done.json()["note"] == "Ordered"
    kinds = {n["kind"] for n in p4.client("dina").get(f"{V}notifications").json()["results"]}
    assert {"requisitions.fulfilled", "approval.approved"} <= kinds
    assert bob.post(f"{V}requisitions/{request.pk}/fulfil", {}, format="json").status_code == 409
    actions = set(AuditEntry.objects.values_list("action", flat=True))
    assert {"requisition.submit", "requisition.approve", "requisition.fulfil"} <= actions


def test_only_approved_requisitions_are_fulfilled_and_not_by_the_requester(p4: P4World) -> None:
    p4.grant("bob", *OFFICER)
    p4.grant("dina", ("requisitions.request.fulfil", "own"))
    request = submitted(p4, make_type())
    assert p4.client("bob").post(f"{V}requisitions/{request.pk}/fulfil").status_code == 409
    carol = p4.user("carol")
    from orgflow.modules.approvals import services as engine

    engine.decide(str(request.approval_request_id), carol, "approved")
    assert p4.client("dina").post(f"{V}requisitions/{request.pk}/fulfil").status_code == 403


def test_rejection_and_applying_again(p4: P4World) -> None:
    from orgflow.modules.approvals import services as engine

    kind = make_type()
    first = submitted(p4, kind)
    engine.decide(str(first.approval_request_id), p4.user("carol"), "rejected", "Too expensive")
    first.refresh_from_db()
    assert first.status == "rejected"
    dina = p4.client("dina")
    again = dina.post(f"{V}requisitions/me/{first.pk}/resubmit", {"amount": "900"}, format="json")
    assert again.status_code == 201, again.content
    body = again.json()
    assert body["status"] == "submitted" and body["resubmission_of"] == str(first.pk)
    assert body["amount"] == "900.00" and body["number"] == "REQ-2031-00002"
    assert (
        dina.post(f"{V}requisitions/me/{first.pk}/resubmit", {}, format="json").status_code == 409
    )
    request = ApprovalRequest.objects.get(pk=body["approval_request_id"])
    assert request.resubmission_of_id == first.approval_request_id


def test_the_requester_withdraws_while_it_waits_but_not_after_approval(p4: P4World) -> None:
    from orgflow.modules.approvals import services as engine

    kind = make_type()
    waiting = submitted(p4, kind)
    dina = p4.client("dina")
    cancelled = dina.post(f"{V}requisitions/me/{waiting.pk}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    assert ApprovalRequest.objects.get(pk=str(waiting.approval_request_id)).status == "cancelled"
    assert p4.client("carol").get(f"{V}approvals/inbox").json()["count"] == 0
    other = submitted(p4, kind)
    engine.decide(str(other.approval_request_id), p4.user("carol"), "approved")
    assert dina.post(f"{V}requisitions/me/{other.pk}/cancel").status_code == 409


def test_a_manager_without_an_account_passes_it_up_the_line(p4: P4World) -> None:
    """Chain of command: Carol cannot sign in, so Dina's requisition goes to Alice."""
    deactivate_user(p4.user("carol").pk)
    request = submitted(p4, make_type())
    step = ApprovalRequest.objects.get(pk=str(request.approval_request_id)).steps.get()
    assert step.approver is not None
    assert step.approver.email.startswith("alice") and step.escalated_from_id is not None


def test_a_superior_may_decide_and_the_outcome_is_recorded(p4: P4World) -> None:
    request = submitted(p4, make_type())
    alice = p4.client("alice")  # above Dina in the line, though not the asked approver
    team = alice.get(f"{V}approvals/inbox?scope=team").json()
    assert team["count"] == 1
    item = team["results"][0]
    done = alice.post(f"{V}approvals/requests/{item['id']}/approve", {"level": 1}, format="json")
    assert done.status_code == 200
    request.refresh_from_db()
    assert request.status == "approved"


def test_draft_is_private_and_scoped_views_follow_the_scope(p4: P4World) -> None:
    kind = make_type()
    dina_user = p4.user("dina")
    draft = services.create_draft(data(kind), user=dina_user)
    p4.grant("carol", ("requisitions.request.view", "reports"))
    p4.grant("bob", ("requisitions.request.view", "department"))
    carol, bob = p4.client("carol"), p4.client("bob")
    assert carol.get(f"{V}requisitions").json()["count"] == 0
    assert carol.get(f"{V}requisitions/{draft.pk}").status_code == 404
    sent = submitted(p4, kind, title="Visible")
    assert carol.get(f"{V}requisitions").json()["count"] == 1
    assert carol.get(f"{V}requisitions/{sent.pk}").status_code == 200
    assert bob.get(f"{V}requisitions/{sent.pk}").status_code == 404  # HR does not reach Dina
    assert bob.get(f"{V}requisitions").json()["count"] == 0
    assert p4.client("fin").get(f"{V}requisitions/me/{sent.pk}").status_code == 404
    assert p4.client("dina").get(f"{V}requisitions/me/{draft.pk}").status_code == 200


def test_attachments_follow_the_requisition(p4: P4World, files_dir: Any) -> None:
    from django.core.files.uploadedfile import SimpleUploadedFile

    kind = make_type()
    dina = p4.client("dina")
    draft = services.create_draft(data(kind), user=p4.user("dina"))
    png = (
        b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"
        b"\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe\x02\xfe\xa7\x9a\x9b"
        b"\xfd\x00\x00\x00\x00IEND\xaeB`\x82"
    )
    upload = dina.post(
        f"{V}files",
        {"purpose": "requisitions.attachment", "file": SimpleUploadedFile("q.png", png)},
        format="multipart",
    )
    assert upload.status_code == 201, upload.content
    file_id = upload.json()["id"]
    attached = dina.post(
        f"{V}requisitions/me/{draft.pk}/attachments", {"file_id": file_id}, format="json"
    )
    assert attached.status_code == 200 and attached.json()["attachments"][0]["name"] == "q.png"
    p4.grant("carol", ("requisitions.request.view", "reports"))
    services.submit_requisition(draft.pk, user=p4.user("dina"))
    assert p4.client("carol").get(f"{V}files/{file_id}").status_code == 200  # the approver
    assert p4.client("fin").get(f"{V}files/{file_id}").status_code in (403, 404)


# --- reports ---------------------------------------------------------------------------------


def test_report_groups_and_csv_is_safe(p4: P4World) -> None:
    p4.grant("alice", ("requisitions.report.view", "organization"))
    kind = make_type(name="=Purchase")
    submitted(p4, kind, title="One")
    submitted(p4, kind, title="Two", amount="100")
    alice = p4.client("alice")
    by_type = alice.get(f"{V}requisitions/reports/summary").json()
    assert by_type["total_count"] == 2 and by_type["total_amount"] == "1300.50"
    assert by_type["rows"][0]["label"] == "=Purchase"
    for group in ("department", "status", "month"):
        rows = alice.get(f"{V}requisitions/reports/summary?group={group}").json()["rows"]
        assert rows and rows[0]["count"] == 2
    assert alice.get(f"{V}requisitions/reports/summary?group=nope").status_code == 400
    csv_text = alice.get(f"{V}requisitions/reports/summary/export").content.decode()
    assert "'=Purchase" in csv_text and ",=Purchase" not in csv_text
    carol = p4.client("carol")
    assert carol.get(f"{V}requisitions/reports/summary").status_code == 403


def test_report_is_limited_to_the_scope(p4: P4World) -> None:
    p4.grant("carol", ("requisitions.report.view", "reports"))
    kind = make_type()
    submitted(p4, kind)
    submitted(p4, kind, who="fin")
    assert p4.client("carol").get(f"{V}requisitions/reports/summary").json()["total_count"] == 1


# --- gates -----------------------------------------------------------------------------------


def test_everything_is_closed_while_the_module_is_off(p4: P4World) -> None:
    kind = make_type()
    module_services.set_module("requisitions", False, actor=SYSTEM_ACTOR)
    dina = p4.client("dina")
    for path in ("requisitions/me", "requisitions/types"):
        assert dina.get(f"{V}{path}").json()["error"]["code"] == "MODULE_DISABLED"
    with pytest.raises(ModuleDisabled):
        services.create_draft(data(kind), user=p4.user("dina"))


def test_the_administrator_holds_no_requisition_permission(p4: P4World) -> None:
    from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE

    assert not [p for p in ADMINISTRATOR_BASELINE if p.startswith("requisitions.")]
    client = p4.client("dan")  # the Administrator account
    assert client.get(f"{V}requisitions").status_code == 403
    assert client.get(f"{V}requisitions/me").status_code == 403


def test_the_number_uses_the_organization_year(
    p4: P4World, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.common import clock
    from orgflow.modules.organization.models import Organization

    Organization.objects.update(timezone="Asia/Dhaka")
    # 20:00 UTC on 31 December is already 2 January's first hours in Dhaka (UTC+6).
    monkeypatch.setattr(clock, "now", lambda: dt.datetime(2031, 12, 31, 20, 0, tzinfo=dt.UTC))
    assert submitted(p4, make_type()).number == "REQ-2032-00001"


def test_comments_and_history_carry_names(p4: P4World) -> None:
    p4.grant("bob", *OFFICER)
    request = submitted(p4, make_type())
    p4.client("bob").post(f"{V}requisitions/{request.pk}/comments", {"body": "Hi"}, format="json")
    detail = p4.client("dina").get(f"{V}requisitions/me/{request.pk}").json()
    assert detail["comments"][0]["author_name"] == "Bob"
    assert detail["history"][0]["by_name"] == "Dina"


def test_only_those_who_can_open_it_hear_it_is_approved(p4: P4World) -> None:
    p4.grant("bob", ("requisitions.request.fulfil", "organization"))  # no view
    p4.grant("fin", *OFFICER)
    request = submitted(p4, make_type())
    inbox = p4.client("carol").get(f"{V}approvals/inbox").json()["results"][0]["id"]
    p4.client("carol").post(f"{V}approvals/requests/{inbox}/approve", {}, format="json")

    def kinds(who: str) -> set[str]:
        found = p4.client(who).get(f"{V}notifications").json()["results"]
        return {n["kind"] for n in found}

    # PO 2026-12-21 22:26: nobody but the requester is told after the decision.
    assert "requisitions.to_fulfil" not in kinds("fin")
    assert "requisitions.to_fulfil" not in kinds("bob")
    assert request.pk
