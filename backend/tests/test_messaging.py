"""Messaging: who may message whom, groups and their admins, unread counts, polling, edits and
deletions, push without text, muting, moderation, search and privacy."""

from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.common.errors import (
    FeatureDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.files.interface import upload
from orgflow.modules.messaging import policies, services
from orgflow.modules.messaging.models import Conversation, Message, MessageEdit, Participant
from orgflow.modules.notifications.models import Notification
from tests.comm_world import CommWorld, V, at

pytestmark = pytest.mark.django_db
SEND = "messaging.message.send"
GROUP = "messaging.group.create"
MODERATE = "messaging.admin.moderate"
PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f"
    b"\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe\x02\xfe\xa7\x9a\xa0\xa0\x00\x00"
    b"\x00\x00IEND\xaeB`\x82"
)


def chat(cw: CommWorld, *names: str, directory: bool = True) -> None:
    """Everyone named may message; with ``directory`` they also see the whole directory."""
    for name in names:
        cw.grant(name, (SEND, "own"))
        if directory:
            cw.grant(name, ("people.employee.view", "organization"))


def direct(cw: CommWorld, a: str, b: str) -> Conversation:
    return services.start_direct(cw.user(a), cw.user(b).pk)


def say(
    cw: CommWorld, who: str, conversation: Conversation, body: str = "hello", **extra: Any
) -> Message:
    return services.send(cw.user(who), conversation.pk, {"body": body, **extra})


def group(cw: CommWorld, owner: str, *members: str, title: str = "Team") -> Conversation:
    cw.grant(owner, (GROUP, "own"))
    return services.create_group(
        cw.user(owner), {"title": title, "member_ids": [str(cw.user(m).pk) for m in members]}
    )


# --- who may message whom -----------------------------------------------------------------------


