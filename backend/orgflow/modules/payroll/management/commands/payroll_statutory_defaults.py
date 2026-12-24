"""Create the statutory payroll starting values on an existing database (idempotent).

Adds the settings row, an inactive tax year with common Bangladesh slabs and an inactive Eid bonus
type when they are missing; never changes anything that exists. Income tax, the provident fund and
gratuity stay switched off. Every value is to confirm with the company's accountant.
``--mark-earnings-taxable`` also marks the active earning components taxable.
"""

from typing import Any

from django.core.management.base import BaseCommand

from orgflow.modules.payroll.defaults import apply_defaults


class Command(BaseCommand):
    help = "Create the statutory payroll defaults (off, to confirm); safe to run again."

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument(
            "--mark-earnings-taxable",
            action="store_true",
            help="Mark every active earning salary component as taxable.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        made = apply_defaults(mark_earnings_taxable=bool(options["mark_earnings_taxable"]))
        self.stdout.write(
            "Statutory payroll defaults: "
            f"settings {'created' if made['settings'] else 'present'}, "
            f"tax year {'created (inactive)' if made['tax_year'] else 'left as it is'}, "
            f"bonus type {'created (inactive)' if made['bonus_type'] else 'left as it is'}, "
            f"{made['taxable']} component(s) marked taxable. Everything is off or inactive "
            "until HR confirms the values."
        )
