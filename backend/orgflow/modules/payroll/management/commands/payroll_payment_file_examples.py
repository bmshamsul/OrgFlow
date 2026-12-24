"""Add the example payment file layouts to an existing database (idempotent).

The layouts are examples to copy and edit: they are marked "check with your bank". Nothing that
exists is changed. Works while Payroll is switched off.
"""

from typing import Any

from django.core.management.base import BaseCommand

from orgflow.modules.payroll.payment_setup import install_examples


class Command(BaseCommand):
    help = "Add the example payment file layouts that are missing; safe to run again."

    def handle(self, *args: Any, **options: Any) -> None:
        made = install_examples()
        self.stdout.write(f"Payment file examples: {made} layout(s) added.")