def test_a_direct_conversation_is_one_per_pair(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    first = direct(cw, "alice", "carol")
    assert direct(cw, "carol", "alice").pk == first.pk
    assert direct(cw, "alice", "carol").pk == first.pk
    assert Conversation.objects.filter(kind="direct").count() == 1
    assert Participant.objects.filter(conversation=first).count() == 2


def test_the_api_says_201_then_200(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    client = cw.client("alice")
    body = {"kind": "direct", "user_id": str(cw.user("carol").pk)}
    made = client.post(f"{V}messaging/conversations", body, format="json")
    again = client.post(f"{V}messaging/conversations", body, format="json")
    assert (made.status_code, again.status_code) == (201, 200)
    assert made.json()["id"] == again.json()["id"]
    assert made.json()["title"] == "Carol" and made.json()["kind"] == "direct"
    assert (
        client.post(f"{V}messaging/conversations", {"kind": "x"}, format="json").status_code == 400
    )


def test_someone_outside_your_directory_scope_cannot_be_messaged(cw: CommWorld) -> None:
    chat(cw, "carol", "dina", directory=False)
    cw.grant("carol", ("people.employee.view", "reports"))  # Carol sees Dina only
    assert direct(cw, "carol", "dina")
    chat(cw, "bob", directory=False)
    for who, target in (("carol", "bob"), ("dina", "carol")):
        with pytest.raises(ValidationFailed) as caught:
            direct(cw, who, target)
        assert caught.value.details[0]["code"] == "NOT_AVAILABLE"


def test_both_people_need_the_messaging_right_and_nobody_messages_themselves(cw: CommWorld) -> None:
    chat(cw, "alice")
    for target in ("carol", "alice"):
        with pytest.raises(ValidationFailed):
            direct(cw, "alice", target)  # Carol holds no right; Alice is herself
    with pytest.raises(ValidationFailed):
        services.start_direct(cw.user("alice"), "not-an-id")


def test_people_who_share_a_group_can_message_each_other(cw: CommWorld) -> None:
    chat(cw, "alice", "bob", "carol", directory=False)
    cw.grant("alice", ("people.employee.view", "organization"))
    with pytest.raises(ValidationFailed):
        direct(cw, "bob", "carol")
    group(cw, "alice", "bob", "carol")
    assert direct(cw, "bob", "carol")
    assert {u["name"] for u in cw.client("bob").get(f"{V}messaging/people").json()["results"]} == {
        "Alice",
        "Carol",
    }


def test_the_people_list_shows_those_who_can_be_messaged(cw: CommWorld) -> None:
    chat(cw, "alice", "bob")
    cw.grant(
        "carol", ("people.employee.view", "organization")
    )  # visible but holds no messaging right
    names = {u["name"] for u in cw.client("alice").get(f"{V}messaging/people").json()["results"]}
    assert names == {"Bob"}
    found = cw.client("alice").get(f"{V}messaging/people?q=bo").json()["results"]
    assert [u["name"] for u in found] == ["Bob"]


# --- groups -------------------------------------------------------------------------------------


def test_a_group_needs_the_group_right_and_messageable_members(cw: CommWorld) -> None:
    chat(cw, "alice", "bob", "carol")
    with pytest.raises(PermissionDenied):
        services.create_group(cw.user("alice"), {"title": "X", "member_ids": []})
    cw.grant("alice", (GROUP, "own"))
    with pytest.raises(ValidationFailed):  # Dina holds no messaging right
        services.create_group(
            cw.user("alice"), {"title": "X", "member_ids": [str(cw.user("dina").pk)]}
        )
    with pytest.raises(ValidationFailed):
        services.create_group(cw.user("alice"), {"title": "", "member_ids": []})
    made = group(cw, "alice", "bob", "carol")
    assert made.kind == "group" and made.participants.count() == 3
    assert made.participants.get(user=cw.user("alice")).role == "admin"


def test_group_admins_add_remove_and_promote(cw: CommWorld) -> None:
    chat(cw, "alice", "bob", "carol", "dina")
    team = group(cw, "alice", "bob")
    with pytest.raises(PermissionDenied):
        services.add_member(cw.user("bob"), team.pk, cw.user("carol").pk)
    services.add_member(cw.user("alice"), team.pk, cw.user("carol").pk)
    with pytest.raises(StateInvalid):
        services.add_member(cw.user("alice"), team.pk, cw.user("carol").pk)
    services.set_role(cw.user("alice"), team.pk, cw.user("bob").pk, "admin")
    services.add_member(cw.user("bob"), team.pk, cw.user("dina").pk)
    services.remove_member(cw.user("bob"), team.pk, cw.user("dina").pk)
    assert not policies.active_participant(cw.user("dina"), team.pk)
    with pytest.raises(StateInvalid):
        services.remove_member(cw.user("alice"), team.pk, cw.user("alice").pk)  # use leave
    assert cw.client("dina").get(f"{V}messaging/conversations/{team.pk}").status_code == 404
    renamed = services.rename(cw.user("bob"), team.pk, {"title": "Ops"})
    assert renamed.title == "Ops"
    assert AuditEntry.objects.filter(action="conversation.add_member").count() == 2


def test_leaving_a_group_keeps_an_admin_and_the_last_one_archives_it(cw: CommWorld) -> None:
    chat(cw, "alice", "bob", "carol")
    team = group(cw, "alice", "bob", "carol")
    services.leave(cw.user("alice"), team.pk)
    admins = list(team.participants.filter(left_at__isnull=True, role="admin"))
    assert len(admins) == 1  # one of the remaining members took over
    services.leave(admins[0].user, team.pk)
    heir = team.participants.get(left_at__isnull=True)
    assert heir.role == "admin"
    services.leave(heir.user, team.pk)
    team.refresh_from_db()
    assert team.archived
    with pytest.raises(StateInvalid):
        services.leave(cw.user("alice"), direct(cw, "alice", "bob").pk)


def test_a_group_always_keeps_one_admin(cw: CommWorld) -> None:
    chat(cw, "alice", "bob")
    team = group(cw, "alice", "bob")
    with pytest.raises(StateInvalid):
        services.set_role(cw.user("alice"), team.pk, cw.user("alice").pk, "member")
    with pytest.raises(ValidationFailed):
        services.set_role(cw.user("alice"), team.pk, cw.user("bob").pk, "owner")


def test_someone_added_later_sees_only_what_is_written_after(cw: CommWorld) -> None:
    chat(cw, "alice", "bob", "carol")
    team = group(cw, "alice", "bob")
    say(cw, "alice", team, "before")
    services.add_member(cw.user("alice"), team.pk, cw.user("carol").pk)
    say(cw, "alice", team, "after")
    rows, _, _ = services.messages_for(cw.user("carol"), team.pk)
    assert [m.body for m in rows] == ["after"]
    assert services.search(cw.user("carol"), "before").count() == 0
    services.remove_member(cw.user("alice"), team.pk, cw.user("carol").pk)
    say(cw, "alice", team, "gap")
    services.add_member(cw.user("alice"), team.pk, cw.user("carol").pk)
    rows, _, _ = services.messages_for(cw.user("carol"), team.pk)
    assert [m.body for m in rows] == []  # what was written while away stays unseen


def test_a_reply_never_quotes_what_was_written_before_the_reader_joined(cw: CommWorld) -> None:
    chat(cw, "alice", "bob", "carol")
    team = group(cw, "alice", "bob")
    first = say(cw, "alice", team, "a secret from before")
    services.add_member(cw.user("alice"), team.pk, cw.user("carol").pk)
    say(cw, "alice", team, "replying to the old one", reply_to_id=str(first.pk))
    carol = cw.client("carol").get(f"{V}messaging/conversations/{team.pk}/messages").json()
    assert [m["body"] for m in carol["results"]] == ["replying to the old one"]
    quote = carol["results"][0]["reply_to"]
    assert quote == {
        "id": None,
        "sender": None,
        "excerpt": "",
        "deleted": False,
        "unavailable": True,
    }
    assert "secret" not in str(carol)
    bob = cw.client("bob").get(f"{V}messaging/conversations/{team.pk}/messages").json()
    shown = bob["results"][-1]["reply_to"]
    assert shown["excerpt"] == "a secret from before" and shown["unavailable"] is False


def test_a_member_does_not_see_whether_others_muted(cw: CommWorld) -> None:
    chat(cw, "alice", "bob")
    team = group(cw, "alice", "bob")
    services.set_muted(cw.user("bob"), team.pk, True)
    for who, expected in (("alice", {}), ("bob", {"muted": True})):
        body = cw.client(who).get(f"{V}messaging/conversations/{team.pk}").json()
        bobs = next(m for m in body["members"] if m["id"] == str(cw.user("bob").pk))
        assert {k: v for k, v in bobs.items() if k == "muted"} == expected


def test_switching_a_feature_off_hides_its_conversations_everywhere(cw: CommWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    say(cw, "carol", talk, "findable words")
    team = group(cw, "alice", "carol", title="Crew")
    say(cw, "carol", team, "findable group words")
    client = cw.client("alice")
    assert client.get(f"{V}messaging/summary").json()["unread_messages"] == 2
    module_services.set_feature("messaging.direct", False, actor=SYSTEM_ACTOR)
    listed = client.get(f"{V}messaging/conversations").json()["results"]
    assert [c["id"] for c in listed] == [str(team.pk)]
    assert client.get(f"{V}messaging/summary").json()["unread_messages"] == 1
    hits = client.get(f"{V}messaging/search?q=findable").json()["results"]
    assert [h["conversation"]["id"] for h in hits] == [str(team.pk)]


def test_archived_groups_cannot_be_written_in(cw: CommWorld) -> None:
    chat(cw, "alice", "bob")
    team = group(cw, "alice", "bob")
    with pytest.raises(PermissionDenied):
        services.archive_group(cw.user("bob"), team.pk)
    services.archive_group(cw.user("alice"), team.pk)
    with pytest.raises(StateInvalid):
        say(cw, "alice", team)


# --- sending, privacy, unread counts ------------------------------------------------------------


def test_only_members_read_or_write_and_the_administrator_gets_not_found(cw: CommWorld) -> None:
    chat(cw, "alice", "carol", "dina")
    cw.grant("dan", (SEND, "organization"), ("people.employee.view", "organization"))
    talk = direct(cw, "alice", "carol")
    message = say(cw, "alice", talk, "secret")
    for who in ("dina", "dan"):
        client = cw.client(who)
        assert client.get(f"{V}messaging/conversations/{talk.pk}").status_code == 404
        assert client.get(f"{V}messaging/conversations/{talk.pk}/messages").status_code == 404
        assert (
            client.post(
                f"{V}messaging/conversations/{talk.pk}/messages", {"body": "hi"}, format="json"
            ).status_code
            == 404
        )
        assert (
            client.patch(
                f"{V}messaging/messages/{message.pk}", {"body": "x"}, format="json"
            ).status_code
            == 404
        )
        assert client.get(f"{V}messaging/search?q=secret").json()["count"] == 0
        assert client.get(f"{V}messaging/conversations").json()["results"] == []
    assert cw.client("dan").get(f"{V}messaging/conversations").status_code == 200


def test_the_messaging_right_is_needed_for_every_route(cw: CommWorld) -> None:
    client = cw.client("carol")
    for path in ("conversations", "summary", "people", "search?q=ab"):
        assert client.get(f"{V}messaging/{path}").status_code == 403, path


def test_a_message_needs_text_or_a_file_and_is_bounded(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    for bad in (
        {},
        {"body": "  "},
        {"body": "x" * 4001},
        {"body": "a\x00b"},
        {"body": "x", "reply_to_id": "nope"},
    ):
        with pytest.raises(ValidationFailed):
            services.send(cw.user("alice"), talk.pk, bad)
    assert say(cw, "alice", talk, "x" * 4000).body == "x" * 4000


def test_a_reply_points_at_a_message_of_the_same_conversation(cw: CommWorld) -> None:
    chat(cw, "alice", "carol", "dina")
    one, two = direct(cw, "alice", "carol"), direct(cw, "alice", "dina")
    first = say(cw, "alice", one, "question")
    reply = say(cw, "carol", one, "answer", reply_to_id=str(first.pk))
    assert reply.reply_to_id == first.pk
    with pytest.raises(ValidationFailed):
        say(cw, "alice", two, "wrong place", reply_to_id=str(first.pk))
    shown = (
        cw.client("alice").get(f"{V}messaging/conversations/{one.pk}/messages").json()["results"]
    )
    assert shown[1]["reply_to"]["excerpt"] == "question" and shown[1]["mine"] is False


def test_unread_counts_and_marking_read(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    say(cw, "alice", talk, "one")
    mid = say(cw, "alice", talk, "two")
    say(cw, "alice", talk, "three")
    carol, alice = cw.client("carol"), cw.client("alice")
    row = carol.get(f"{V}messaging/conversations").json()["results"][0]
    assert row["unread"] == 3 and row["last_message"]["body"] == "three"
    assert (
        alice.get(f"{V}messaging/conversations").json()["results"][0]["unread"] == 0
    )  # own messages
    assert carol.get(f"{V}messaging/summary").json() == {
        "unread_messages": 3,
        "unread_conversations": 1,
    }
    carol.post(
        f"{V}messaging/conversations/{talk.pk}/read", {"up_to_id": str(mid.pk)}, format="json"
    )
    assert carol.get(f"{V}messaging/summary").json()["unread_messages"] == 1
    carol.post(
        f"{V}messaging/conversations/{talk.pk}/read", {"up_to_id": str(mid.pk)}, format="json"
    )
    assert carol.get(f"{V}messaging/summary").json()["unread_messages"] == 1  # never goes backwards
    carol.post(f"{V}messaging/conversations/{talk.pk}/read")
    assert carol.get(f"{V}messaging/summary").json() == {
        "unread_messages": 0,
        "unread_conversations": 0,
    }
    say(cw, "carol", talk, "reply")
    assert alice.get(f"{V}messaging/summary").json()["unread_messages"] == 1


# --- polling ------------------------------------------------------------------------------------


def test_polling_conversations_with_since(cw: CommWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    chat(cw, "alice", "carol", "dina")
    one, two = direct(cw, "alice", "carol"), direct(cw, "alice", "dina")
    cw.now(monkeypatch, at(hours=1))
    say(cw, "carol", one, "early")
    cw.now(monkeypatch, at(hours=2))
    say(cw, "dina", two, "later")
    client = cw.client("alice")
    everything = client.get(f"{V}messaging/conversations").json()
    assert [r["id"] for r in everything["results"]] == [str(two.pk), str(one.pk)]
    since = at(hours=1).isoformat().replace("+00:00", "Z")
    after = client.get(f"{V}messaging/conversations?since={since}").json()
    assert {r["id"] for r in after["results"]} == {str(one.pk), str(two.pk)}  # inclusive
    later = at(hours=1).replace(minute=1).isoformat().replace("+00:00", "Z")
    newer = client.get(f"{V}messaging/conversations?since={later}").json()
    assert [r["id"] for r in newer["results"]] == [str(two.pk)]
    assert newer["next_since"] < newer["server_time"]
    assert client.get(f"{V}messaging/conversations?since=yesterday").status_code == 400
    assert client.get(f"{V}messaging/conversations?since=2031-03-03T08:00:00").status_code == 400


def test_polling_messages_after_a_message(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    first, second, third = (say(cw, "alice", talk, text) for text in ("a", "b", "c"))
    client = cw.client("carol")
    path = f"{V}messaging/conversations/{talk.pk}/messages"
    assert [m["body"] for m in client.get(path).json()["results"]] == ["a", "b", "c"]
    after = client.get(f"{path}?after={first.pk}").json()
    assert [m["body"] for m in after["results"]] == ["b", "c"] and after["has_more"] is False
    assert client.get(f"{path}?after={third.pk}").json()["results"] == []
    page = client.get(f"{path}?after={first.pk}&limit=1").json()
    assert [m["body"] for m in page["results"]] == ["b"] and page["has_more"] is True
    older = client.get(f"{path}?before={third.pk}&limit=1").json()
    assert [m["body"] for m in older["results"]] == ["b"] and older["has_more"] is True
    assert [m["seq"] for m in client.get(path).json()["results"]] == [1, 2, 3]
    assert client.get(f"{path}?after={second.pk}&before={third.pk}").status_code == 400
    assert client.get(f"{path}?after=00000000-0000-4000-8000-000000000000").status_code == 400
    assert client.get(f"{path}?limit=many").status_code == 400


def test_changed_since_returns_new_edited_and_deleted_messages_once(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    first, second = say(cw, "alice", talk, "one"), say(cw, "alice", talk, "two")
    client = cw.client("carol")
    path = f"{V}messaging/conversations/{talk.pk}/messages"
    start = client.get(path).json()
    cursor = start["cursor"]
    assert client.get(f"{path}?changed_since={cursor}").json()["results"] == []
    services.edit(cw.user("alice"), first.pk, {"body": "one, corrected"})
    say(cw, "alice", talk, "three")
    services.delete(cw.user("alice"), second.pk)
    changes = client.get(f"{path}?changed_since={cursor}").json()
    assert [(m["body"], m["deleted"]) for m in changes["results"]] == [
        ("one, corrected", False),
        ("three", False),
        ("", True),
    ]
    again = client.get(f"{path}?changed_since={changes['cursor']}").json()
    assert again["results"] == [] and again["cursor"] == changes["cursor"]
    small = client.get(f"{path}?changed_since={cursor}&limit=2").json()
    assert len(small["results"]) == 2 and small["has_more"] is True
    rest = client.get(f"{path}?changed_since={small['cursor']}").json()
    assert [m["body"] for m in rest["results"]] == [""]


def test_message_numbers_follow_the_order_written(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    sent = [say(cw, "alice" if i % 2 else "carol", talk, str(i)) for i in range(6)]
    assert [m.seq for m in sent] == [1, 2, 3, 4, 5, 6]
    assert [m.rev for m in sent] == [1, 2, 3, 4, 5, 6]
    talk.refresh_from_db()
    assert talk.message_counter == 6 and talk.change_counter == 6


# --- edits and deletions ------------------------------------------------------------------------


def test_editing_keeps_the_earlier_text_for_the_sender_only(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    message = say(cw, "alice", talk, "first draft")
    cw.now(monkeypatch, at(hours=1))
    services.edit(cw.user("alice"), message.pk, {"body": "second"})
    cw.now(monkeypatch, at(hours=2))
    services.edit(cw.user("alice"), message.pk, {"body": "third"})
    services.edit(cw.user("alice"), message.pk, {"body": "third"})  # unchanged: nothing recorded
    assert [e.body for e in message.edits.all()] == ["first draft", "second"]
    history = cw.client("alice").get(f"{V}messaging/messages/{message.pk}/history").json()
    assert [h["body"] for h in history] == ["first draft", "second"]
    assert cw.client("carol").get(f"{V}messaging/messages/{message.pk}/history").status_code == 404
    shown = (
        cw.client("carol").get(f"{V}messaging/conversations/{talk.pk}/messages").json()["results"]
    )
    assert shown[0]["body"] == "third" and shown[0]["edited_at"] is not None
    with pytest.raises(PermissionDenied):
        services.edit(cw.user("carol"), message.pk, {"body": "mine now"})


def test_deleting_clears_the_text_but_the_message_stays(cw: CommWorld, files_dir: Any) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    file = upload(
        user=cw.user("alice"), purpose=policies.ATTACHMENT_PURPOSE, filename="p.png", content=PNG
    )
    message = say(cw, "alice", talk, "oops", file_ids=[str(file.pk)])
    assert cw.client("carol").get(f"{V}files/{file.pk}").status_code == 200
    services.delete(cw.user("alice"), message.pk)
    shown = (
        cw.client("carol").get(f"{V}messaging/conversations/{talk.pk}/messages").json()["results"]
    )
    assert shown[0]["deleted"] is True and shown[0]["body"] == "" and shown[0]["attachments"] == []
    assert cw.client("carol").get(f"{V}files/{file.pk}").status_code == 404
    with pytest.raises(StateInvalid):
        services.edit(cw.user("alice"), message.pk, {"body": "back"})
    with pytest.raises(StateInvalid):
        services.delete(cw.user("alice"), message.pk)
    assert cw.client("alice").get(f"{V}messaging/messages/{message.pk}/history").status_code == 404
    assert services.search(cw.user("carol"), "oops").count() == 0
    # The earlier text stays in the record that edits leave, but no route shows it.
    assert MessageEdit.objects.filter(message=message).count() == 0


def test_attachments_are_read_by_the_conversation_only(cw: CommWorld, files_dir: Any) -> None:
    chat(cw, "alice", "carol", "dina")
    talk = direct(cw, "alice", "carol")
    file = upload(
        user=cw.user("alice"), purpose=policies.ATTACHMENT_PURPOSE, filename="p.png", content=PNG
    )
    message = say(cw, "alice", talk, file_ids=[str(file.pk)])
    assert cw.client("carol").get(f"{V}files/{file.pk}").status_code == 200
    assert cw.client("dina").get(f"{V}files/{file.pk}").status_code == 404
    other = upload(
        user=cw.user("alice"), purpose=policies.ATTACHMENT_PURPOSE, filename="q.png", content=PNG
    )
    with pytest.raises(ValidationFailed):  # somebody else's upload cannot be attached
        say(cw, "carol", talk, file_ids=[str(other.pk)])
    shown = (
        cw.client("carol").get(f"{V}messaging/conversations/{talk.pk}/messages").json()["results"]
    )
    assert shown[0]["id"] == str(message.pk) and shown[0]["attachments"][0]["name"] == "p.png"
    too_many = [
        str(
            upload(
                user=cw.user("alice"),
                purpose=policies.ATTACHMENT_PURPOSE,
                filename="x.png",
                content=PNG,
            ).pk
        )
        for _ in range(6)
    ]
    with pytest.raises(ValidationFailed):
        say(cw, "alice", talk, file_ids=too_many)


# --- push and notifications ---------------------------------------------------------------------


def test_a_new_message_notifies_the_others_without_its_text(cw: CommWorld) -> None:
    chat(cw, "alice", "carol", "dina")
    team = group(cw, "alice", "carol", "dina", title="Ops")
    say(cw, "alice", team, "the launch code is 4711")
    found = Notification.objects.filter(kind="messaging.message")
    assert {n.recipient_id for n in found} == {cw.user("carol").pk, cw.user("dina").pk}
    for n in found:
        assert "4711" not in n.title and "4711" not in n.body and n.body == ""
        assert n.link == f"/messaging/{team.pk}" and n.source_module == "messaging"


def test_a_run_of_unread_messages_notifies_once(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    say(cw, "alice", talk, "one")
    say(cw, "alice", talk, "two")
    say(cw, "alice", talk, "three")
    assert (
        Notification.objects.filter(recipient=cw.user("carol"), kind="messaging.message").count()
        == 1
    )
    services.mark_read(cw.user("carol"), talk.pk)
    say(cw, "alice", talk, "four")
    assert (
        Notification.objects.filter(recipient=cw.user("carol"), kind="messaging.message").count()
        == 2
    )
    assert not Notification.objects.filter(
        recipient=cw.user("alice"), kind="messaging.message"
    ).exists()


def test_a_muted_conversation_sends_no_notification(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    client = cw.client("carol")
    muted = client.patch(f"{V}messaging/conversations/{talk.pk}", {"muted": True}, format="json")
    assert muted.status_code == 200 and muted.json()["muted"] is True
    say(cw, "alice", talk, "psst")
    assert not Notification.objects.filter(recipient=cw.user("carol")).exists()
    assert client.get(f"{V}messaging/summary").json()["unread_messages"] == 1  # still counted
    client.patch(f"{V}messaging/conversations/{talk.pk}", {"muted": False}, format="json")
    services.mark_read(cw.user("carol"), talk.pk)
    say(cw, "alice", talk, "again")
    assert Notification.objects.filter(recipient=cw.user("carol")).count() == 1
    assert (
        client.patch(
            f"{V}messaging/conversations/{talk.pk}", {"muted": "yes"}, format="json"
        ).status_code
        == 400
    )
    assert (
        client.patch(
            f"{V}messaging/conversations/{talk.pk}", {"bogus": 1}, format="json"
        ).status_code
        == 400
    )


def test_push_for_a_message_carries_no_text(cw: CommWorld) -> None:
    """The push built from a messaging notification holds no message text."""
    from orgflow.modules.notifications import push

    chat(cw, "alice", "carol")
    talk = direct(cw, "alice", "carol")
    say(cw, "alice", talk, "do not leak this")
    notification = Notification.objects.get(recipient=cw.user("carol"))
    payload = push._message(
        notification, type("D", (), {"token": "t" * 30, "kind": "fcm", "platform": "android"})()
    )  # noqa: SLF001
    assert "do not leak" not in repr(payload)
    assert payload["title"] == notification.title  # who or where, never what
    assert payload["body"] == push.MESSAGING_BODY


# --- reports and moderation ---------------------------------------------------------------------


def test_moderators_see_and_remove_only_reported_messages(cw: CommWorld) -> None:
    chat(cw, "alice", "carol", "dina")
    cw.grant("bob", (MODERATE, "organization"))
    talk = direct(cw, "alice", "carol")
    bad = say(cw, "alice", talk, "an insult")
    fine = say(cw, "alice", talk, "a greeting")
    bob = cw.client("bob")
    assert bob.get(f"{V}messaging/reports").json()["count"] == 0
    assert (
        bob.get(f"{V}messaging/conversations/{talk.pk}/messages").status_code == 403
    )  # no messaging right
    cw.grant("bob", (SEND, "own"))
    assert bob.get(f"{V}messaging/conversations/{talk.pk}/messages").status_code == 404
    with pytest.raises(StateInvalid):
        services.report(cw.user("alice"), bad.pk, {"reason": "mine"})
    with pytest.raises(NotFound):
        services.report(cw.user("dina"), bad.pk, {"reason": "not there"})
    services.report(cw.user("carol"), bad.pk, {"reason": "Abusive"})
    services.report(cw.user("carol"), bad.pk, {"reason": "Abusive"})  # the same person once
    listed = bob.get(f"{V}messaging/reports").json()
    assert listed["count"] == 1
    row = listed["results"][0]
    assert row["message"]["body"] == "an insult" and row["reason"] == "Abusive"
    assert (
        bob.post(
            f"{V}messaging/messages/{fine.pk}/remove", {"reason": "x"}, format="json"
        ).status_code
        == 404
    )
    assert bob.post(f"{V}messaging/messages/{bad.pk}/remove", {}, format="json").status_code == 400
    assert (
        bob.post(
            f"{V}messaging/messages/{bad.pk}/remove", {"reason": "Abuse"}, format="json"
        ).status_code
        == 200
    )
    shown = (
        cw.client("carol").get(f"{V}messaging/conversations/{talk.pk}/messages").json()["results"]
    )
    assert shown[0]["deleted"] and shown[0]["removed_by_moderator"] and shown[0]["body"] == ""
    entry = AuditEntry.objects.get(action="message.remove")
    assert entry.severity == "security" and entry.actor_user_id == cw.user("bob").pk
    assert entry.context["reason"] == "Abuse"
    assert Notification.objects.filter(
        recipient=cw.user("alice"), kind="messaging.removed"
    ).exists()
    assert bob.get(f"{V}messaging/reports").json()["count"] == 0
    assert bob.get(f"{V}messaging/reports?status=removed").json()["count"] == 1


def test_a_report_can_be_dismissed(cw: CommWorld) -> None:
    chat(cw, "alice", "carol")
    cw.grant("bob", (MODERATE, "organization"))
    talk = direct(cw, "alice", "carol")
    message = say(cw, "alice", talk, "hmm")
    services.report(cw.user("carol"), message.pk, {"reason": "Rude"})
    report = services.reports(cw.user("bob")).get()
    assert cw.client("bob").post(f"{V}messaging/reports/{report.pk}/dismiss").status_code == 200
    services.edit(cw.user("alice"), message.pk, {"body": "edited later"})
    for status in ("dismissed", "all"):
        rows = cw.client("bob").get(f"{V}messaging/reports?status={status}").json()["results"]
        assert rows and all(r["message"]["body"] == "" for r in rows)  # only open reports show text
    assert cw.client("bob").post(f"{V}messaging/reports/{report.pk}/dismiss").status_code == 404
    with pytest.raises(NotFound):
        services.remove_message(cw.user("bob"), message.pk, {"reason": "late"})
    assert (
        cw.client("carol")
        .post(f"{V}messaging/messages/{message.pk}/remove", {"reason": "x"}, format="json")
        .status_code
        == 403
    )


def test_a_moderator_reads_an_attachment_of_a_reported_message_only(
    cw: CommWorld, files_dir: Any
) -> None:
    chat(cw, "alice", "carol")
    cw.grant("bob", (MODERATE, "organization"))
    talk = direct(cw, "alice", "carol")
    file = upload(
        user=cw.user("alice"), purpose=policies.ATTACHMENT_PURPOSE, filename="p.png", content=PNG
    )
    message = say(cw, "alice", talk, file_ids=[str(file.pk)])
    assert cw.client("bob").get(f"{V}files/{file.pk}").status_code == 404
    services.report(cw.user("carol"), message.pk, {"reason": "Look"})
    assert cw.client("bob").get(f"{V}files/{file.pk}").status_code == 200


# --- search -------------------------------------------------------------------------------------


def test_search_covers_only_my_conversations(cw: CommWorld) -> None:
    chat(cw, "alice", "carol", "dina")
    say(cw, "alice", direct(cw, "alice", "carol"), "budget meeting at ten")
    say(cw, "dina", direct(cw, "dina", "carol"), "budget is secret")
    found = cw.client("alice").get(f"{V}messaging/search?q=budget").json()
    assert found["count"] == 1 and found["results"][0]["body"] == "budget meeting at ten"
    assert found["results"][0]["conversation"]["kind"] == "direct"
    assert cw.client("carol").get(f"{V}messaging/search?q=budget").json()["count"] == 2
    assert cw.client("carol").get(f"{V}messaging/search?q=b").status_code == 400
    inside = direct(cw, "alice", "carol")
    only = cw.client("carol").get(f"{V}messaging/search?q=budget&conversation={inside.pk}").json()
    assert only["count"] == 1


# --- records and cost ---------------------------------------------------------------------------


def test_edit_history_is_append_only_for_the_runtime_role(settings: Any) -> None:
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT has_table_privilege(%s, 'messaging_messageedit', 'UPDATE'), "
            "has_table_privilege(%s, 'messaging_messageedit', 'DELETE'), "
            "has_table_privilege(%s, 'messaging_messageedit', 'INSERT')",
            [settings.ORGFLOW_DB_APP_ROLE] * 3,
        )
        assert cursor.fetchone() == (False, False, True)


def test_lists_and_messages_run_the_same_queries_however_many(cw: CommWorld) -> None:
    chat(cw, "alice", "carol", "dina", "bob")
    client = cw.client("alice")
    talk = direct(cw, "alice", "carol")

    def count(path: str) -> int:
        client.get(path)
        with CaptureQueriesContext(connection) as queries:
            assert client.get(path).status_code == 200
        return len(queries)

    paths = (f"{V}messaging/conversations", f"{V}messaging/conversations/{talk.pk}/messages")
    for who in ("dina", "bob"):
        say(cw, who, direct(cw, "alice", who), "hello")
    say(cw, "carol", talk, "x", reply_to_id=str(say(cw, "alice", talk, "y").pk))
    few = [count(p) for p in paths]
    for i in range(6):
        crew = group(cw, "alice", "carol", "dina", title=f"G{i}")
        say(cw, "dina", crew, f"in group {i}")
        say(cw, "carol", talk, f"m{i}", reply_to_id=str(say(cw, "alice", talk, f"n{i}").pk))
    assert [count(p) for p in paths] == few


def test_the_gates_apply(cw: CommWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    chat(cw, "alice", "carol")
    module_services.set_feature("messaging.direct", False, actor=SYSTEM_ACTOR)
    with pytest.raises(FeatureDisabled):
        direct(cw, "alice", "carol")
    cw.grant("alice", (GROUP, "own"))
    team = group(cw, "alice", "carol")  # groups are a separate feature
    assert say(cw, "alice", team)
    module_services.set_module("messaging", False, actor=SYSTEM_ACTOR)
    assert cw.client("alice").get(f"{V}messaging/conversations").status_code == 403
