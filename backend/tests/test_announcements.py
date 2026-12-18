"""Announcements: audience, scope of the publisher, read-time re-check, scheduled publishing, read
and acknowledgement, the read status report, files, the API and the append-only records."""

from typing import Any

import pytest
from django.db import connection

from orgflow.common.errors import (
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.accounts.models import Role, UserRole
from orgflow.modules.announcements import jobs, policies, services
from orgflow.modules.announcements.models import Announcement
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.interface import upload
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people import interface as people
from tests.comm_world import CommWorld, V, at

pytestmark = pytest.mark.django_db
PUBLISH = "announcements.announcement.publish"
MANAGE = "announcements.announcement.manage"
REPORT = "announcements.report.view"
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def write(cw: CommWorld, who: str = "bob", **extra: Any) -> Announcement:
    data = {"title": "Notice", "body": "First paragraph.\n\n- one\n- two", **extra}
    return services.create(data, user=cw.user(who))


def publish(cw: CommWorld, ann: Announcement, who: str = "bob", **data: Any) -> Announcement:
    return services.publish(ann.pk, data, user=cw.user(who))


def feed_ids(cw: CommWorld, who: str) -> set[Any]:
    return set(services.feed(cw.user(who)).values_list("pk", flat=True))


def everyone(cw: CommWorld) -> None:
    cw.grant("bob", (PUBLISH, "organization"), (MANAGE, "organization"), (REPORT, "organization"))


# --- audience -----------------------------------------------------------------------------------


def test_an_organization_wide_announcement_reaches_every_active_account(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(cw, write(cw))
    for name in ("alice", "bob", "carol", "dina", "fin", "dan"):
        assert ann.pk in feed_ids(cw, name)
    # The author is not notified of their own announcement; everyone else is, once.
    notified = set(
        Notification.objects.filter(subject_id=str(ann.pk)).values_list(
            "recipient__email", flat=True
        )
    )
    assert "bob@example.invalid" not in notified and "alice@example.invalid" in notified
    assert ann.notified_count == len(notified)


def test_departments_include_their_sub_departments(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(
        cw,
        write(
            cw,
            audience="targeted",
            targets=[{"kind": "department", "id": str(cw.dept("Engineering").pk)}],
        ),
    )
    assert {n for n in ("alice", "bob", "carol", "dina", "fin") if ann.pk in feed_ids(cw, n)} == {
        "alice",
        "carol",
        "dina",
    }


def test_branches_access_levels_and_selected_people_can_be_mixed(cw: CommWorld) -> None:
    everyone(cw)
    role = Role.objects.create(name="Reviewers")
    UserRole.objects.create(user=cw.user("bob"), role=role)
    ann = publish(
        cw,
        write(
            cw,
            audience="targeted",
            targets=[
                {"kind": "branch", "id": str(cw.branch("Plant").pk)},
                {"kind": "role", "id": str(role.pk)},
                {"kind": "user", "id": str(cw.user("dina").pk)},
            ],
        ),
    )
    reached = {
        n for n in ("alice", "bob", "carol", "dina", "fin", "dan") if ann.pk in feed_ids(cw, n)
    }
    assert reached == {"carol", "fin", "bob", "dina"}


def test_a_deactivated_account_is_not_in_the_audience(cw: CommWorld) -> None:
    from orgflow.modules.accounts.interface import deactivate_user

    everyone(cw)
    ann = write(cw)
    deactivate_user(cw.user("fin").pk)
    publish(cw, ann)
    assert not services.audience_users(ann).filter(email="fin@example.invalid").exists()


# --- who may address whom -----------------------------------------------------------------------


def test_a_publisher_may_address_only_what_their_scope_reaches(cw: CommWorld) -> None:
    cw.grant("dina", (PUBLISH, "department"))  # Mobile
    mobile = {"kind": "department", "id": str(cw.dept("Mobile").pk)}
    finance = {"kind": "department", "id": str(cw.dept("Finance").pk)}
    assert write(cw, "dina", audience="targeted", targets=[mobile]).status == "draft"
    for refused in (
        {"audience": "targeted", "targets": [finance]},
        {"audience": "targeted", "targets": [mobile, finance]},
        {"audience": "targeted", "targets": [{"kind": "branch", "id": str(cw.branch("HQ").pk)}]},
        {
            "audience": "targeted",
            "targets": [{"kind": "role", "id": str(Role.objects.create(name="X").pk)}],
        },
        {"audience": "organization"},
    ):
        with pytest.raises(ValidationFailed) as caught:
            write(cw, "dina", **refused)
        assert caught.value.details[0]["field"] in ("targets", "audience")


def test_a_publisher_may_address_people_in_scope_only(cw: CommWorld) -> None:
    cw.grant("alice", (PUBLISH, "reports"))  # Carol and Dina report to Alice
    ok = write(
        cw, "alice", audience="targeted", targets=[{"kind": "user", "id": str(cw.user("dina").pk)}]
    )
    assert ok.status == "draft"
    with pytest.raises(ValidationFailed):
        write(
            cw,
            "alice",
            audience="targeted",
            targets=[{"kind": "user", "id": str(cw.user("bob").pk)}],
        )


def test_readers_do_not_learn_which_people_were_picked(cw: CommWorld) -> None:
    from orgflow.modules.announcements import bodies

    everyone(cw)
    ann = publish(
        cw,
        write(
            cw,
            audience="targeted",
            targets=[
                {"kind": "department", "id": str(cw.dept("Engineering").pk)},
                {"kind": "user", "id": str(cw.user("dina").pk)},
            ],
        ),
    )
    reader = bodies.detail(ann, cw.user("dina"))
    assert [t["kind"] for t in reader["targets"]] == ["department"]
    author = bodies.detail(ann, cw.user("bob"))
    assert sorted(t["kind"] for t in author["targets"]) == ["department", "user"]


def test_without_the_publish_right_nothing_can_be_written(cw: CommWorld) -> None:
    with pytest.raises(PermissionDenied):
        write(cw, "carol")
    response = cw.client("carol").post(
        f"{V}announcements", {"title": "x", "body": "y"}, format="json"
    )
    assert response.status_code == 403


def test_targets_must_exist_and_be_active(cw: CommWorld) -> None:
    everyone(cw)
    for bad in (
        [{"kind": "department", "id": "00000000-0000-4000-8000-000000000000"}],
        [{"kind": "nonsense", "id": str(cw.dept("HR").pk)}],
        [{"kind": "department"}],
        [],
    ):
        with pytest.raises(ValidationFailed):
            write(cw, audience="targeted", targets=bad)


def test_the_author_is_checked_again_when_it_is_published(cw: CommWorld) -> None:
    cw.grant("dina", (PUBLISH, "department"))
    draft = write(
        cw,
        "dina",
        audience="targeted",
        targets=[{"kind": "department", "id": str(cw.dept("Mobile").pk)}],
    )
    UserRole.objects.filter(user=cw.user("dina")).delete()
    with pytest.raises(NotFound):
        publish(cw, draft, "dina")


# --- reading and the re-check -------------------------------------------------------------------


def test_the_audience_is_checked_again_at_read_time(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(
        cw,
        write(
            cw,
            audience="targeted",
            targets=[{"kind": "department", "id": str(cw.dept("Backend").pk)}],
        ),
    )
    assert ann.pk in feed_ids(cw, "carol") and ann.pk not in feed_ids(cw, "fin")
    people.transfer_employee(cw.emp("carol"), department_id=cw.dept("Finance").pk)
    people.transfer_employee(cw.emp("fin"), department_id=cw.dept("Backend").pk)
    assert ann.pk not in feed_ids(cw, "carol") and ann.pk in feed_ids(cw, "fin")
    with pytest.raises(NotFound):
        services.mark_read(ann.pk, user=cw.user("carol"))
    assert cw.client("carol").get(f"{V}announcements/{ann.pk}").status_code == 404
    assert cw.client("fin").get(f"{V}announcements/{ann.pk}").status_code == 200


def test_expired_archived_and_future_announcements_are_not_in_the_feed(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    everyone(cw)
    short = publish(cw, write(cw, title="Short", expires_at=at(1).isoformat()))
    archived = publish(cw, write(cw, title="Old"))
    services.archive(archived.pk, user=cw.user("bob"))
    later = write(cw, title="Later")
    services.publish(later.pk, {"publish_at": at(2).isoformat()}, user=cw.user("bob"))
    assert feed_ids(cw, "carol") == {short.pk}
    cw.now(monkeypatch, at(2))
    assert feed_ids(cw, "carol") == set()


def test_pinned_first_then_newest(cw: CommWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    everyone(cw)
    first = publish(cw, write(cw, title="First"))
    cw.now(monkeypatch, at(hours=1))
    second = publish(cw, write(cw, title="Second"))
    cw.now(monkeypatch, at(hours=2))
    pinned = publish(cw, write(cw, title="Pinned", pinned=True))
    titles = [a.title for a in services.feed(cw.user("carol"))]
    assert titles == ["Pinned", "Second", "First"]
    assert {first.pk, second.pk, pinned.pk} == feed_ids(cw, "carol")


def test_read_once_and_acknowledge_once(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(cw, write(cw, requires_acknowledgement=True))
    carol = cw.user("carol")
    first = services.mark_read(ann.pk, user=carol)["read_at"]
    assert services.mark_read(ann.pk, user=carol)["read_at"] == first
    assert services.summary(carol) == {"unread": 0, "to_acknowledge": 1}
    state = services.acknowledge(ann.pk, user=carol)
    assert state["acknowledged_at"] is not None
    services.acknowledge(ann.pk, user=carol)
    assert ann.acknowledgements.count() == 1 and ann.reads.count() == 1
    assert AuditEntry.objects.filter(action="announcement.acknowledge").count() == 1
    assert services.summary(carol) == {"unread": 0, "to_acknowledge": 0}


def test_an_announcement_without_acknowledgement_cannot_be_acknowledged(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(cw, write(cw))
    with pytest.raises(StateInvalid):
        services.acknowledge(ann.pk, user=cw.user("carol"))


# --- scheduled publishing -----------------------------------------------------------------------


def test_a_scheduled_announcement_is_published_by_the_job_when_due(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    everyone(cw)
    ann = write(cw)
    services.publish(ann.pk, {"publish_at": at(hours=3).isoformat()}, user=cw.user("bob"))
    ann.refresh_from_db()
    assert ann.status == "scheduled" and feed_ids(cw, "carol") == set()
    assert services.publish_due() == 0
    cw.now(monkeypatch, at(hours=3))
    assert jobs.publish_due() == 1
    ann.refresh_from_db()
    assert ann.status == "published" and ann.published_at == at(hours=3)
    assert feed_ids(cw, "carol") == {ann.pk}
    assert (
        Notification.objects.filter(subject_id=str(ann.pk), recipient=cw.user("carol")).count() == 1
    )
    assert services.publish_due() == 0  # nothing is published or told twice


def test_a_schedule_can_be_taken_back(cw: CommWorld) -> None:
    everyone(cw)
    ann = write(cw)
    services.publish(ann.pk, {"publish_at": at(1).isoformat()}, user=cw.user("bob"))
    with pytest.raises(StateInvalid):
        services.update(ann.pk, {"title": "New"}, user=cw.user("bob"))
    assert services.unschedule(ann.pk, user=cw.user("bob")).status == "draft"


def test_a_scheduled_announcement_the_author_may_no_longer_send_goes_back_to_draft(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    cw.grant("dina", (PUBLISH, "department"))
    ann = write(
        cw,
        "dina",
        audience="targeted",
        targets=[{"kind": "department", "id": str(cw.dept("Mobile").pk)}],
    )
    services.publish(ann.pk, {"publish_at": at(1).isoformat()}, user=cw.user("dina"))
    UserRole.objects.filter(user=cw.user("dina")).delete()
    cw.now(monkeypatch, at(1))
    assert services.publish_due() == 0
    ann.refresh_from_db()
    assert ann.status == "draft" and ann.publish_at is None
    assert Notification.objects.filter(
        recipient=cw.user("dina"), kind="announcements.not_published"
    ).exists()
    assert AuditEntry.objects.filter(action="announcement.schedule_failed").exists()


def test_the_publishing_time_and_expiry_are_checked(cw: CommWorld) -> None:
    everyone(cw)
    ann = write(cw, expires_at=at(1).isoformat())
    with pytest.raises(ValidationFailed):
        services.publish(ann.pk, {"publish_at": at(2).isoformat()}, user=cw.user("bob"))
    with pytest.raises(ValidationFailed):
        services.publish(ann.pk, {"publish_at": at(900).isoformat()}, user=cw.user("bob"))
    with pytest.raises(ValidationFailed):
        write(cw, expires_at=at(-1).isoformat())


# --- who runs the announcement ------------------------------------------------------------------


def test_a_manager_in_scope_changes_and_archives_others_announcements(cw: CommWorld) -> None:
    cw.grant("bob", (PUBLISH, "organization"))
    cw.grant("dina", (PUBLISH, "organization"))
    cw.grant("alice", (MANAGE, "reports"))  # Carol and Dina report (directly or not) to Alice
    bobs = write(cw, "bob")
    with pytest.raises(NotFound):  # Alice's scope does not reach Bob
        services.archive(bobs.pk, user=cw.user("alice"))
    mine = write(cw, "dina")
    assert services.update(mine.pk, {"title": "Better"}, user=cw.user("alice")).title == "Better"
    assert services.archive(mine.pk, user=cw.user("alice")).status == "archived"
    other = write(cw, "dina")
    with pytest.raises(NotFound):  # only the author publishes
        services.publish(other.pk, {}, user=cw.user("alice"))


def test_only_a_draft_is_deleted_and_the_audience_of_a_published_one_is_fixed(
    cw: CommWorld,
) -> None:
    everyone(cw)
    ann = publish(cw, write(cw))
    with pytest.raises(StateInvalid):
        services.delete(ann.pk, user=cw.user("bob"))
    with pytest.raises(StateInvalid):
        services.update(ann.pk, {"audience": "targeted", "targets": []}, user=cw.user("bob"))
    assert services.update(ann.pk, {"title": "Corrected"}, user=cw.user("bob")).title == "Corrected"
    draft = write(cw)
    services.delete(draft.pk, user=cw.user("bob"))
    assert not Announcement.objects.filter(pk=draft.pk).exists()


def test_text_is_plain_and_bounded(cw: CommWorld) -> None:
    everyone(cw)
    ok = write(cw, body="<b>bold</b> & more\r\n- bullet")
    assert ok.body == "<b>bold</b> & more\n- bullet"  # stored as text; clients draw it as text
    for bad in (
        {"body": "x" * 10001},
        {"body": "bad\x00char"},
        {"title": ""},
        {"title": "x" * 201},
    ):
        with pytest.raises(ValidationFailed):
            write(cw, **bad)


# --- the read status report ---------------------------------------------------------------------


def test_the_report_counts_per_department_and_lists_who_has_not_read(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(cw, write(cw, requires_acknowledgement=True))
    services.mark_read(ann.pk, user=cw.user("carol"))
    services.acknowledge(ann.pk, user=cw.user("carol"))
    services.mark_read(ann.pk, user=cw.user("dina"))
    report = services.report(ann)
    assert report["read"] == 2 and report["acknowledged"] == 1
    by_name = {d["department"]: d for d in report["departments"]}
    assert by_name["Backend"] == {
        "department_id": cw.dept("Backend").pk,
        "department": "Backend",
        "audience": 1,
        "read": 1,
        "acknowledged": 1,
    }
    assert by_name["Mobile"]["read"] == 1 and by_name["Mobile"]["acknowledged"] == 0
    assert by_name["No department"]["audience"] == 2  # the two administrators have no employee
    unread = list(services.readers(ann, "unread"))
    assert cw.user("carol").pk not in {u.pk for u in unread}
    assert {u.pk for u in services.readers(ann, "acknowledged")} == {cw.user("carol").pk}
    assert {u.pk for u in services.readers(ann, "read")} == {
        cw.user("carol").pk,
        cw.user("dina").pk,
    }
    assert report["audience"] == len(list(services.readers(ann, "all")))


def test_a_reader_outside_the_audience_is_not_counted(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(
        cw,
        write(cw, audience="targeted", targets=[{"kind": "user", "id": str(cw.user("carol").pk)}]),
    )
    services.mark_read(ann.pk, user=cw.user("carol"))
    people.transfer_employee(cw.emp("carol"), department_id=cw.dept("HR").pk)
    assert services.report(ann)["audience"] == 1  # still the selected person


# --- API, scopes and 404s -----------------------------------------------------------------------


def test_the_api_feed_detail_read_and_acknowledge(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(cw, write(cw, requires_acknowledgement=True, pinned=True))
    client = cw.client("carol")
    rows = client.get(f"{V}announcements").json()["results"]
    assert rows[0]["id"] == str(ann.pk) and rows[0]["read"] is False and rows[0]["pinned"] is True
    assert "body" not in rows[0] and rows[0]["excerpt"].startswith("First paragraph.")
    detail = client.get(f"{V}announcements/{ann.pk}").json()
    assert detail["body"].startswith("First") and detail["read"] is False  # opening is not reading
    assert client.get(f"{V}announcements?unread=true").json()["count"] == 1
    assert client.post(f"{V}announcements/{ann.pk}/read").json()["read_at"] is not None
    assert client.get(f"{V}announcements?unread=true").json()["count"] == 0
    assert client.get(f"{V}announcements?pending=true").json()["count"] == 1
    assert client.post(f"{V}announcements/{ann.pk}/acknowledge").status_code == 200
    assert client.get(f"{V}announcements/summary").json() == {"unread": 0, "to_acknowledge": 0}
    assert client.get(f"{V}announcements?nonsense=1").status_code == 400


def test_outsiders_and_the_administrator_get_not_found(cw: CommWorld) -> None:
    everyone(cw)
    targeted = publish(
        cw,
        write(cw, audience="targeted", targets=[{"kind": "user", "id": str(cw.user("carol").pk)}]),
    )
    draft = write(cw)
    for who in ("dina", "dan"):
        client = cw.client(who)
        for path in (f"announcements/{targeted.pk}", f"announcements/{draft.pk}"):
            assert client.get(V + path).status_code == 404, (who, path)
        assert client.post(f"{V}announcements/{targeted.pk}/read").status_code == 404
        assert client.get(f"{V}announcements/{targeted.pk}/report").status_code == 404
        assert client.get(f"{V}announcements/{targeted.pk}/readers").status_code == 404
    assert cw.client("carol").get(f"{V}announcements/{draft.pk}").status_code == 404
    assert cw.client("carol").get(f"{V}announcements/{targeted.pk}").status_code == 200


def test_report_and_manage_lists_follow_scope(cw: CommWorld) -> None:
    cw.grant("bob", (PUBLISH, "organization"))
    cw.grant("alice", (REPORT, "reports"))
    cw.grant("dina", (PUBLISH, "own"))
    cw.grant("dina", (PUBLISH, "organization"))
    ann = publish(cw, write(cw, "dina"), "dina")
    bobs = publish(cw, write(cw, "bob"), "bob")
    alice = cw.client("alice")
    assert alice.get(f"{V}announcements/{ann.pk}/report").status_code == 200
    assert alice.get(f"{V}announcements/{bobs.pk}/report").status_code == 404
    listed = {r["id"] for r in alice.get(f"{V}announcements/managed").json()["results"]}
    assert listed == {str(ann.pk)}
    assert cw.client("carol").get(f"{V}announcements/managed").status_code == 403
    readers = alice.get(f"{V}announcements/{ann.pk}/readers?which=unread").json()
    assert readers["count"] >= 1 and {"name", "read_at", "acknowledged_at"} <= set(
        readers["results"][0]
    )
    assert alice.get(f"{V}announcements/{ann.pk}/readers?which=bogus").status_code == 400


def test_attachments_follow_the_announcement(cw: CommWorld, files_dir: Any) -> None:
    everyone(cw)
    ann = write(cw)
    bob = cw.user("bob")
    file = upload(user=bob, purpose=policies.ATTACHMENT_PURPOSE, filename="plan.pdf", content=PDF)
    services.attach(ann.pk, file.pk, user=bob)
    carol = cw.client("carol")
    assert carol.get(f"{V}files/{file.pk}").status_code == 404  # still a draft
    publish(cw, ann)
    assert carol.get(f"{V}files/{file.pk}").status_code == 200
    assert cw.client("dan").get(f"{V}files/{file.pk}").status_code == 200  # org-wide
    assert [f["name"] for f in carol.get(f"{V}announcements/{ann.pk}/attachments").json()] == [
        "plan.pdf"
    ]
    targeted = publish(
        cw,
        write(cw, audience="targeted", targets=[{"kind": "user", "id": str(cw.user("alice").pk)}]),
    )
    second = upload(user=bob, purpose=policies.ATTACHMENT_PURPOSE, filename="b.pdf", content=PDF)
    services.attach(targeted.pk, second.pk, user=bob)
    assert carol.get(f"{V}files/{second.pk}").status_code == 404
    assert cw.client("alice").get(f"{V}files/{second.pk}").status_code == 200
    # Someone without the right cannot upload for the purpose.
    with pytest.raises(PermissionDenied):
        upload(
            user=cw.user("carol"),
            purpose=policies.ATTACHMENT_PURPOSE,
            filename="c.pdf",
            content=PDF,
        )
    services.detach(ann.pk, file.pk, user=bob)
    assert carol.get(f"{V}files/{file.pk}").status_code == 404


def test_the_modules_gates_apply(cw: CommWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    everyone(cw)
    module_services.set_module("announcements", False, actor=SYSTEM_ACTOR)
    assert cw.client("carol").get(f"{V}announcements").status_code == 403
    with pytest.raises(ModuleDisabled):
        write(cw)


def test_reads_and_acknowledgements_are_append_only_for_the_runtime_role(settings: Any) -> None:
    with connection.cursor() as cursor:
        for table in (
            "announcements_announcementread",
            "announcements_announcementacknowledgement",
        ):
            cursor.execute(
                f"SELECT has_table_privilege(%s, '{table}', 'UPDATE'), "
                f"has_table_privilege(%s, '{table}', 'DELETE'), "
                f"has_table_privilege(%s, '{table}', 'INSERT')",
                [settings.ORGFLOW_DB_APP_ROLE] * 3,
            )
            assert cursor.fetchone() == (False, False, True), table


def test_the_feed_runs_the_same_queries_however_many_announcements(cw: CommWorld) -> None:
    from django.test.utils import CaptureQueriesContext

    everyone(cw)
    client = cw.client("carol")

    def count() -> int:
        client.get(f"{V}announcements")
        with CaptureQueriesContext(connection) as queries:
            assert client.get(f"{V}announcements").status_code == 200
        return len(queries)

    publish(cw, write(cw, title="One"))
    few = count()
    for i in range(8):
        publish(cw, write(cw, title=f"More {i}"))
    assert count() == few


def test_publishing_is_audited_with_the_publisher(cw: CommWorld) -> None:
    everyone(cw)
    ann = publish(cw, write(cw))
    entry = AuditEntry.objects.get(action="announcement.publish", entity_id=str(ann.pk))
    assert entry.actor_user_id == cw.user("bob").pk
