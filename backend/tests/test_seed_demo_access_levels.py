"""An older demo database gets the Sales grants and levels added, once (test server upgrade)."""

from io import StringIO
from pathlib import Path

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from orgflow.modules.accounts.models import Role, RolePermission, UserRole

pytestmark = pytest.mark.django_db


def _sales_rights(email: str) -> set[str]:
    """Granted codes (the module switch is not part of this question)."""
    return set(
        RolePermission.objects.filter(
            role__assignments__user__email=email,
            permission__code__in=(
                "sales.party.view",
                "sales.quotation.manage",
                "sales.invoice.issue",
                "sales.report.view",
            ),
        ).values_list("permission__code", flat=True)
    )


def test_missing_sales_levels_are_added_to_an_old_demo_database(tmp_path: Path) -> None:
    call_command("seed_demo_company", passwords_file=str(tmp_path / "accounts.txt"))
    before = {e: _sales_rights(e) for e in ("ho.sales@meghna.test", "sales.head@meghna.test")}
    assert before["ho.sales@meghna.test"] == {"sales.party.view", "sales.quotation.manage"}
    assert "sales.invoice.issue" in before["sales.head@meghna.test"]
    # Make the database look as it did before Sales existed.
    UserRole.objects.filter(role__name="Sales Executive").delete()
    RolePermission.objects.filter(permission__code__startswith="sales.").delete()
    Role.objects.filter(name="Sales Executive").delete()
    assert _sales_rights("ho.sales@meghna.test") == set()
    assert _sales_rights("sales.head@meghna.test") == set()

    out = StringIO()
    call_command("seed_demo_access_levels", stdout=out)
    assert {e: _sales_rights(e) for e in before} == before
    assert "Added" in out.getvalue()

    again = StringIO()
    call_command("seed_demo_access_levels", stdout=again)
    assert again.getvalue().strip() == "Added 0 grants and 0 level assignments."
    assert _sales_rights("admin@meghna.test") == set()


def test_the_prefix_must_end_with_a_dot() -> None:
    with pytest.raises(CommandError):
        call_command("seed_demo_access_levels", prefix="sales")
