"""The Phase 7 services work as the application's database role, which cannot update or delete the
append-only tables (migrations announcements.0002, messaging.0002 and documents.0002): no service
locks or changes those rows, whatever the tests' own (owner) connection would allow."""

import threading
from typing import Any

import pytest
from django.db import connection, connections

from orgflow.modules.announcements import services as announcements
from orgflow.modules.calendar import services as calendar
from orgflow.modules.documents import policies as document_policies
from orgflow.modules.documents import services as documents
from orgflow.modules.files.interface import upload
from orgflow.modules.messaging import services as messaging
from tests.comm_world import CommWorld

pytestmark = pytest.mark.django_db(transaction=True)
PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
PDF2 = b"%PDF-1.4\n2 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def as_runtime_role(settings: Any, work: Any) -> Any:
    out: list[Any] = []

    def go() -> None:
        wrapper = connections["default"]
        wrapper.settings_dict = {**wrapper.settings_dict, "USER": settings.ORGFLOW_DB_APP_ROLE}
        try:
            out.append(work())
        except Exception as exc:  # noqa: BLE001
            out.append(exc)
        finally:
            connection.close()

    thread = threading.Thread(target=go)
    thread.start()
    thread.join()
    if isinstance(out[0], Exception):
        raise out[0]
    return out[0]


def test_announcements_are_read_and_acknowledged_by_the_runtime_role(
    cw: CommWorld, settings: Any
) -> None:
    cw.grant("bob", ("announcements.announcement.publish", "organization"))
    bob, carol = cw.user("bob"), cw.user("carol")
    ann = announcements.create(
        {"title": "Notice", "body": "Text", "requires_acknowledgement": True}, user=bob
    )
    announcements.publish(ann.pk, {}, user=bob)

    def work() -> Any:
        announcements.mark_read(ann.pk, user=carol)
        announcements.acknowledge(ann.pk, user=carol)
        announcements.acknowledge(ann.pk, user=carol)
        found = announcements.get(ann.pk)
        assert found is not None
        return announcements.report(found)

    report = as_runtime_role(settings, work)
    assert (report["read"], report["acknowledged"]) == (1, 1)


def test_messages_are_edited_deleted_and_moderated_by_the_runtime_role(
    cw: CommWorld, settings: Any
) -> None:
    for name in ("alice", "carol"):
        cw.grant(name, ("messaging.message.send", "own"), ("people.employee.view", "organization"))
    cw.grant("bob", ("messaging.admin.moderate", "organization"))
    alice, carol, bob = cw.user("alice"), cw.user("carol"), cw.user("bob")
    talk = messaging.start_direct(alice, carol.pk)
    first = messaging.send(alice, talk.pk, {"body": "one"})
    second = messaging.send(alice, talk.pk, {"body": "two"})
    messaging.report(carol, second.pk, {"reason": "Rude"})

    def work() -> Any:
        messaging.edit(alice, first.pk, {"body": "one, corrected"})
        messaging.edit(alice, first.pk, {"body": "one, again"})
        messaging.delete(alice, first.pk)
        messaging.remove_message(bob, second.pk, {"reason": "Rude"})
        return messaging.messages_for(carol, talk.pk, changed_since=0)[0]

    rows = as_runtime_role(settings, work)
    assert [(m.body, m.deleted_at is not None) for m in rows] == [("", True), ("", True)]
    assert first.edits.count() == 2


def test_documents_get_versions_and_are_deleted_by_the_runtime_role(
    cw: CommWorld, settings: Any
) -> None:
    cw.grant(
        "bob", ("documents.folder.create", "organization"), ("documents.document.upload", "own")
    )
    bob = cw.user("bob")
    folder = documents.create_folder(bob, {"name": "Library"})
    first = upload(user=bob, purpose=document_policies.FILE_PURPOSE, filename="a.pdf", content=PDF)
    second = upload(
        user=bob, purpose=document_policies.FILE_PURPOSE, filename="b.pdf", content=PDF2
    )
    doc = documents.create_document(bob, folder.pk, {"title": "Policy", "file_id": str(first.pk)})

    def work() -> Any:
        documents.add_version(bob, doc.pk, {"file_id": str(second.pk)})
        documents.update_document(bob, doc.pk, {"title": "Policy v2"})
        documents.delete_document(bob, doc.pk)
        return documents.document_counts([folder.pk])

    assert as_runtime_role(settings, work) == {}


def test_reminders_are_sent_by_the_runtime_role(cw: CommWorld, settings: Any) -> None:
    cw.grant("alice", ("calendar.event.create", "own"))
    alice = cw.user("alice")
    calendar.create(
        alice,
        {
            "title": "Review",
            "start": "2031-03-03T08:20:00Z",
            "end": "2031-03-03T09:00:00Z",
            "reminder_minutes": 30,
        },
    )
    assert as_runtime_role(settings, calendar.send_due_reminders) == 1
    assert as_runtime_role(settings, calendar.send_due_reminders) == 0
