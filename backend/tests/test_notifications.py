"""In-app notifications: own items only, consumer gate, hidden when the source module is disabled,
read state (BR-98, BR-99)."""

import datetime as dt

import pytest

from orgflow.common.errors import ModuleDisabled, ValidationFailed
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import ConsumerNotDeclared
from orgflow.modules.notifications.interface import notify, unread_count
from orgflow.modules.notifications.models import Notification
from tests.leave_world import LeaveWorld, V

pytestmark = pytest.mark.django_db


def send(lw: LeaveWorld, who: str, title: str = "Hello", **extra: object) -> int:
    return notify([lw.w.users[who]], source_module="leave", kind="leave.test", title=title, **extra)  # type: ignore[arg-type]


def test_a_user_sees_only_their_own_notifications(lw: LeaveWorld) -> None:
    send(lw, "dina", "For Dina")
    send(lw, "carol", "For Carol")
    body = lw.client("dina").get(f"{V}notifications").json()
    assert [n["title"] for n in body["results"]] == ["For Dina"] and body["count"] == 1
    assert lw.client("carol").get(f"{V}notifications/unread-count").json() == {"count": 1}


def test_newest_first_and_unread_filter(lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    from orgflow.common import clock

    send(lw, "dina", "first")
    later = clock.now() + dt.timedelta(seconds=5)  # the fixed test clock never advances by itself
    monkeypatch.setattr(clock, "now", lambda: later)
    send(lw, "dina", "second")
    client = lw.client("dina")
    items = client.get(f"{V}notifications").json()["results"]
    assert [n["title"] for n in items] == ["second", "first"]
    client.post(f"{V}notifications/{items[0]['id']}/read")
    unread = client.get(f"{V}notifications?unread=true").json()
    assert [n["title"] for n in unread["results"]] == ["first"]
    assert client.get(f"{V}notifications?unread=maybe").status_code == 400
    assert client.get(f"{V}notifications?bogus=1").status_code == 400


def test_read_state(lw: LeaveWorld) -> None:
    send(lw, "dina", "one")
    send(lw, "dina", "two")
    client = lw.client("dina")
    first = client.get(f"{V}notifications").json()["results"][0]
    read = client.post(f"{V}notifications/{first['id']}/read").json()
    assert read["read_at"] is not None
    assert client.get(f"{V}notifications/unread-count").json() == {"count": 1}
    again = client.post(f"{V}notifications/{first['id']}/read").json()
    assert again["read_at"] == read["read_at"]  # idempotent
    assert client.post(f"{V}notifications/read-all").json() == {"updated": 1}
    assert client.get(f"{V}notifications/unread-count").json() == {"count": 0}
    assert client.post(f"{V}notifications/read-all").json() == {"updated": 0}


def test_nobody_can_read_or_mark_someone_elses_notification(lw: LeaveWorld) -> None:
    send(lw, "dina", "private")
    mine = Notification.objects.get()
    assert lw.client("carol").post(f"{V}notifications/{mine.pk}/read").status_code == 404
    assert lw.client("carol").post(f"{V}notifications/not-a-uuid/read").status_code == 404
    lw.client("carol").post(f"{V}notifications/read-all")
    mine.refresh_from_db()
    assert mine.read_at is None


def test_notifications_of_a_disabled_module_are_not_created_and_are_hidden(lw: LeaveWorld) -> None:
    send(lw, "dina", "while enabled")
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    client = lw.client("dina")
    assert client.get(f"{V}notifications").json()["count"] == 0
    assert client.get(f"{V}notifications/unread-count").json() == {"count": 0}
    assert client.post(f"{V}notifications/read-all").json() == {"updated": 0}
    with pytest.raises(ModuleDisabled):
        send(lw, "dina", "while disabled")
    assert Notification.objects.count() == 1
    module_services.set_module("leave", True, actor=SYSTEM_ACTOR)
    assert client.get(f"{V}notifications").json()["count"] == 1  # hidden, not deleted


def test_the_source_must_declare_that_it_consumes_notifications(lw: LeaveWorld) -> None:
    with pytest.raises(ConsumerNotDeclared):
        notify([lw.w.users["dina"]], source_module="files", kind="x", title="x")
    with pytest.raises(ConsumerNotDeclared):
        notify([lw.w.users["dina"]], source_module="nonexistent", kind="x", title="x")


def test_inactive_users_and_duplicates_are_skipped(lw: LeaveWorld) -> None:
    from orgflow.modules.accounts.interface import deactivate_user

    deactivate_user(lw.w.users["carol"].pk)
    dina = lw.w.users["dina"]
    count = notify([dina, dina.pk, lw.w.users["carol"]], source_module="leave", kind="k", title="t")
    assert count == 1 and Notification.objects.get().recipient_id == dina.pk
    assert notify([], source_module="leave", kind="k", title="t") == 0


def test_titles_and_links_are_validated(lw: LeaveWorld) -> None:
    for bad in (
        {"title": " "},
        {"title": "x", "link": "https://evil.example/x"},
        {"title": "x", "link": "//evil"},
    ):
        with pytest.raises(ValidationFailed):
            notify([lw.w.users["dina"]], source_module="leave", kind="k", **bad)
    assert send(lw, "dina", "ok", link="/leave/applications/1") == 1


def test_long_text_is_cut_to_the_column_size(lw: LeaveWorld) -> None:
    send(lw, "dina", "t" * 500, body="b" * 900)
    row = Notification.objects.get()
    assert len(row.title) == 200 and len(row.body) == 500


def test_unread_count_helper(lw: LeaveWorld) -> None:
    send(lw, "dina")
    send(lw, "dina")
    assert unread_count(lw.w.users["dina"]) == 2


def test_the_leave_flow_notifies_without_leaking_details(lw: LeaveWorld) -> None:
    """BR-99: the approver is told that approval is needed; the title carries no leave reason."""
    lw.apply("dina", 0, 1, reason="Medical: private diagnosis")
    row = Notification.objects.get(recipient=lw.w.users["carol"], kind="approval.requested")
    assert row.title == "Approval needed"
    assert "diagnosis" not in row.title + row.body + row.link
    assert row.link.startswith("/approvals/")


def test_applying_on_behalf_tells_the_employee(lw: LeaveWorld) -> None:
    from orgflow.modules.leave import services as leave

    bob = lw.user("bob")
    leave.apply(
        lw.emp("dina"),
        {"leave_type_id": str(lw.annual.pk), "start_date": "2031-03-10", "end_date": "2031-03-10"},
        user=bob,
    )
    assert (
        Notification.objects.filter(
            recipient=lw.w.users["dina"], kind="leave.applied_for_you"
        ).count()
        == 1
    )
