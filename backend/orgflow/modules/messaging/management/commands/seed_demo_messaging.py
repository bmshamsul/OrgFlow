"""Create demo conversations for ZOJE (development and test databases only): the groups "Sales
Bangladesh" and "Service team" and a few direct conversations, with some unread messages.

Rows are written directly (the services need the module enabled), so no audit entries or
notifications are created. People are found by name; one who does not exist is skipped. Runs only
when no conversation exists. Times are relative to the moment it runs.
"""

import datetime as dt
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from orgflow.common import clock
from orgflow.modules.accounts.interface import User
from orgflow.modules.messaging.models import Conversation, Message, Participant
from orgflow.modules.people.interface import employees

SALES_TEAM = (
    ("Tanvir", "Ahmed"),
    ("Mitu", "Das"),
    ("Mahbub", "Alam"),
    ("Shirin", "Akter"),
    ("Shakil", "Mahmud"),
    ("Nusrat", "Jahan"),
)
SERVICE_TEAM = (("Rezaul", "Karim"), ("Sohel", "Rana"), ("Anwar", "Hossain"))


def _user(first: str, last: str) -> Any:
    found = employees().filter(first_name=first, last_name=last).first()
    return User.objects.filter(employee_id=found.pk).first() if found else None


def _say(conversation: Conversation, sender: Any, body: str, minutes_ago: int) -> Message:
    conversation.message_counter += 1
    conversation.change_counter += 1
    at = clock.now() - dt.timedelta(minutes=minutes_ago)
    message = Message.objects.create(
        conversation=conversation,
        sender=sender,
        seq=conversation.message_counter,
        rev=conversation.change_counter,
        body=body,
        created_at=at,
    )
    conversation.last_activity_at = at
    conversation.save(update_fields=["message_counter", "change_counter", "last_activity_at"])
    return message


def _read_all(conversation: Conversation, user: Any) -> None:
    Participant.objects.filter(conversation=conversation, user=user).update(
        last_read_seq=conversation.message_counter
    )


class Command(BaseCommand):
    help = "Create demo conversations (development and test databases only)."

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError(
                "seed_demo_messaging runs only when ORGFLOW_ENV is development or test."
            )
        if Conversation.objects.exists():
            self.stdout.write("Conversations already exist; nothing changed.")
            return
        with transaction.atomic():
            made = self._seed()
        self.stdout.write(f"Created {made} conversations (Messaging stays off until enabled).")

    def _seed(self) -> int:
        members = [u for u in (_user(f, last) for f, last in SALES_TEAM) if u is not None]
        if not members:
            raise CommandError("There are no sales people yet: run seed_demo_company first.")
        head = members[0]
        group = Conversation.objects.create(
            kind=Conversation.Kind.GROUP, title="Sales Bangladesh", created_by=head
        )
        Participant.objects.bulk_create(
            Participant(
                conversation=group,
                user=u,
                role=Participant.Role.ADMIN if u == head else Participant.Role.MEMBER,
            )
            for u in members
        )
        script = (
            (0, "Welcome to the Sales Bangladesh group. Share wins and blockers here.", 600),
            (1, "Gazipur Apparels asked for a revised quotation for 20 lockstitch machines.", 480),
            (0, "Please send it today. Use the 5% discount we agreed.", 470),
            (2, "Chattogram EPZ wants a bartack demo on Thursday.", 90),
            (3, "I can bring the demo machine from the showroom.", 60),
        )
        for index, body, ago in script:
            if index < len(members):
                _say(group, members[index], body, ago)
        for u in members[:3]:
            _read_all(group, u)
        made = 1
        team = [u for u in (_user(f, last) for f, last in SERVICE_TEAM) if u is not None]
        if len(team) >= 2:
            service = Conversation.objects.create(
                kind=Conversation.Kind.GROUP, title="Service team", created_by=team[0]
            )
            Participant.objects.bulk_create(
                Participant(
                    conversation=service,
                    user=u,
                    role=Participant.Role.ADMIN if u == team[0] else Participant.Role.MEMBER,
                )
                for u in team
            )
            for index, body, ago in (
                (0, "Gazipur installation starts Monday. Who takes the first line?", 300),
                (1, "I can start Monday. I need two belt sets from the store.", 240),
                (2 if len(team) > 2 else 0, "Belt sets are ready at the counter.", 180),
            ):
                _say(service, team[index], body, ago)
            _read_all(service, team[0])
            made += 1
        pairs = (
            (
                ("Tanvir", "Ahmed"),
                ("Mitu", "Das"),
                ("Can you share the Gazipur Apparels file?", "Sent it by email."),
            ),
            (
                ("Mingyu", "Chen"),
                ("Iftekhar", "Rahman"),
                (
                    "Please send the monthly Bangladesh sales summary before our review.",
                    "Will send it by Thursday.",
                ),
            ),
            (
                ("Rezaul", "Karim"),
                ("Anwar", "Hossain"),
                ("Do we have spare parts kits for the Savar visit?", "Two kits in stock."),
            ),
        )
        for a, b, (first, second) in pairs:
            ua, ub = _user(*a), _user(*b)
            if ua is None or ub is None:
                continue
            key = ":".join(sorted((str(ua.pk), str(ub.pk))))
            direct = Conversation.objects.create(
                kind=Conversation.Kind.DIRECT, created_by=ua, direct_key=key
            )
            Participant.objects.bulk_create(
                [
                    Participant(conversation=direct, user=ua),
                    Participant(conversation=direct, user=ub),
                ]
            )
            _say(direct, ua, first, 200)
            _say(direct, ub, second, 120)
            _read_all(direct, ub)
            made += 1
        return made
