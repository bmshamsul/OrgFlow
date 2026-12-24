"""Demo history, messaging: six conversations whose messages run from 2024 to now (development and
test databases only).

Four group conversations (management, service dispatch, collections, the Chittagong office) and two
direct ones. Messages are written on working days in office hours by the members who were employed
at the time; some reply to an earlier message and a few were edited. The conversations that
``seed_demo_messaging`` made are left alone. Idempotent: a conversation that exists is skipped.
"""

import datetime as dt
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from orgflow.common import clock
from orgflow.common.demohistory import (
    ZONE,
    at,
    days_between,
    is_working_day,
    parse_day,
    pick,
    require_dev,
    roll,
)
from orgflow.modules.accounts.interface import User
from orgflow.modules.messaging.models import Conversation, Message, MessageEdit, Participant

SAY = {
    "Management weekly": (
        "Collections this week: two invoices are overdue, I will chase them.",
        "The head office confirmed the next shipment for the 14th.",
        "Please send the branch numbers before the Thursday review.",
        "Payroll is ready for approval tomorrow.",
        "The showroom budget is approved.",
        "Customer in Gazipur asked for a longer payment term. Opinions?",
        "I will visit Chattogram next week.",
        "The new joiner starts on Sunday, please welcome them.",
    ),
    "Service dispatch": (
        "Who is free for Savar tomorrow morning?",
        "I can take Savar. I need two belt sets from the store.",
        "Belt sets are ready at the counter.",
        "Machine at Gazipur line 4 is down, needle bar broken.",
        "Parts are on the way, ETA two hours.",
        "Visit report uploaded, customer signed.",
        "Training day for operators is confirmed for Thursday.",
        "Please log fuel for the pickup this week.",
    ),
    "Accounts and collections": (
        "Overdue list is updated, three customers above 30 days.",
        "Payment from the Narayanganj factory arrived by bank transfer.",
        "Please check the expense claims waiting for payment.",
        "Month-end close starts Monday.",
        "VAT return draft is ready for review.",
        "Cheque from Savar bounced, calling them today.",
    ),
    "Chattogram office": (
        "Demo machine is at the showroom.",
        "Customer from the EPZ visited, wants a quotation for 30 machines.",
        "Sending the weekly numbers tonight.",
        "Courier with spare parts arrived, thank you.",
        "Showroom is open on Friday afternoon for the dealer visit.",
    ),
    "direct:hr": (
        "Can you update the leave balance for the new joiner?",
        "Done. I also added the onboarding checklist.",
        "Reminder: the attendance explanations close at month end.",
        "Thanks, I will send the list to the managers.",
    ),
    "direct:sales": (
        "Please send the revised quotation for Gazipur Apparels.",
        "Sent by email just now.",
        "They asked for a demo on Thursday.",
        "I will bring the machine from the showroom.",
    ),
}
GROUPS = (
    (
        "Management weekly",
        (
            "md@zoje.test",
            "country.manager@zoje.test",
            "sales.head@zoje.test",
            "finance@zoje.test",
            "hr.head@zoje.test",
            "service.manager@zoje.test",
        ),
        70,
    ),
    (
        "Service dispatch",
        (
            "service.manager@zoje.test",
            "service.engineer@zoje.test",
            "warehouse@zoje.test",
            "store@zoje.test",
        ),
        110,
    ),
    (
        "Accounts and collections",
        ("finance@zoje.test", "accounts@zoje.test", "finance.controller@zoje.test"),
        60,
    ),
    (
        "Chattogram office",
        ("ctg.manager@zoje.test", "ctg.sales@zoje.test", "country.manager@zoje.test"),
        45,
    ),
)
DIRECT = (
    ("direct:hr", "hr.head@zoje.test", "hr.officer@zoje.test", 30),
    ("direct:sales", "sales.head@zoje.test", "dhaka.sales@zoje.test", 30),
)


