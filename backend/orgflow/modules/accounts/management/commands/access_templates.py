"""List the ready-made access levels and create the ones an installation lacks.

``manage.py access_templates`` only lists each template and whether a level with that name exists.
``--create-missing`` creates the missing ones as ordinary levels assigned to nobody. A level that
already has the template's name is never changed. Templates that hold sensitive permissions
(pay, private HR) are created only with ``--owner-email`` of an active Owner; the entry in the audit
log then names that Owner. Safe to run twice: the second run creates nothing.

``--add-missing-grants`` is the upgrade step: a level that has a template's name gets the template
permissions it does not hold at any scope (new permissions of a release, for example). It only
adds, never removes or widens, and never adds a sensitive permission. Safe to run twice.
"""

from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import transaction

from orgflow.common.errors import DomainError
from orgflow.modules.accounts import roles, templates
from orgflow.modules.accounts.models import Role, User


class Command(BaseCommand):
    help = "List the ready-made access levels; with --create-missing, create the missing ones."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--create-missing", action="store_true")
        parser.add_argument("--add-missing-grants", action="store_true")
        parser.add_argument(
            "--owner-email",
            default="",
            help="An active Owner; needed to create the templates that hold sensitive rights.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        plain, owner_only = roles.split_templates()
        sensitive_keys = {t.key for t in owner_only}
        existing = {name.lower() for name in Role.objects.values_list("name", flat=True)}
        owner: User | None = None
        if options["owner_email"]:
            owner = User.objects.filter(
                email__iexact=options["owner_email"].strip(), is_active=True
            ).first()
            if owner is None or not roles.holds_owner(owner):
                raise CommandError("--owner-email must be the email of an active Owner.")
        if options["add_missing_grants"]:
            self._add_missing_grants()
            if not options["create_missing"]:
                return
        if not options["create_missing"]:
            for template in templates.TEMPLATES:
                state = "exists" if template.name.lower() in existing else "missing"
                note = " (needs an Owner)" if template.key in sensitive_keys else ""
                self.stdout.write(f"{template.name}: {state}{note}")
            return
        created = skipped = 0
        for template in templates.TEMPLATES:
            if template.name.lower() in existing:
                self.stdout.write(f"{template.name}: exists, left as it is")
                continue
            if template.key in sensitive_keys and owner is None:
                self.stdout.write(f"{template.name}: skipped, give --owner-email of an Owner")
                skipped += 1
                continue
            try:
                with transaction.atomic():
                    if owner is not None and template.key in sensitive_keys:
                        roles.create_from_template({"template": template.key}, actor=owner)
                    else:
                        roles.create_template_as_system(template, reason="access_templates")
            except DomainError as exc:
                raise CommandError(f"{template.name}: {exc.message} {exc.details}") from exc
            existing.add(template.name.lower())
            created += 1
            self.stdout.write(f"{template.name}: created")
        self.stdout.write(f"Created {created}, skipped {skipped}.")

    def _add_missing_grants(self) -> None:
        by_name = {role.name.lower(): role for role in Role.objects.filter(system_key__isnull=True)}
        total = 0
        for template in templates.TEMPLATES:
            role = by_name.get(template.name.lower())
            if role is None:
                continue
            added, skipped = roles.add_missing_template_grants_as_system(
                template, role, reason="access_templates --add-missing-grants"
            )
            total += len(added)
            if added:
                self.stdout.write(f"{template.name}: added {', '.join(added)}")
            if skipped:
                listed = ", ".join(skipped)
                note = "not added (sensitive, an Owner adds them)"
                self.stdout.write(f"{template.name}: {note}: {listed}")
        self.stdout.write(f"Added {total} grants.")
