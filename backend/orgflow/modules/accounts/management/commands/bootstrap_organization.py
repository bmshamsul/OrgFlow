"""Create the organization and the first administrator (DR-36; authorization-model.md 6a R8).

Also creates the ready-made access levels that hold no sensitive right (``templates.py``,
assigned to nobody). The administrator receives the Administrator
role only: installation management, no business-data access (DR-10f; for business access create a
second account, f3). Refuses on any installation that
already has an organization or a user, so running it twice changes nothing. The one-time password is
printed once; the administrator must change it at first sign-in.
"""

from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.common.errors import DomainError
from orgflow.modules.accounts import roles, templates
from orgflow.modules.accounts.authorization import administrator_role, sync_permissions
from orgflow.modules.accounts.models import User, UserRole
from orgflow.modules.accounts.services import create_user
from orgflow.modules.audit.interface import SYSTEM_ACTOR, record
from orgflow.modules.organization.interface import create_organization, organization


class Command(BaseCommand):
    help = "Create the organization and its first administrator on an empty installation."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--organization-name", required=True)
        parser.add_argument("--admin-email", required=True)
        parser.add_argument("--admin-name", default="")
        parser.add_argument("--timezone", default="UTC")
        parser.add_argument("--country", default="")
        parser.add_argument("--currency", default="")

    def handle(self, *args: Any, **options: Any) -> None:
        if organization() is not None or User.objects.exists():
            raise CommandError("The installation is not empty; nothing was changed.")
        ready_made: list[templates.Template] = []
        owner_only: list[templates.Template] = []
        try:
            with transaction.atomic():
                sync_permissions()
                org = create_organization(
                    {
                        "name": options["organization_name"],
                        "timezone": options["timezone"],
                        "country": options["country"],
                        "base_currency": options["currency"],
                    }
                )
                ready_made, owner_only = roles.split_templates()
                for template in ready_made:
                    roles.create_template_as_system(template, reason="bootstrap")
                created = create_user(
                    {"email": options["admin_email"], "display_name": options["admin_name"]}
                )
                assignment = UserRole.objects.create(user=created.user, role=administrator_role())
                record(
                    module="accounts",
                    action="role_assignment.add",
                    entity_type="accounts.userrole",
                    entity_id=assignment.pk,
                    actor=SYSTEM_ACTOR,
                    after={
                        "user_id": created.user.pk,
                        "role_id": assignment.role_id,
                        "role_name": assignment.role.name,
                    },
                    context={"reason": "bootstrap"},
                    security=True,
                )
        except DomainError as exc:
            raise CommandError(f"{exc.message} {exc.details}") from exc
        self.stdout.write(f"Organization {org.name!r} created.")
        self.stdout.write(
            "Ready-made access levels: "
            + ", ".join(t.name for t in ready_made)
            + " (assigned to nobody)."
        )
        if owner_only:
            self.stdout.write(
                "Created by an Owner from the template (they hold sensitive rights): "
                + ", ".join(t.name for t in owner_only)
                + "."
            )
        self.stdout.write(
            f"Administrator {created.user.email} one-time password: {created.temporary_password}"
        )
        self.stdout.write(
            "Change it at first sign-in. The Administrator role has no business-data access."
        )
