"""The statutory starting values of a payroll installation (PO decision 2026-12-24).

They are common Bangladesh values and every one of them is **to confirm** with the company's
accountant before it is switched on: the screens and the documentation say so. Nothing here is
read by a calculation; the values only become the first rows HR edits. Everything starts off:
income tax, the provident fund and gratuity are switched off, the tax year and the Eid bonus
are inactive, so the pay of an existing installation does not change.

``apply_defaults`` is idempotent: it creates what is missing and never changes what exists.
"""

import datetime as dt
from typing import Any

from django.db import transaction

from orgflow.modules.payroll.models import BonusType, PayrollSettings, SalaryComponent, TaxYear

DEFAULT_YEAR_LABEL = "2026-27"
DEFAULT_SLABS: list[dict[str, str | None]] = [
    {"up_to": "350000.00", "rate": "0.00"},
    {"up_to": "450000.00", "rate": "5.00"},
    {"up_to": "750000.00", "rate": "10.00"},
    {"up_to": "1150000.00", "rate": "15.00"},
    {"up_to": "1650000.00", "rate": "20.00"},
    {"up_to": None, "rate": "25.00"},
]
DEFAULT_BONUS = {
    "name": "Eid-ul-Fitr bonus",
    "calculation": "percent_of_basic",
    "value": "100.00",
    "eligible_after_months": 3,
    "pro_rata": True,
    "taxable": True,
    "is_active": False,
}


@transaction.atomic
def apply_defaults(*, mark_earnings_taxable: bool = False) -> dict[str, Any]:
    """Create the settings row, an inactive tax year and an inactive Eid bonus type when they are
    missing. ``mark_earnings_taxable`` also marks every active earning component taxable (what
    income tax needs; off by default because it changes how tax would be worked out)."""
    made: dict[str, Any] = {"settings": False, "tax_year": False, "bonus_type": False, "taxable": 0}
    _, created = PayrollSettings.objects.get_or_create(key="main")
    made["settings"] = created
    if not TaxYear.objects.exists():
        TaxYear.objects.create(
            label=DEFAULT_YEAR_LABEL,
            start_date=dt.date(2026, 7, 1),
            end_date=dt.date(2027, 6, 30),
            is_active=False,
            slabs=DEFAULT_SLABS,
            minimum_tax="5000.00",
            rebate_percent="15.00",
            rebate_cap_percent="3.00",
            rebate_cap_amount="1000000.00",
        )
        made["tax_year"] = True
    if not BonusType.objects.filter(name__iexact=str(DEFAULT_BONUS["name"])).exists():
        BonusType.objects.create(**DEFAULT_BONUS)
        made["bonus_type"] = True
    if mark_earnings_taxable:
        made["taxable"] = SalaryComponent.objects.filter(
            kind="earning", is_active=True, taxable=False
        ).update(taxable=True)
    return made
