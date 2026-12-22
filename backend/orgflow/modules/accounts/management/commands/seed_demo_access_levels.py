"""Add the demo access-level grants of a newer module to an existing demo company (dev, test).

``seed_demo_company`` only runs on an empty database. A demo database made before a module existed
lacks that module's grants and levels, so its demo accounts see no menu for the module. This command
reads the levels and accounts of ``seed_demo_company`` and adds, for permissions starting with
``--prefix`` (default ``sales.``), what is missing: levels that do not exist, their grants, and the
level assignments of existing demo accounts. Nothing is removed or changed; running it twice changes
nothing the second time. The Administrator is never given business permissions.
``payroll.salary.approve`` is in no demo level (only the Owner holds it), so
``--prefix payroll.salary.`` adds nothing for it.
"""

from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.modules.accounts.authorization import forget
from orgflow.modules.accounts.management.commands.seed_demo_company import (
    ACCOUNTS,
    DOMAIN,
    LEVELS,
)
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole


class Command(BaseCommand):
    help = "Add missing demo access-level grants for one module to an existing demo company."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--prefix", default="sales.", help="Permission code prefix.")

    def handle(self, *args: Any, **options: Any) -> None:
        if settings.ORGFLOW_ENV not in ("development", "test"):
            raise CommandError("seed_demo_access_levels runs only in development or test.")
        prefix: str = options["prefix"]
        if not prefix.endswith("."):
            raise CommandError("The prefix must end with a dot, for example 'sales.'.")
        with transaction.atomic():
            grants, assigned = self._apply(prefix)
        self.stdout.write(f"Added {grants} grants and {assigned} level assignments.")

    def _apply(self, prefix: str) -> tuple[int, int]:
        grants = assigned = 0
        touched: dict[str, Role] = {}
        for name, (description, level_grants) in LEVELS.items():
            wanted = [(code, scope) for code, scope in level_grants if code.startswith(prefix)]
            if not wanted:
                continue
            role = Role.objects.filter(name=name).first()
            if role is None:
                role = Role.objects.create(name=name, description=description)
            for code, scope in wanted:
                permission = Permission.objects.filter(code=code).first()
                if permission is None:
                    raise CommandError(f"Unknown permission {code}: migrate first.")
                _, made = RolePermission.objects.get_or_create(
                    role=role, permission=permission, scope=scope
                )
                grants += int(made)
            touched[name] = role
        for local, _person, levels in ACCOUNTS:
            user = User.objects.filter(email=f"{local}@{DOMAIN}").first()
            if user is None:
                continue
            for level in levels:
                role = touched.get(level)
                if role is None:
                    continue
                _, made = UserRole.objects.get_or_create(user=user, role=role)
                assigned += int(made)
            forget(user)
        return grants, assigned
