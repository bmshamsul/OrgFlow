"""Fixes after the P2-A code review: who may be named an approver (B1, B2), lock order (S1), module
and feature gates in the approval reads (S2, S3), file limits (S5, S6), dates (S7), carry-forward
(S11), the acting user in callbacks (S9), the balance in the approval detail (S13), blocked
requests (BR-64) and resubmission (BR-65)."""

import datetime as dt
import threading
from decimal import Decimal
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connections

from orgflow.common import clock
from orgflow.common.errors import NotFound, StateInvalid, UploadLimitReached, ValidationFailed
from orgflow.modules.accounts import interface as accounts
from orgflow.modules.accounts.authorization import administrator_role
from orgflow.modules.accounts.models import User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files import services as files
from orgflow.modules.files.models import FileObject
from orgflow.modules.leave import reports
from orgflow.modules.leave import services as leave
from orgflow.modules.leave.models import LeaveApplication, LeaveLedgerEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from tests.authz_world import give, make_role
from tests.leave_world import MONDAY, LeaveWorld, V, day
from tests.test_approvals import APPROVE, approvers, request_of, set_levels, steps

pytestmark = pytest.mark.django_db
D = Decimal
WORKFLOW = f"{V}approvals/workflows/leave.application"
APPROVE_CODE = "leave.application.approve"
PDF = b"%PDF-1.4\n%review\n"


def put(client: Any, *levels: dict[str, Any]) -> Any:
    return client.put(WORKFLOW, {"levels": list(levels)}, format="json")


def error_detail(response: Any) -> str:
    return str(response.json()["error"]["details"][0]["code"])


def approver_level(user: Any) -> dict[str, Any]:
    return {"approver_rule": "user", "rule_param": str(user.pk)}


def role_level(role: Any) -> dict[str, Any]:
    return {"approver_rule": "role", "rule_param": str(role.pk)}


# --- B1: who may be named an approver -----------------------------------------------------------


def test_nobody_can_name_themselves_as_an_approver(lw: LeaveWorld) -> None:
    lw.grant("dan", APPROVE)
    response = put(lw.client("dan"), approver_level(lw.w.users["dan"]))
    assert response.status_code == 400 and error_detail(response) == "SELF_APPROVER"
    assert response.json()["error"]["details"][0]["field"] == "levels[0].rule_param"


def test_the_administrator_access_level_cannot_be_an_approver(lw: LeaveWorld) -> None:
    response = put(lw.client("dan"), role_level(administrator_role()))
    assert response.status_code == 400 and error_detail(response) == "ADMINISTRATOR_ROLE"


def test_a_named_user_must_hold_the_approve_permission(lw: LeaveWorld) -> None:
    admin = lw.client("dan")
    response = put(admin, approver_level(lw.w.users["bob"]))
    assert response.status_code == 400 and error_detail(response) == "NOT_AN_APPROVER"
    lw.grant("bob", (APPROVE_CODE, "own"))  # any scope is enough to be named
    assert put(admin, approver_level(lw.w.users["bob"])).status_code == 200


def fin_requests(lw: LeaveWorld) -> Any:
    user = User.objects.create(
        email="fin@example.invalid",
        password=hash_password("x" * 20),
        employee=lw.w.employees["fin"],
    )
    lw.w.users["fin"] = user
    # Fin reports to Bob (HR): someone with a line manager asks, someone without gives notice.
    people.update_employee(lw.w.employees["fin"].pk, {"manager_id": lw.w.employees["bob"].pk})
    return request_of(lw.apply("fin", 0))


def test_a_named_user_is_asked_only_for_requesters_in_their_scope(lw: LeaveWorld) -> None:
    lw.grant("alice", (APPROVE_CODE, "department"))  # Alice works in Engineering
    set_levels(approver_level(lw.w.users["alice"]))
    assert approvers(request_of(lw.apply("dina", 0)), 1) == {
        "alice"
    }  # Dina: Mobile, in Engineering
    outside = fin_requests(lw)  # Fin works in Finance
    assert outside.status == "blocked" and steps(outside) == []


