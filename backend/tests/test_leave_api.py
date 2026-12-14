"""Leave and approvals over HTTP: permissions and scope, the approver's view, the consumer gate
and feature gates."""

from typing import Any

import pytest

from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from tests.leave_world import LeaveWorld, V, day

pytestmark = pytest.mark.django_db
OWN = ("leave.application.apply", "own")


def body(lw: LeaveWorld, start: int, end: int | None = None, **extra: Any) -> dict[str, Any]:
    return {
        "leave_type_id": str(lw.annual.pk),
        "start_date": day(start),
        "end_date": day(start if end is None else end),
        **extra,
    }


def error_code(response: Any) -> str:
    return str(response.json()["error"]["code"])


# --- applying ----------------------------------------------------------------------------------


def test_an_employee_applies_sees_it_and_cancels_it(lw: LeaveWorld) -> None:
    lw.grant("dina", OWN, ("leave.balance.view", "own"))
    client = lw.client("dina")
    preview = client.post(f"{V}leave/me/applications/preview", body(lw, 0, 4), format="json").json()
    assert preview["days"] == "5.00" and preview["ok"]
    created = client.post(f"{V}leave/me/applications", body(lw, 0, 4, reason="Trip"), format="json")
    assert created.status_code == 201, created.content
    app = created.json()
    assert app["status"] == "pending" and app["days"] == "5.00" and app["can_cancel"]
    assert app["approval_request_id"] is not None
    balances = {b["leave_type"]["code"]: b for b in client.get(f"{V}leave/me/balances").json()}
    assert balances["AL"]["available"] == "13.00" and balances["AL"]["used"] == "5.00"
    listing = client.get(f"{V}leave/me/applications").json()
    assert listing["count"] == 1 and listing["results"][0]["id"] == app["id"]
    assert client.get(f"{V}leave/me/applications?status=approved").json()["count"] == 0
    cancelled = client.post(f"{V}leave/me/applications/{app['id']}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    assert client.post(f"{V}leave/me/applications/{app['id']}/cancel").status_code == 409
    assert {b["leave_type"]["code"]: b for b in client.get(f"{V}leave/me/balances").json()}["AL"][
        "available"
    ] == "18.00"


def test_validation_errors_use_the_standard_shape(lw: LeaveWorld) -> None:
    lw.grant("dina", OWN)
    client = lw.client("dina")
    response = client.post(f"{V}leave/me/applications", body(lw, 0, 40), format="json")
    assert response.status_code == 400 and error_code(response) == "VALIDATION_ERROR"
    assert response.json()["error"]["details"][0]["code"] == "INSUFFICIENT_BALANCE"
    assert (
        client.post(f"{V}leave/me/applications", {"leave_type_id": "x"}, format="json").status_code
        == 400
    )
    assert client.post(f"{V}leave/me/applications", [1], format="json").status_code == 400


def test_a_user_without_an_employee_cannot_apply(lw: LeaveWorld) -> None:
    lw.grant("dan", OWN)
    response = lw.client("dan").post(f"{V}leave/me/applications", body(lw, 0), format="json")
    assert (
        response.status_code == 400
        and response.json()["error"]["details"][0]["code"] == "NO_EMPLOYEE"
    )


def test_my_endpoints_cannot_reach_someone_elses_application(lw: LeaveWorld) -> None:
    lw.grant("carol", OWN)
    other = lw.apply("dina", 0)
    client = lw.client("carol")
    assert client.get(f"{V}leave/me/applications/{other.pk}").status_code == 404
    assert client.post(f"{V}leave/me/applications/{other.pk}/cancel").status_code == 404


def test_the_employee_id_in_my_application_is_ignored(lw: LeaveWorld) -> None:
    lw.grant("carol", OWN)
    response = lw.client("carol").post(
        f"{V}leave/me/applications",
        body(lw, 0, employee_id=str(lw.w.employees["dina"].pk)),
        format="json",
    )
    assert response.status_code == 201
    assert response.json()["employee"]["id"] == str(lw.w.employees["carol"].pk)


def test_applying_on_behalf_needs_manage_and_scope(lw: LeaveWorld) -> None:
    lw.grant("carol", ("leave.application.manage", "reports"))
    client = lw.client("carol")
    ok = client.post(
        f"{V}leave/applications",
        body(lw, 0, employee_id=str(lw.w.employees["dina"].pk)),
        format="json",
    )
    assert ok.status_code == 201 and ok.json()["employee"]["full_name"] == "Dina"
    outside = client.post(
        f"{V}leave/applications",
        body(lw, 0, employee_id=str(lw.w.employees["fin"].pk)),
        format="json",
    )
    assert outside.status_code == 404
    assert (
        client.post(f"{V}leave/applications", body(lw, 0), format="json").status_code == 404
    )  # no employee_id


def test_resubmitting_a_rejected_application_over_http(lw: LeaveWorld) -> None:
    from orgflow.modules.approvals import services as engine

    lw.grant("dina", OWN)
    app = lw.apply("dina", 0, 1)
    engine.decide(app.approval_request_id, lw.user("carol"), "rejected", "no")
    response = lw.client("dina").post(
        f"{V}leave/me/applications/{app.pk}/resubmit",
        {"start_date": day(7), "end_date": day(8)},
        format="json",
    )
    assert response.status_code == 201 and response.json()["resubmission_of"] == str(app.pk)


# --- approver view -----------------------------------------------------------------------------


def test_the_approver_decides_through_the_inbox_and_sees_only_the_request(lw: LeaveWorld) -> None:
    lw.apply("dina", 0, 1, reason="Family event")
    carol = lw.client("carol")  # holds no leave permission at all
    inbox = carol.get(f"{V}approvals/inbox").json()
    assert inbox["count"] == 1
    item = inbox["results"][0]
    assert item["title"] == "Leave request from Dina" and item["requested_by"]["name"] == "Dina"
    assert "2 day" in item["summary"] and item["subject_type"] == "leave.application"
    detail = carol.get(f"{V}approvals/requests/{item['id']}").json()
    assert detail["can_decide"] and detail["status"] == "pending" and detail["current_level"] == 1
    fields = {f["key"]: f["value"] for f in detail["subject"]["fields"]}
    assert (
        fields["employee"] == "Dina"
        and fields["leave_type"] == "Annual"
        and fields["reason"] == "Family event"
    )
    assert fields["balance"].endswith("days")
    # No leave permission, so the leave screens stay closed to the approver.
    assert carol.get(f"{V}leave/applications").status_code == 403
    assert carol.get(f"{V}leave/employees/{lw.w.employees['dina'].pk}/balances").status_code == 403
    approved = carol.post(
        f"{V}approvals/requests/{item['id']}/approve", {"comment": "Enjoy"}, format="json"
    )
    assert approved.status_code == 200 and approved.json()["status"] == "approved"
    assert carol.get(f"{V}approvals/inbox").json()["count"] == 0
    assert carol.get(f"{V}approvals/history").json()["count"] == 1
    assert lw.client("dina").get(f"{V}approvals/history?status=approved").json()["count"] == 1


def test_rejecting_needs_a_comment(lw: LeaveWorld) -> None:
    lw.apply("dina", 0)
    carol = lw.client("carol")
    request_id = carol.get(f"{V}approvals/inbox").json()["results"][0]["id"]
    assert (
        carol.post(f"{V}approvals/requests/{request_id}/reject", {}, format="json").status_code
        == 400
    )
    done = carol.post(
        f"{V}approvals/requests/{request_id}/reject", {"comment": "Not possible"}, format="json"
    )
    assert done.status_code == 200 and done.json()["steps"][0]["comment"] == "Not possible"


def test_strangers_get_404_and_participants_can_comment(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    url = f"{V}approvals/requests/{app.approval_request_id}"
    for stranger in ("bob", "dan"):  # Alice, Dina's superior, may see it (see test_superiors)
        assert lw.client(stranger).get(url).status_code == 404, stranger
        assert lw.client(stranger).post(f"{url}/approve", {}, format="json").status_code == 404
        assert (
            lw.client(stranger).post(f"{url}/comments", {"body": "hi"}, format="json").status_code
            == 404
        )
    assert (
        lw.client("dina").post(f"{url}/comments", {"body": "Thanks"}, format="json").status_code
        == 200
    )
    detail = lw.client("carol").get(url).json()
    assert [c["body"] for c in detail["comments"]] == ["Thanks"]
    assert detail["comments"][0]["author"]["name"] == "Dina"


def test_the_requester_cannot_decide_and_can_withdraw(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    url = f"{V}approvals/requests/{app.approval_request_id}"
    dina = lw.client("dina")
    assert dina.get(url).json()["can_decide"] is False
    assert dina.post(f"{url}/approve", {}, format="json").status_code == 403
    withdrawn = dina.post(f"{url}/cancel")
    assert withdrawn.status_code == 200 and withdrawn.json()["status"] == "cancelled"
    from orgflow.modules.leave.models import LeaveApplication

    assert LeaveApplication.objects.get(pk=app.pk).status == "cancelled"
    assert (
        lw.client("carol")
        .post(f"{V}approvals/requests/{app.approval_request_id}/cancel")
        .status_code
        == 404
    )


def test_a_viewer_in_scope_can_open_the_request_without_being_an_approver(lw: LeaveWorld) -> None:
    app = lw.apply("dina", 0)
    lw.grant("bob", ("leave.application.view", "organization"))
    response = lw.client("bob").get(f"{V}approvals/requests/{app.approval_request_id}")
    assert response.status_code == 200 and response.json()["can_decide"] is False


def test_unknown_request_ids_are_404(lw: LeaveWorld) -> None:
    for request_id in ("00000000-0000-0000-0000-000000000000", "bad"):
        assert lw.client("carol").get(f"{V}approvals/requests/{request_id}").status_code == 404


# --- workflow configuration --------------------------------------------------------------------


def test_workflow_configuration_needs_the_permission_and_an_enabled_consumer(
    lw: LeaveWorld,
) -> None:
    assert lw.client("dina").get(f"{V}approvals/workflows").status_code == 403
    admin = lw.client("dan")  # the Administrator holds approvals.workflow.manage
    listing = admin.get(f"{V}approvals/workflows").json()
    assert [w["subject_type"] for w in listing] == ["leave.application"] and listing[0][
        "is_default"
    ]
    levels = [
        {"approver_rule": "line_manager", "name": "Manager"},
        {"approver_rule": "department_head"},
    ]
    saved = admin.put(
        f"{V}approvals/workflows/leave.application",
        {"name": "Leave", "levels": levels},
        format="json",
    )
    assert saved.status_code == 200 and not saved.json()["is_default"]
    assert [lv["approver_rule"] for lv in saved.json()["levels"]] == [
        "line_manager",
        "department_head",
    ]
    assert (
        admin.put(
            f"{V}approvals/workflows/leave.application", {"levels": []}, format="json"
        ).status_code
        == 400
    )
    assert admin.get(f"{V}approvals/workflows/nothing.here").status_code == 404
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    assert admin.get(f"{V}approvals/workflows").json() == []
    blocked = admin.get(f"{V}approvals/workflows/leave.application")
    assert blocked.status_code == 403 and error_code(blocked) == "MODULE_DISABLED"
    put = admin.put(f"{V}approvals/workflows/leave.application", {"levels": levels}, format="json")
    assert put.status_code == 403 and error_code(put) == "MODULE_DISABLED"


def test_the_administrator_manages_workflows_but_reads_no_leave_data(lw: LeaveWorld) -> None:
    admin = lw.client("dan")
    assert admin.get(f"{V}approvals/workflows").status_code == 200
    lw.apply("dina", 0)
    for path in (
        "leave/applications",
        "leave/reports/summary",
        f"leave/employees/{lw.w.employees['dina'].pk}/balances",
    ):
        assert admin.get(f"{V}{path}").status_code == 403, path
    assert (
        admin.get(f"{V}leave/types").status_code == 200
    )  # setup data is visible to everyone signed in


# --- scope -------------------------------------------------------------------------------------


def test_applications_in_scope_with_filters(lw: LeaveWorld) -> None:
    lw.apply("dina", 0)
    lw.apply("carol", 0)
    lw.apply("alice", 14)
    lw.grant("carol", ("leave.application.view", "reports"))
    client = lw.client("carol")
    rows = client.get(f"{V}leave/applications").json()
    assert {r["employee"]["full_name"] for r in rows["results"]} == {
        "Dina"
    }  # reports only, not herself
    lw.grant("bob", ("leave.application.view", "organization"))
    everyone = lw.client("bob")
    assert everyone.get(f"{V}leave/applications").json()["count"] == 3
    assert (
        everyone.get(f"{V}leave/applications?employee={lw.w.employees['carol'].pk}").json()["count"]
        == 1
    )
    assert (
        everyone.get(f"{V}leave/applications?department={lw.w.departments['Mobile'].pk}").json()[
            "count"
        ]
        == 1
    )
    assert everyone.get(f"{V}leave/applications?from={day(10)}").json()["count"] == 1
    assert everyone.get(f"{V}leave/applications?to={day(1)}").json()["count"] == 2
    assert (
        everyone.get(f"{V}leave/applications?status=approved").json()["count"] == 1
    )  # Alice: notice
    assert everyone.get(f"{V}leave/applications?status=bogus").status_code == 400
    assert everyone.get(f"{V}leave/applications?from=tomorrow").status_code == 400
    outside = lw.apply("alice", 21)
    assert client.get(f"{V}leave/applications/{outside.pk}").status_code == 404


def test_team_calendar_shows_approved_and_pending_in_scope(lw: LeaveWorld) -> None:
    from orgflow.modules.approvals import services as engine

    pending = lw.apply("dina", 0, 1)
    approved = lw.apply("carol", 2, 3)
    engine.decide(approved.approval_request_id, lw.user("alice"), "approved")
    rejected = lw.apply("alice", 0)
    lw.grant("alice", ("leave.application.view", "reports"))  # Carol and Dina
    client = lw.client("alice")
    items = client.get(f"{V}leave/calendar?from={day(0)}&to={day(6)}").json()
    assert {(i["application_id"], i["status"]) for i in items} == {
        (str(pending.pk), "pending"),
        (str(approved.pk), "approved"),
    }
    assert str(rejected.pk) not in {i["application_id"] for i in items}
    narrow = client.get(f"{V}leave/calendar?from={day(4)}&to={day(6)}").json()
    assert narrow == []
    for query in (
        "",
        f"?from={day(0)}",
        f"?from={day(5)}&to={day(0)}",
        f"?from={day(0)}&to={day(400)}",
    ):
        assert client.get(f"{V}leave/calendar{query}").status_code == 400, query


def test_balances_of_employees_and_adjustments(lw: LeaveWorld) -> None:
    lw.grant("carol", ("leave.balance.view", "reports"), ("leave.balance.adjust", "reports"))
    client = lw.client("carol")
    dina = lw.w.employees["dina"].pk
    balances = client.get(f"{V}leave/employees/{dina}/balances?year=2031").json()
    assert {b["leave_type"]["code"]: b["available"] for b in balances}["AL"] == "18.00"
    adjusted = client.post(
        f"{V}leave/employees/{dina}/adjustments",
        {"leave_type_id": str(lw.annual.pk), "year": 2031, "days": "2", "note": "Overtime"},
        format="json",
    )
    assert adjusted.status_code == 201 and adjusted.json()["delta"] == "2.00"
    ledger = client.get(
        f"{V}leave/employees/{dina}/ledger?year=2031&leave_type={lw.annual.pk}"
    ).json()
    assert {e["reason"] for e in ledger["results"]} == {"entitlement", "adjustment"}
    missing_note = client.post(
        f"{V}leave/employees/{dina}/adjustments",
        {"leave_type_id": str(lw.annual.pk), "year": 2031, "days": "2"},
        format="json",
    )
    assert missing_note.status_code == 400
    assert client.get(f"{V}leave/employees/{lw.w.employees['fin'].pk}/balances").status_code == 404
    assert client.get(f"{V}leave/employees/{dina}/balances?year=1999").status_code == 400


def test_report_and_csv_export_are_scoped(lw: LeaveWorld) -> None:
    from orgflow.modules.approvals import services as engine

    for name, manager in (("dina", "carol"), ("carol", "alice")):
        engine.decide(lw.apply(name, 0, 1).approval_request_id, lw.user(manager), "approved")
    lw.grant("carol", ("leave.report.view", "reports"))
    client = lw.client("carol")
    report = client.get(f"{V}leave/reports/summary?from=2031-03-01&to=2031-03-31").json()
    assert report["total_days"] == "2.00" and [r["department"]["name"] for r in report["rows"]] == [
        "Mobile"
    ]
    export = client.get(f"{V}leave/reports/summary/export?from=2031-03-01&to=2031-03-31")
    assert export.status_code == 200 and export["Content-Type"].startswith("text/csv")
    assert (
        "attachment" in export["Content-Disposition"]
        and export["X-Content-Type-Options"] == "nosniff"
    )
    assert export.content.decode().splitlines()[1] == "Mobile,Annual,2.00,1"
    assert client.get(f"{V}leave/reports/summary?status=nope").status_code == 400
    assert client.get(f"{V}leave/reports/summary?from=2031-01-01&to=2040-01-01").status_code == 400


# --- types and holidays ------------------------------------------------------------------------


def test_leave_types_and_holidays_over_http(lw: LeaveWorld) -> None:
    lw.grant("bob", ("leave.type.manage", "organization"))
    manager = lw.client("bob")
    created = manager.post(
        f"{V}leave/types",
        {"name": "Study", "code": "stu", "annual_days": "5", "color": 3, "allows_half_day": True},
        format="json",
    )
    assert created.status_code == 201 and created.json()["code"] == "STU"
    type_id = created.json()["id"]
    assert (
        manager.post(f"{V}leave/types", {"name": "study", "code": "X"}, format="json").status_code
        == 409
    )
    assert (
        manager.patch(f"{V}leave/types/{type_id}", {"is_active": False}, format="json").status_code
        == 200
    )

    def names(c: Any, q: str = "") -> list[str]:
        return [t["name"] for t in c.get(f"{V}leave/types{q}").json()]

    assert "Study" not in names(lw.client("dina")) and "Study" in names(
        manager, "?include_inactive=true"
    )
    assert "Study" not in names(lw.client("dina"), "?include_inactive=true")  # managers only
    assert manager.delete(f"{V}leave/types/{type_id}").status_code == 204
    assert manager.delete(f"{V}leave/types/{type_id}").status_code == 404
    holiday = manager.post(
        f"{V}leave/holidays", {"date": "2031-12-25", "name": "Winter"}, format="json"
    )
    assert holiday.status_code == 201
    assert (
        manager.post(
            f"{V}leave/holidays", {"date": "2031-12-25", "name": "Dup"}, format="json"
        ).status_code
        == 409
    )
    assert lw.client("dina").get(f"{V}leave/holidays?year=2031").json()[0]["name"] == "Winter"
    assert lw.client("dina").get(f"{V}leave/holidays?year=1").status_code == 400
    assert (
        lw.client("dina")
        .post(f"{V}leave/holidays", {"date": "2031-12-26", "name": "x"}, format="json")
        .status_code
        == 403
    )
    assert manager.delete(f"{V}leave/holidays/{holiday.json()['id']}").status_code == 204


# --- the consumer gate over HTTP ---------------------------------------------------------------


def test_with_leave_disabled_everything_is_closed_and_the_platform_shows_nothing(
    lw: LeaveWorld,
) -> None:
    lw.grant("dina", OWN)
    lw.grant("bob", ("leave.type.manage", "organization"), ("leave.report.view", "organization"))
    app = lw.apply("dina", 0)
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    dina, carol, bob = lw.client("dina"), lw.client("carol"), lw.client("bob")
    for method, path in (
        ("get", "leave/types"),
        ("get", "leave/me/balances"),
        ("get", "leave/me/applications"),
        ("get", "leave/reports/summary"),
        ("get", "leave/calendar"),
    ):
        response = getattr(dina if "me/" in path or path == "leave/types" else bob, method)(
            f"{V}{path}"
        )
        assert response.status_code == 403 and error_code(response) == "MODULE_DISABLED", path
    # Platform services accept nothing and show nothing for a disabled consumer.
    assert carol.get(f"{V}approvals/inbox").json()["count"] == 0
    assert dina.get(f"{V}approvals/history").json()["count"] == 0
    detail = carol.get(f"{V}approvals/requests/{app.approval_request_id}")
    assert detail.status_code == 403 and error_code(detail) == "MODULE_DISABLED"
    assert (
        carol.post(
            f"{V}approvals/requests/{app.approval_request_id}/approve", {}, format="json"
        ).status_code
        == 403
    )
    assert dina.get(f"{V}notifications").json()["count"] == 0
    assert ApprovalRequest.objects.get(pk=app.approval_request_id).status == "pending"  # untouched


def test_each_feature_can_be_switched_off_on_its_own(lw: LeaveWorld) -> None:
    lw.grant("dina", OWN, ("leave.balance.view", "own"))
    lw.grant("bob", ("leave.report.view", "organization"))
    dina = lw.client("dina")
    for feature, path, client in (
        ("leave.reports", "leave/reports/summary", lw.client("bob")),
        ("leave.balances", "leave/me/balances", dina),
        ("leave.applications", "leave/me/applications", dina),
    ):
        module_services.set_feature(feature, False, actor=SYSTEM_ACTOR)
        response = client.get(f"{V}{path}")
        assert response.status_code == 403 and error_code(response) == "FEATURE_DISABLED", feature
        module_services.set_feature(feature, True, actor=SYSTEM_ACTOR)
        assert client.get(f"{V}{path}").status_code == 200, feature


def test_types_and_holidays_can_be_read_while_any_feature_that_needs_them_is_on(
    lw: LeaveWorld,
) -> None:
    lw.grant("dina", OWN)
    lw.grant("bob", ("leave.type.manage", "organization"))
    dina, bob = lw.client("dina"), lw.client("bob")
    module_services.set_feature("leave.types", False, actor=SYSTEM_ACTOR)
    # Applying still needs the list of types, so reading works with only `types` switched off ...
    assert dina.get(f"{V}leave/types").status_code == 200
    assert dina.get(f"{V}leave/holidays").status_code == 200
    # ... but changing them needs the feature.
    created = bob.post(f"{V}leave/types", {"name": "X", "code": "X"}, format="json")
    assert created.status_code == 403 and error_code(created) == "FEATURE_DISABLED"
    holiday = bob.post(
        f"{V}leave/holidays", {"date": "2031-05-01", "name": "Labour"}, format="json"
    )
    assert holiday.status_code == 403 and error_code(holiday) == "FEATURE_DISABLED"
    for feature in ("leave.applications", "leave.balances"):
        module_services.set_feature(feature, False, actor=SYSTEM_ACTOR)
    response = dina.get(f"{V}leave/types")
    assert response.status_code == 403 and error_code(response) == "FEATURE_DISABLED"
    assert dina.get(f"{V}leave/holidays").status_code == 403


def test_leave_cannot_be_enabled_without_people_and_is_listed_as_available(lw: LeaveWorld) -> None:
    from orgflow.modules.modules.services import module_blockers

    assert module_blockers("leave").enable == []