class Command(BaseCommand):
    help = "Create messaging history (development and test only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--from", dest="from_date", default="2024-01-01")
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args: Any, **options: Any) -> None:
        require_dev("seed_demo_history_messaging")
        start = parse_day(options["from_date"], "--from")
        today = clock.now().astimezone(ZONE).date()
        users = {u.email: u for u in User.objects.select_related("employee")}
        made = total = 0
        for title, emails, count in GROUPS:
            members = [users[e] for e in emails if e in users]
            if len(members) < 2 or Conversation.objects.filter(title=title, kind="group").exists():
                continue
            conversation = Conversation.objects.create(
                kind="group", title=title, created_by=members[0], created_at=at(start, 9)
            )
            total += self._fill(conversation, members, SAY[title], count, start, today, title)
            made += 1
        for key, a, b, count in DIRECT:
            if a not in users or b not in users:
                continue
            direct_key = ":".join(sorted((str(users[a].pk), str(users[b].pk))))
            if Conversation.objects.filter(direct_key=direct_key).exists():
                continue
            conversation = Conversation.objects.create(
                kind="direct", created_by=users[a], direct_key=direct_key, created_at=at(start, 9)
            )
            total += self._fill(
                conversation, [users[a], users[b]], SAY[key], count, start, today, key
            )
            made += 1
        self.stdout.write(f"messaging: conversations {made}, messages {total}")

    def _fill(
        self,
        conversation: Conversation,
        members: list[User],
        phrases: tuple[str, ...],
        count: int,
        start: dt.date,
        today: dt.date,
        key: str,
    ) -> int:
        days = [d for d in days_between(start, today) if is_working_day(d)]
        picks = sorted({roll(key, n, "day", modulo=len(days)) for n in range(count)})
        participants = {
            u.pk: Participant(
                conversation=conversation,
                user=u,
                role="admin" if i == 0 and conversation.kind == "group" else "member",
                joined_at=at(start, 9),
                created_at=at(start, 9),
            )
            for i, u in enumerate(members)
        }
        Participant.objects.bulk_create(participants.values())
        last: Message | None = None
        rows: list[Message] = []
        edits: list[MessageEdit] = []
        counter = 0
        for index in picks:
            day = days[index]
            for step in range(1 + roll(key, index, "burst", modulo=3)):
                who = pick(members, key, index, step, "who")
                if who.employee and (
                    (who.employee.joined_on and who.employee.joined_on > day)
                    or (who.employee.left_on and who.employee.left_on < day)
                ):
                    continue
                moment = at(
                    day,
                    9 + roll(key, index, step, "h", modulo=8),
                    roll(key, index, step, "m", modulo=60),
                )
                if moment > clock.now():
                    continue
                counter += 1
                message = Message(
                    conversation=conversation,
                    sender=who,
                    seq=counter,
                    rev=counter,
                    body=pick(phrases, key, index, step, "say"),
                    reply_to=last
                    if last is not None and roll(key, index, step, "re", modulo=5) == 0
                    else None,
                    created_at=moment,
                    updated_at=moment,
                )
                if roll(key, index, step, "ed", modulo=40) == 0:
                    message.edited_at = moment + dt.timedelta(minutes=3)
                    edits.append(
                        MessageEdit(
                            message=message,
                            body=message.body + " (first version)",
                            edited_at=message.edited_at,
                            created_at=message.edited_at,
                        )
                    )
                rows.append(message)
                last = message
        Message.objects.bulk_create(rows)
        MessageEdit.objects.bulk_create(edits)
        stamp = rows[-1].created_at if rows else at(start, 9)
        conversation.message_counter = counter
        conversation.change_counter = counter
        conversation.last_activity_at = stamp
        conversation.save(update_fields=["message_counter", "change_counter", "last_activity_at"])
        for pk, participant in participants.items():
            unread = 1 if roll(key, str(pk), "unread", modulo=6) == 0 else 0
            Participant.objects.filter(pk=participant.pk).update(
                last_read_seq=max(counter - unread, 0)
            )
        return counter