def test_a_named_user_with_own_scope_is_never_asked(lw: LeaveWorld) -> None:
    lw.grant("bob", (APPROVE_CODE, "own"))
    set_levels(approver_level(lw.w.users["bob"]))
    request = request_of(lw.apply("dina", 0))
    assert request.status == "blocked" and steps(request) == []


def test_a_named_access_level_must_grant_the_approve_permission(lw: LeaveWorld) -> None:
    admin = lw.client("dan")
    plain = make_role("Viewers", ("leave.application.view", "organization"))
    response = put(admin, role_level(plain))
    assert response.status_code == 400 and error_detail(response) == "NOT_AN_APPROVER"
    approving = make_role("Approvers", APPROVE)
    assert put(admin, role_level(approving)).status_code == 200


def test_organizational_approvers_need_no_permission(lw: LeaveWorld) -> None:
    levels = [
        {"approver_rule": "line_manager"},
        {"approver_rule": "department_head"},
        {"approver_rule": "branch_head"},
    ]
    assert put(lw.client("dan"), *levels).status_code == 200


def test_a_named_user_who_lost_the_permission_is_not_asked(lw: LeaveWorld) -> None:
    lw.grant("bob", APPROVE)
    set_levels(approver_level(lw.w.users["bob"]))
    UserRole.objects.filter(user=lw.w.users["bob"]).delete()
    request = request_of(lw.apply("dina", 0))
    assert request.status == "blocked" and steps(request) == []


# --- B2: the access level rule respects targets and scope ---------------------------------------


def role_approvers(lw: LeaveWorld, grant: tuple[str, str], holders: list[tuple[Any, ...]]) -> Any:
    role = make_role("Leave approvers", grant)
    for name, *targets in holders:
        give(lw.w.users[name], role, *targets)
    set_levels(role_level(role))
    return request_of(lw.apply("dina", 0))


def test_holders_without_targets_are_all_approvers(lw: LeaveWorld) -> None:
    request = role_approvers(lw, APPROVE, [("alice",), ("bob",)])
    assert approvers(request, 1) == {"alice", "bob"}


def test_a_holder_targeted_at_other_departments_is_not_asked(lw: LeaveWorld) -> None:
    dep = lw.w.departments
    request = role_approvers(
        lw,
        APPROVE,
        [
            ("alice",),
            ("bob", ("department", dep["Finance"], True)),
            ("carol", ("department", dep["Engineering"], True)),
        ],
    )
    # Dina works in Mobile, inside Engineering: Carol's target contains her, Bob's does not.
    assert approvers(request, 1) == {"alice", "carol"}


def test_sub_departments_count_only_when_the_target_includes_them(lw: LeaveWorld) -> None:
    dep = lw.w.departments
    request = role_approvers(
        lw,
        APPROVE,
        [
            ("alice", ("department", dep["Engineering"], False)),
            ("carol", ("department", dep["Mobile"], False)),
        ],
    )
    assert approvers(request, 1) == {"carol"}


def test_branch_targets_follow_the_requesters_branch(lw: LeaveWorld) -> None:
    br = lw.w.branches
    request = role_approvers(
        lw,
        APPROVE,
        [("alice", ("branch", br["HQ"], True)), ("bob", ("branch", br["Plant"], True))],
    )
    assert approvers(request, 1) == {"alice"}  # Dina works at HQ


def test_a_role_with_only_unreachable_holders_blocks_the_request(lw: LeaveWorld) -> None:
    request = role_approvers(
        lw, APPROVE, [("bob", ("department", lw.w.departments["Finance"], True))]
    )
    assert request.status == "blocked" and steps(request) == []


