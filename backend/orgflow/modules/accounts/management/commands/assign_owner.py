"""Give an existing active account the built-in Owner level (PO decision 2026-12-19).

The Owner level holds every permission across the whole organization. Like
``bootstrap_organization`` this is the bootstrap path: it needs shell access to the server, works
in every environment, and is audited as the system actor at security level. Once an Owner exists,
only Owners give or remove the level in the application. Running it again for the same account
changes nothing.
"""

from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser

from orgflow.common.errors import DomainError
from orgflow.modules.accounts.roles import assign_owner_as_system


class Command(BaseCommand):
    help = "Give an existing active account the Owner access level."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--email", required=True)

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            assignment, created = assign_owner_as_system(options["email"])
        except DomainError as exc:
            raise CommandError(exc.message) from exc
        email = assignment.user.email
        if created:
            self.stdout.write(f"{email} now holds the Owner level.")
        else:
            self.stdout.write(f"{email} already holds the Owner level; nothing was changed.")
