"""Create a user with a one-time password on a development or test database only.

The production bootstrap of the first administrator is the separate command of P1-F (DR-36).
"""

from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser

from orgflow.common.errors import DomainError
from orgflow.modules.accounts.services import create_user


class Command(BaseCommand):
    help = "Create a development user (development and test databases only)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--email", required=True)
        parser.add_argument("--display-name", default="")

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("create_dev_user runs only when ORGFLOW_ENV is development or test.")
        try:
            created = create_user(
                {"email": options["email"], "display_name": options["display_name"]}
            )
        except DomainError as exc:
            raise CommandError(f"{exc.message} {exc.details}") from exc
        self.stdout.write(
            f"user {created.user.email} temporary password: {created.temporary_password}"
        )
        self.stdout.write("The password must be changed at first login.")