@pytest.mark.parametrize(
    ("scope", "holder", "expected"),
    [
        ("organization", "bob", {"bob"}),
        ("department", "alice", {"alice"}),  # Alice's department, Engineering, contains Mobile
        ("department", "bob", set()),  # HR does not
        ("department", "carol", set()),  # Backend is a sibling of Mobile
        ("branch", "alice", {"alice"}),  # both at HQ
        ("branch", "carol", set()),  # Carol is at the Plant
        ("reports", "alice", {"alice"}),  # Dina reports to Carol who reports to Alice
        ("reports", "bob", set()),
        ("own", "alice", set()),
    ],
)
def test_the_grant_scope_is_applied_to_the_requester(
    lw: LeaveWorld, scope: str, holder: str, expected: set[str]
) -> None:
    request = role_approvers(lw, ("leave.application.approve", scope), [(holder,)])
    assert approvers(request, 1) == expected


def test_a_department_grant_with_a_target_uses_the_target(lw: LeaveWorld) -> None:
    dep = lw.w.departments
    request = role_approvers(
        lw,
        ("leave.application.approve", "department"),
        [("bob", ("department", dep["Mobile"], False))],
    )
    assert approvers(request, 1) == {"bob"}


# --- S1: lock order -----------------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_a_cancellation_and_a_decision_never_deadlock(lw: LeaveWorld) -> None:
    results: list[tuple[str, str]] = []

    def cancel(app_id: Any, barrier: threading.Barrier) -> None:
        try:
            barrier.wait(timeout=10)
            leave.cancel(app_id, user=lw.user("dina"), as_owner=True, as_manager=False)
            results.append(("cancel", "ok"))
        except StateInvalid:
            results.append(("cancel", "409"))
        except Exception as exc:  # a deadlock or any other failure
            results.append(("cancel", repr(exc)))
        finally:
            connections.close_all()

    def reject(request_id: Any, barrier: threading.Barrier) -> None:
        try:
            barrier.wait(timeout=10)
            engine.decide(request_id, lw.user("carol"), "rejected", "No")
            results.append(("reject", "ok"))
        except StateInvalid:
            results.append(("reject", "409"))
        except Exception as exc:
            results.append(("reject", repr(exc)))
        finally:
            connections.close_all()

    for round_ in range(6):
        results.clear()
        app = lw.apply("dina", 7 * round_ + 7)
        barrier = threading.Barrier(2)
        threads = [
            threading.Thread(target=cancel, args=(app.pk, barrier)),
            threading.Thread(target=reject, args=(app.approval_request_id, barrier)),
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=30)
        assert len(results) == 2, results
        assert sorted(r[1] for r in results) == ["409", "ok"], results
        app.refresh_from_db()
        assert app.status in ("cancelled", "rejected")
        # Whatever won, the days came back exactly once.
        assert leave.balance(lw.emp("dina"), lw.annual.pk, 2031) == D("18.00")


# --- S2 and S3: disabled modules and features ----------------------------------------------------


def test_the_inbox_hides_requests_of_a_disabled_feature(lw: LeaveWorld) -> None:
    lw.apply("dina", 0)
    carol = lw.user("carol")
    assert engine.inbox(carol).count() == 1 and engine.pending_count(carol) == 1
    module_services.set_feature("leave.applications", False, actor=SYSTEM_ACTOR)
    assert engine.inbox(carol).count() == 0 and engine.pending_count(carol) == 0
    assert engine.history(lw.user("dina")).count() == 0
    assert engine.workflows_visible() == []
    api = lw.client("carol").get(f"{V}approvals/inbox")
    assert api.status_code == 200 and api.json()["count"] == 0
    module_services.set_feature("leave.applications", True, actor=SYSTEM_ACTOR)
    assert engine.inbox(carol).count() == 1


