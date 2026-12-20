"""The Phase 7 demo seeds (development and test databases only), the demo grants and what the demo
accounts then see."""

import datetime as dt
from io import StringIO
from pathlib import Path

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import Role, RolePermission, User
from orgflow.modules.announcements.models import Announcement, AnnouncementAcknowledgement
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.calendar.models import Calendar, Event, Invitation
from orgflow.modules.documents.models import Folder
from orgflow.modules.messaging.models import Conversation, Participant
from orgflow.modules.modules import services as module_services

pytestmark = pytest.mark.django_db
V = "/api/v1/"
MODULES = ("announcements", "messaging", "documents", "calendar")


def seeded(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    for key in MODULES:
        module_services.set_module(key, True, actor=SYSTEM_ACTOR)


def client(local: str) -> APIClient:
    c = APIClient()
    pair = sessions.start_token_family(User.objects.get(email=f"{local}@zoje.test"))
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
    return c


def test_announcements_are_seeded_with_the_audiences_the_text_names(tmp_path: Path) -> None:
    seeded(tmp_path)
    by_title = {a.title: a for a in Announcement.objects.all()}
    eid = by_title["Office closed for the Eid holidays"]
    assert eid.pinned and eid.requires_acknowledgement and eid.audience_kind == "organization"
    assert eid.status == "published" and eid.author.email == "hr.head@zoje.test"
    ctg = by_title["Chittagong Sales Office: showroom fit-out on Thursday"]
    assert ctg.audience_kind == "targeted" and ctg.targets.get().kind == "branch"
    assert {a.status for a in Announcement.objects.all()} == {"published", "scheduled", "draft"}
    assert AnnouncementAcknowledgement.objects.filter(announcement=eid).count() == 2
    # Who sees what: the whole company sees the pinned one, only Chittagong sees the branch one.
    for local, branch_sees in (("ctg.sales", True), ("dhaka.sales", False)):
        titles = {r["title"] for r in client(local).get(f"{V}announcements").json()["results"]}
        assert eid.title in titles and (ctg.title in titles) is branch_sees, local
    assert client("admin").get(f"{V}announcements").json()["results"][0]["title"] == eid.title
    report = client("hr.head").get(f"{V}announcements/{eid.pk}/report").json()
    assert report["read"] == 3 and report["acknowledged"] == 2
    assert client("ctg.manager").get(f"{V}announcements/{ctg.pk}/report").status_code == 200
    assert client("ctg.manager").get(f"{V}announcements/{eid.pk}/report").status_code == 404


def test_the_sales_group_and_direct_conversations_are_seeded(tmp_path: Path) -> None:
    seeded(tmp_path)
    team = Conversation.objects.get(title="Sales Bangladesh")
    assert team.kind == "group" and team.participants.count() == 4  # only people with an account
    assert team.participants.get(role="admin").user.email == "sales.head@zoje.test"
    assert Conversation.objects.filter(kind="direct").count() == 3
    assert Conversation.objects.filter(title="Service team", kind="group").count() == 1
    unread = client("ctg.sales").get(f"{V}messaging/conversations").json()["results"]
    assert [r["title"] for r in unread] == ["Sales Bangladesh"] and unread[0]["unread"] >= 1
    assert client("admin").get(f"{V}messaging/conversations").status_code == 403
    assert Participant.objects.filter(conversation=team, left_at__isnull=True).count() == 4


def test_the_folders_are_seeded_with_their_audiences(tmp_path: Path) -> None:
    seeded(tmp_path)
    assert set(Folder.objects.filter(parent__isnull=True).values_list("name", flat=True)) == {
        "Company policies",
        "HR",
        "Sales",
        "Technical service manuals",
        "Chittagong Sales Office",
    }

    def names(local: str) -> set[str]:
        return {f["name"] for f in client(local).get(f"{V}documents/folders").json()}

    assert names("dhaka.sales") == {"Company policies", "Sales"}
    assert names("ctg.sales") == {"Company policies", "Sales", "Chittagong Sales Office"}
    assert names("hr.officer") == {"Company policies", "HR"}
    assert names("service.engineer") == {"Company policies", "Technical service manuals"}
    assert names("store") == {"Company policies"}
    assert names("admin") == {"Company policies"}  # everyone may view it, nothing else
    assert Folder.objects.get(name="Price lists").is_confidential


def test_the_calendar_is_seeded_with_a_weekly_sales_meeting(tmp_path: Path) -> None:
    seeded(tmp_path)
    meeting = Event.objects.get(title="Sales Bangladesh weekly meeting")
    assert meeting.recurrence == "weekly" and meeting.calendar.kind == Calendar.Kind.DEPARTMENT
    assert Invitation.objects.filter(event=meeting).count() == 4  # the people with an account
    today = dt.date.today()
    rows = (
        client("dhaka.sales")
        .get(f"{V}calendar/events?from={today}&to={today + dt.timedelta(days=28)}&sources=events")
        .json()["events"]
    )
    titles = [r["title"] for r in rows]
    assert titles.count("Sales Bangladesh weekly meeting") == 4
    assert "Monthly management review with China" in titles
    assert rows[0]["calendar"]["kind"] in ("organization", "department", "personal")
    assert "Sales Bangladesh weekly meeting" not in [
        r["title"]
        for r in client("service.engineer")
        .get(f"{V}calendar/events?from={today}&to={today + dt.timedelta(days=28)}&sources=events")
        .json()["events"]
    ]
    assert (
        client("sales.head").get(f"{V}calendar/events?from={today}&to={today}").status_code == 200
    )


def test_the_seeds_run_once_and_refuse_outside_development(
    tmp_path: Path, settings: object
) -> None:
    seeded(tmp_path)
    for command in ("announcements", "messaging", "documents", "calendar"):
        out = StringIO()
        call_command(f"seed_demo_{command}", stdout=out)
        assert "nothing changed" in out.getvalue()
    settings.ORGFLOW_ENV = "production"  # type: ignore[attr-defined]
    for command in ("announcements", "messaging", "documents", "calendar"):
        with pytest.raises(CommandError):
            call_command(f"seed_demo_{command}")


def test_the_administrator_gets_none_of_the_phase_7_rights(tmp_path: Path) -> None:
    seeded(tmp_path)
    admin = User.objects.get(email="admin@zoje.test")
    held = set(
        RolePermission.objects.filter(role__assignments__user=admin).values_list(
            "permission__code", flat=True
        )
    )
    for prefix in ("announcements.", "messaging.", "documents.", "calendar."):
        assert not {c for c in held if c.startswith(prefix)}, prefix


@pytest.mark.parametrize("prefix", ["announcements.", "messaging.", "documents.", "calendar."])
def test_an_older_demo_database_gets_the_missing_levels_and_grants(
    tmp_path: Path, prefix: str
) -> None:
    seeded(tmp_path)
    # The Owner level is kept by sync_permissions, not by this command.
    mine = RolePermission.objects.filter(permission__code__startswith=prefix).exclude(
        role__system_key="owner"
    )
    before = set(mine.values_list("role__name", "permission__code", "scope"))
    assert before
    mine.delete()
    out = StringIO()
    call_command("seed_demo_access_levels", prefix=prefix, stdout=out)
    after = set(
        RolePermission.objects.filter(permission__code__startswith=prefix)
        .exclude(role__system_key="owner")
        .values_list("role__name", "permission__code", "scope")
    )
    assert after == before
    again = StringIO()
    call_command("seed_demo_access_levels", prefix=prefix, stdout=again)
    assert again.getvalue().strip() == "Added 0 grants and 0 level assignments."
    admin = User.objects.get(email="admin@zoje.test")
    assert not RolePermission.objects.filter(
        role__assignments__user=admin, permission__code__startswith=prefix
    ).exists()
    assert Role.objects.filter(name="HR Manager").exists()


def test_published_demo_announcements_reach_the_bell_once(tmp_path: Path) -> None:
    """A published demo announcement notifies its audience like a real publish, once per person."""
    from orgflow.modules.announcements.services import audience_users, notify_published_demo
    from orgflow.modules.notifications.models import Notification

    seeded(tmp_path)
    published = Announcement.objects.filter(status="published")
    assert published.exists()
    for ann in published:
        notify_published_demo(ann)
        expected = audience_users(ann).exclude(pk=ann.author_id).count()
        got = Notification.objects.filter(
            kind="announcements.published", subject_type="announcement", subject_id=str(ann.pk)
        )
        assert expected > 0 and got.count() == expected
        assert {n.link for n in got} == {f"/announcements/{ann.pk}"}
        assert notify_published_demo(ann) == 0  # again: nothing new
    bell = client("dhaka.sales").get(f"{V}notifications").json()["results"]
    assert any(n["kind"] == "announcements.published" for n in bell)
