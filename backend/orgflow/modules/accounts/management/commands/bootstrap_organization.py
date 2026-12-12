"""Create the organization and the first administrator (DR-36; authorization-model.md 6a R8).

Also creates the default roles (assigned to nobody). The administrator receives the Administrator
role only: installation management, no business-data access (DR-10f; for business access create a
second account, f3). Refuses on any installation that
already has an organization or a user, so running it twice changes nothing. The one-time password is
printed once; the administrator must change it at first sign-in.
"""

from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.common.errors import DomainError
from orgflow.modules.accounts.authorization import administrator_role, sync_permissions
from orgflow.modules.accounts.baseline import DEFAULT_ROLES
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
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
                for name, description, grants in DEFAULT_ROLES:
                    role = Role.objects.create(name=name, description=description)
                    for code, scope in grants:
                        RolePermission.objects.create(
                            role=role, permission=Permission.objects.get(code=code), scope=scope
                        )
                    record(
                        module="accounts",
                        action="role.create",
                        entity_type="accounts.role",
                        entity_id=role.pk,
                        actor=SYSTEM_ACTOR,
                        after={"name": role.name, "description": role.description},
                        context={
                            "grants": {"added": [f"{c}:{s}" for c, s in grants], "removed": []},
                            "reason": "bootstrap",
                        },
                    )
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
            "Default roles: "
            + ", ".join(name for name, _, _ in DEFAULT_ROLES)
            + " (assigned to nobody)."
        )
        self.stdout.write(
            f"Administrator {created.user.email} one-time password: {created.temporary_password}"
        )
        self.stdout.write(
            "Change it at first sign-in. The Administrator role has no business-data access."
        )