def test_a_deactivation_while_leave_is_off_reroutes_without_notifying(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    role = make_role("Approvers", APPROVE)
    give(lw.w.users["alice"], role)
    give(lw.w.users["bob"], role)
    set_levels(role_level(role))
    request = request_of(lw.apply("dina", 0))
    before = Notification.objects.count()
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    with django_capture_on_commit_callbacks(execute=True):
        accounts.deactivate_user(lw.w.users["bob"].pk)
    request.refresh_from_db()
    assert request.status == "pending"
    assert {
        s.approver.email.split("@")[0]: s.decision for s in steps(request, 1) if s.approver
    } == {
        "alice": None,
        "bob": "skipped",
    }
    assert Notification.objects.count() == before  # BR-98: nothing for a disabled module
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    assert engine.inbox(lw.user("alice")).count() == 1


def test_a_blocked_request_stays_blocked_quietly_while_leave_is_off(
    lw: LeaveWorld, django_capture_on_commit_callbacks: Any
) -> None:
    request = request_of(lw.apply("dina", 0))  # Carol is the only approver
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    with django_capture_on_commit_callbacks(execute=True):
        accounts.deactivate_user(lw.w.users["alice"].pk)  # nobody above Carol will be left
        accounts.deactivate_user(lw.w.users["carol"].pk)
    request.refresh_from_db()
    assert request.status == "blocked"
    assert not Notification.objects.filter(kind="approval.blocked").exists()
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    request.refresh_from_db()
    assert request.status == "blocked"  # the state is kept; saving the workflow retries it


def test_one_failing_request_does_not_stop_the_others(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch, django_capture_on_commit_callbacks: Any
) -> None:
    role = make_role("Approvers", APPROVE)
    give(lw.w.users["bob"], role)
    set_levels(role_level(role))
    first = request_of(lw.apply("dina", 0))
    second = request_of(lw.apply("carol", 7))
    real = engine._open_level

    def flaky(request: ApprovalRequest, order: int, **kwargs: Any) -> None:
        if request.pk == first.pk:
            raise RuntimeError("boom")
        real(request, order, **kwargs)

    monkeypatch.setattr(engine, "_open_level", flaky)
    with django_capture_on_commit_callbacks(execute=True):
        accounts.deactivate_user(lw.w.users["bob"].pk)
    first.refresh_from_db()
    second.refresh_from_db()
    assert first.status == "pending" and first.steps.filter(decision__isnull=True).count() == 1
    assert second.status == "blocked"  # processed: Bob was the only approver


# --- S5, S6: uploads --------------------------------------------------------------------------


def upload(lw: LeaveWorld, who: str = "dina", content: bytes = PDF) -> Any:
    lw.grant(who, ("leave.application.apply", "own"))
    return files.upload(
        user=lw.user(who), purpose="leave.attachment", filename="a.pdf", content=content
    )


def test_unattached_uploads_are_capped_per_user(lw: LeaveWorld, settings: Any) -> None:
    settings.ORGFLOW_FILES_UNATTACHED_MAX_COUNT = 2
    upload(lw)
    upload(lw)
    with pytest.raises(UploadLimitReached):
        upload(lw)
    upload(lw, "carol")  # the limit is per person
    response = lw.client("dina").post(
        f"{V}files",
        {"file": SimpleUploadedFile("a.pdf", PDF), "purpose": "leave.attachment"},
        format="multipart",
    )
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "UPLOAD_LIMIT_REACHED"


def test_unattached_uploads_are_capped_by_size(lw: LeaveWorld, settings: Any) -> None:
    settings.ORGFLOW_FILES_UNATTACHED_MAX_BYTES = 2 * len(PDF) + 1
    upload(lw)
    upload(lw)
    with pytest.raises(UploadLimitReached):
        upload(lw)


def test_attached_and_old_uploads_do_not_count(
    lw: LeaveWorld, settings: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    settings.ORGFLOW_FILES_UNATTACHED_MAX_COUNT = 1
    first = upload(lw)
    lw.apply("dina", 0, attachment_file_id=str(first.pk))  # attached now
    second = upload(lw)  # allowed: the first one is attached
    assert second.pk != first.pk
    with pytest.raises(UploadLimitReached):
        upload(lw)
    later = clock.now() + dt.timedelta(hours=25)
    monkeypatch.setattr(clock, "now", lambda: later)
    upload(lw)  # the earlier one is outside the 24 hour window


def test_a_malformed_attachment_id_is_a_field_error(lw: LeaveWorld) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    client = lw.client("dina")
    for junk in ("not-a-uuid", "12345", "../../etc/passwd"):
        data = {
            "leave_type_id": str(lw.annual.pk),
            "start_date": day(0),
            "end_date": day(0),
            "attachment_file_id": junk,
        }
        response = client.post(f"{V}leave/me/applications", data, format="json")
        assert response.status_code == 400, junk
        detail = response.json()["error"]["details"][0]
        assert detail["field"] == "attachment_file_id" and detail["code"] == "INVALID"
    assert not LeaveApplication.objects.exists()


def test_a_well_formed_unknown_attachment_is_refused_too(lw: LeaveWorld) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    data = {
        "leave_type_id": str(lw.annual.pk),
        "start_date": day(0),
        "end_date": day(0),
        "attachment_file_id": "00000000-0000-0000-0000-000000000000",
    }
    response = lw.client("dina").post(f"{V}leave/me/applications", data, format="json")
    assert response.status_code == 400 and not LeaveApplication.objects.exists()
    assert response.json()["error"]["details"][0]["field"] == "attachment_file_id"


def test_nobody_attaches_a_file_to_an_application_they_cannot_see(lw: LeaveWorld) -> None:
    file = upload(lw, "bob")
    with pytest.raises(ValidationFailed):
        # Bob applies for Dina without the right to manage her leave.
        leave.apply(
            lw.emp("dina"),
            {
                "leave_type_id": str(lw.annual.pk),
                "start_date": day(0),
                "end_date": day(0),
                "attachment_file_id": str(file.pk),
            },
            user=lw.user("bob"),
        )
    assert not LeaveApplication.objects.exists()


# --- S7: dates --------------------------------------------------------------------------------


@pytest.mark.parametrize("bad", ["0001-01-01", "1999-12-31", "2101-01-01", "9999-12-31"])
def test_dates_outside_2000_to_2100_are_refused(lw: LeaveWorld, bad: str) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    client = lw.client("dina")
    data = {"leave_type_id": str(lw.annual.pk), "start_date": bad, "end_date": bad}
    for path in ("leave/me/applications/preview", "leave/me/applications"):
        response = client.post(f"{V}{path}", data, format="json")
        assert response.status_code == 400, (path, bad)
        assert {d["code"] for d in response.json()["error"]["details"]} == {"OUT_OF_RANGE"}
    assert not LeaveApplication.objects.exists()


# --- S11: carry-forward -----------------------------------------------------------------------


def carried(employee: Any, year: int) -> Decimal:
    return {b.leave_type.code: b for b in leave.balances_for(employee, year)}["AL"].carried


def test_the_previous_year_gets_its_entitlement_before_the_carry_is_worked_out(
    lw: LeaveWorld,
) -> None:
    employee = lw.emp("dina")
    LeaveLedgerEntry.objects.create(
        employee_id=employee, leave_type=lw.annual, year=2030, delta=D("-3"), reason="taken"
    )
    assert carried(employee, 2031) == D("5.00")  # 18 - 3 = 15, capped at 5
    assert LeaveLedgerEntry.objects.filter(
        employee_id=employee, leave_type=lw.annual, year=2030, reason="entitlement"
    ).exists()


def test_the_carry_follows_later_changes_of_the_year_before(lw: LeaveWorld) -> None:
    employee = lw.emp("dina")
    leave.balances_for(employee, 2030)
    assert carried(employee, 2031) == D("5.00")
    leave.adjust_balance(employee, lw.annual.pk, 2030, "-16", "Used a lot", actor=SYSTEM_ACTOR)
    assert carried(employee, 2031) == D("2.00")
    leave.adjust_balance(employee, lw.annual.pk, 2030, "16", "Given back", actor=SYSTEM_ACTOR)
    rows = {b.leave_type.code: b for b in leave.balances_for(employee, 2031)}
    assert rows["AL"].carried == D("5.00") and rows["AL"].available == D("23.00")
    # The history is kept: the first entry and two corrections, none edited.
    entries = LeaveLedgerEntry.objects.filter(
        employee_id=employee, leave_type=lw.annual, year=2031, reason="carry_forward"
    )
    assert sorted(e.delta for e in entries) == [D("-3.00"), D("3.00"), D("5.00")]


def test_the_carry_cascades_through_the_years(lw: LeaveWorld) -> None:
    employee = lw.emp("dina")
    for year in (2029, 2030, 2031):
        leave.balances_for(employee, year)
    leave.adjust_balance(employee, lw.annual.pk, 2029, "-18", "All used", actor=SYSTEM_ACTOR)
    assert carried(employee, 2030) == D("0.00")
    assert carried(employee, 2031) == D("5.00")  # 2030 still holds its own 18 days
    leave.adjust_balance(employee, lw.annual.pk, 2030, "-17", "Used", actor=SYSTEM_ACTOR)
    assert carried(employee, 2031) == D("1.00")


def test_automatic_entries_are_audited_with_the_system_as_actor(lw: LeaveWorld) -> None:
    employee = lw.emp("dina")
    leave.balances_for(employee, 2030)
    leave.balances_for(employee, 2031)
    entitlement = AuditEntry.objects.filter(action="leave_balance.entitlement")
    carry = AuditEntry.objects.filter(action="leave_balance.carry_forward")
    assert entitlement.count() == 4 and carry.count() == 1  # Annual and Sick, two years; one carry
    assert all(e.actor_user_id is None for e in [*entitlement, *carry])
    leave.balances_for(employee, 2031)
    assert carry.count() == 1  # once only


def test_the_application_audit_names_the_attachment(lw: LeaveWorld) -> None:
    file = upload(lw)
    app = lw.apply("dina", 0, attachment_file_id=str(file.pk))
    entry = AuditEntry.objects.get(action="leave_application.create", entity_id=str(app.pk))
    assert entry.changes["attachment_file_id"]["new"] == str(file.pk)


# --- S9: the acting user ----------------------------------------------------------------------


def test_decisions_are_audited_with_the_deciding_user(lw: LeaveWorld) -> None:
    approved = lw.apply("dina", 0)
    engine.decide(approved.approval_request_id, lw.user("carol"), "approved")
    rejected = lw.apply("dina", 7)
    engine.decide(rejected.approval_request_id, lw.user("carol"), "rejected", "No")
    for app, action in ((approved, "approve"), (rejected, "reject")):
        entry = AuditEntry.objects.get(action=f"leave_application.{action}", entity_id=str(app.pk))
        assert entry.actor_user_id == lw.w.users["carol"].pk


def test_withdrawing_through_the_engine_records_who_cancelled(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    engine.cancel_request(app.approval_request_id, lw.user("dina"))
    app.refresh_from_db()
    assert app.status == "cancelled" and app.cancelled_by_id == lw.w.users["dina"].pk
    entry = AuditEntry.objects.get(action="leave_application.cancel", entity_id=str(app.pk))
    assert entry.actor_user_id == lw.w.users["dina"].pk


# --- S13: the balance in the approval detail ---------------------------------------------------


def fields_of(client: Any, request_id: Any) -> dict[str, str]:
    response = client.get(f"{V}approvals/requests/{request_id}")
    assert response.status_code == 200, response.content
    return {f["key"]: f["value"] for f in response.json()["subject"]["fields"]}


def test_the_balance_is_shown_to_the_approver_and_the_employee(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0, 1)
    assert fields_of(lw.client("carol"), app.approval_request_id)["balance"] == "16 days"
    lw.grant("dina", ("leave.application.apply", "own"))
    assert "balance" in fields_of(lw.client("dina"), app.approval_request_id)


def test_a_viewer_who_may_not_see_balances_does_not_get_one(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0, 1)
    lw.grant("bob", ("leave.application.view", "organization"))
    assert "balance" not in fields_of(lw.client("bob"), app.approval_request_id)
    # A balance right that does not reach Dina shows nothing either.
    lw.grant("bob", ("leave.balance.view", "own"))
    assert "balance" not in fields_of(lw.client("bob"), app.approval_request_id)
    lw.grant("bob", ("leave.balance.view", "organization"))
    assert "balance" in fields_of(lw.client("bob"), app.approval_request_id)


def test_the_balance_needs_the_balances_feature(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    module_services.set_feature("leave.balances", False, actor=SYSTEM_ACTOR)
    assert "balance" not in fields_of(lw.client("carol"), app.approval_request_id)


# --- BR-64: a way out for blocked requests -----------------------------------------------------


def test_saving_a_workflow_retries_blocked_requests(lw: LeaveWorld) -> None:
    lw.grant("bob", APPROVE)
    nobody = make_role("Nobody approves", APPROVE)  # no holders: the level cannot be filled
    set_levels(role_level(nobody))
    request = request_of(lw.apply("dina", 0))
    assert request.status == "blocked"

    def told() -> int:
        return Notification.objects.filter(
            kind="approval.blocked", recipient=lw.w.users["dan"]
        ).count()

    before = told()
    # Still no approver: it stays blocked and nobody is told again.
    assert put(lw.client("dan"), role_level(nobody)).status_code == 200
    request.refresh_from_db()
    assert request.status == "blocked" and told() == before
    # An approver is named: the request goes to that person.
    assert put(lw.client("dan"), approver_level(lw.w.users["bob"])).status_code == 200
    request.refresh_from_db()
    assert request.status == "pending" and approvers(request, 1) == {"bob"}
    assert AuditEntry.objects.filter(action="approval.retry", entity_id=str(request.pk)).exists()
    engine.decide(request.pk, lw.user("bob"), "approved")
    request.refresh_from_db()
    assert request.status == "approved"


def test_pending_requests_keep_their_levels_when_a_workflow_is_saved(lw: LeaveWorld) -> None:
    lw.grant("bob", APPROVE)
    request = request_of(lw.apply("dina", 0))
    put(lw.client("dan"), approver_level(lw.w.users["bob"]))
    request.refresh_from_db()
    assert request.status == "pending" and approvers(request, 1) == {"carol"}


# --- the `closed` flag on steps ----------------------------------------------------------------


def steps_json(lw: LeaveWorld, request: ApprovalRequest) -> list[dict[str, Any]]:
    response = lw.client("dina").get(f"{V}approvals/requests/{request.pk}")
    return list(response.json()["steps"])


def test_steps_of_a_settled_level_are_marked_closed(lw: LeaveWorld) -> None:
    role = make_role("Approvers", APPROVE)
    give(lw.w.users["alice"], role)
    give(lw.w.users["bob"], role)
    set_levels(role_level(role), {"approver_rule": "line_manager"})
    request = request_of(lw.apply("dina", 0))
    assert [s["closed"] for s in steps_json(lw, request)] == [False, False]
    engine.decide(request.pk, lw.user("alice"), "approved")
    level_one = {s["approver"]["name"]: s for s in steps_json(lw, request) if s["level"] == 1}
    assert level_one["Alice"]["decision"] == "approved" and level_one["Alice"]["closed"] is False
    assert level_one["Bob"]["decision"] is None and level_one["Bob"]["closed"] is True
    level_two = [s for s in steps_json(lw, request) if s["level"] == 2]
    assert [s["closed"] for s in level_two] == [False]
    engine.decide(request.pk, lw.user("carol"), "rejected", "No")
    assert all(s["closed"] or s["decision"] for s in steps_json(lw, request))


# --- files ------------------------------------------------------------------------------------


def test_the_owner_module_being_off_is_not_told_to_strangers(lw: LeaveWorld) -> None:
    file = upload(lw)
    lw.apply("dina", 0, attachment_file_id=str(file.pk))
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    stranger = lw.client("bob").get(f"{V}files/{file.pk}")
    assert stranger.status_code == 404  # no hint that the file exists
    owner = lw.client("dina").get(f"{V}files/{file.pk}")
    assert owner.status_code == 403 and owner.json()["error"]["code"] == "MODULE_DISABLED"


def test_downloads_are_sandboxed(lw: LeaveWorld) -> None:
    file = upload(lw)
    response = lw.client("dina").get(f"{V}files/{file.pk}")
    assert response["Content-Security-Policy"] == "default-src 'none'; sandbox"


# --- BR-65: applying again --------------------------------------------------------------------


def test_a_rejected_application_can_be_applied_for_again_only_once(lw: LeaveWorld) -> None:
    lw.grant("dina", ("leave.application.apply", "own"))
    client = lw.client("dina")
    app = lw.apply("dina", 0, 1)
    engine.decide(app.approval_request_id, lw.user("carol"), "rejected", "Busy")
    first = client.get(f"{V}leave/me/applications/{app.pk}").json()
    assert first["status"] == "rejected" and first["can_resubmit"] is True
    again = client.post(
        f"{V}leave/me/applications/{app.pk}/resubmit",
        {"start_date": day(7), "end_date": day(8)},
        format="json",
    )
    assert again.status_code == 201 and again.json()["resubmission_of"] == str(app.pk)
    assert client.get(f"{V}leave/me/applications/{app.pk}").json()["can_resubmit"] is False
    second = client.post(f"{V}leave/me/applications/{app.pk}/resubmit", {}, format="json")
    assert second.status_code == 409 and second.json()["error"]["code"] == "STATE_INVALID"
    assert LeaveApplication.objects.filter(resubmission_of=app).count() == 1
    pending = client.get(f"{V}leave/me/applications/{again.json()['id']}").json()
    assert pending["can_resubmit"] is False


def test_only_the_owner_is_offered_to_apply_again(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    engine.decide(app.approval_request_id, lw.user("carol"), "rejected", "No")
    lw.grant("carol", ("leave.application.view", "organization"))
    body = lw.client("carol").get(f"{V}leave/applications/{app.pk}").json()
    assert body["status"] == "rejected" and body["can_resubmit"] is False
    with pytest.raises(NotFound):
        leave.resubmit("00000000-0000-0000-0000-000000000000", {}, user=lw.user("dina"))


# --- the report uses what was granted ----------------------------------------------------------


def test_the_report_counts_the_days_stored_on_each_application(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0, 3)  # Monday to Thursday: 4 days
    engine.decide(app.approval_request_id, lw.user("carol"), "approved")
    leave.create_holiday({"date": day(1), "name": "Added later"})  # after the fact
    queryset = LeaveApplication.objects.all()
    end = MONDAY + dt.timedelta(days=30)
    assert reports.summary(queryset, MONDAY, end, "approved")["total_days"] == D("4.00")
    # A period that cuts the application is counted again, inside the period only.
    cut = reports.summary(queryset, MONDAY + dt.timedelta(days=2), end, "approved")
    assert cut["total_days"] == D("2.00")


def test_a_retired_file_is_not_an_unattached_upload(lw: LeaveWorld, settings: Any) -> None:
    settings.ORGFLOW_FILES_UNATTACHED_MAX_COUNT = 2
    first, second = upload(lw), upload(lw)
    for row in (first, second):
        FileObject.objects.filter(pk=row.pk).update(status="purged")
    upload(lw)  # retired files do not count toward the limit
    old = clock.now() - dt.timedelta(hours=files.PURGE_AFTER_HOURS + 1)
    FileObject.objects.filter(pk__in=[first.pk, second.pk]).update(created_at=old)
    assert files.purge_unlinked() == 0
    assert FileObject.objects.filter(pk=first.pk).exists()
    assert not AuditEntry.objects.filter(action="file.purge", entity_id=first.pk).exists()


def test_the_upload_audit_entry_masks_the_file_name(lw: LeaveWorld) -> None:
    row = upload(lw)
    entry = AuditEntry.objects.get(action="file.upload", entity_id=row.pk)
    assert "a.pdf" not in str(entry.changes)


def test_the_purge_audit_entry_masks_the_file_name(lw: LeaveWorld) -> None:
    row = upload(lw)
    old = clock.now() - dt.timedelta(hours=files.PURGE_AFTER_HOURS + 1)
    FileObject.objects.filter(pk=row.pk).update(created_at=old)
    assert files.purge_unlinked() == 1
    entry = AuditEntry.objects.get(action="file.purge", entity_id=row.pk)
    assert "a.pdf" not in str(entry.changes)
