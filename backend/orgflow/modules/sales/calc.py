"""Line and document arithmetic (SAL-02, SAL-03). A pure function of its input: no database, no
clock, so the same lines always give the same totals and the test table in
``docs/planning/phase-6-implementation-plan.md`` can be checked line by line.

Rules, per line:

* gross = quantity x unit price, rounded to the cent (ROUND_HALF_UP)
* line discount = a percent of gross (rounded) or a fixed amount, never above gross
* net = gross - line discount
* the document discount (a percent of the sum of the nets, rounded, or a fixed amount, never above
  that sum) is shared over the lines in proportion to their nets; the shares are cents and add up
  to the discount exactly (largest remainder, ties to the earlier line)
* taxable = net - share; tax = taxable x tax percent / 100, rounded; total = taxable + tax

Document totals are sums of the rounded line figures, never a rounding of a sum.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")
HUNDRED = Decimal("100")
MAX_TOTAL = Decimal("9999999999.99")
ZERO = Decimal("0.00")


class CalcError(Exception):
    def __init__(self, field: str, message: str, index: int | None = None) -> None:
        self.field, self.message, self.index = field, message, index
        super().__init__(message)


def cents(value: Decimal) -> Decimal:
    return Decimal(value).quantize(CENT, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class LineIn:
    quantity: Decimal
    unit_price: Decimal
    discount_type: str = "amount"  # percent | amount
    discount_value: Decimal = ZERO
    tax_percent: Decimal = ZERO


@dataclass(frozen=True)
class LineOut:
    gross: Decimal
    discount_amount: Decimal
    net: Decimal
    document_discount_share: Decimal
    tax_amount: Decimal
    total: Decimal


@dataclass(frozen=True)
class Totals:
    lines: list[LineOut]
    subtotal: Decimal  # the sum of the gross amounts
    discount_total: Decimal  # line discounts and the document discount
    document_discount: Decimal
    tax_total: Decimal
    total: Decimal


def _discount(
    gross: Decimal, kind: str, value: Decimal, *, field: str, index: int | None
) -> Decimal:
    if kind == "percent":
        if value < 0 or value > HUNDRED:
            raise CalcError(field, "A percentage is between 0 and 100.", index)
        return cents(gross * value / HUNDRED)
    if kind == "amount":
        if value < 0:
            raise CalcError(field, "A discount cannot be negative.", index)
        found = cents(value)
        if found > gross:
            raise CalcError(field, "The discount is more than the amount it applies to.", index)
        return found
    raise CalcError(field, "Choose percent or amount.", index)


def _shares(nets: Sequence[Decimal], discount: Decimal) -> list[Decimal]:
    """``discount`` shared over ``nets`` in whole cents, by largest remainder.

    Exact integer arithmetic: equal remainders go to the earlier line (the clients do the same).
    """
    cents_nets = [int(n / CENT) for n in nets]
    total = sum(cents_nets)
    d = int(discount / CENT)
    if d == 0 or total == 0:
        return [ZERO for _ in nets]
    products = [d * c for c in cents_nets]
    floors = [p // total for p in products]
    left = d - sum(floors)
    order = sorted(range(len(nets)), key=lambda i: (-(products[i] % total), i))
    for i in order[:left]:
        floors[i] += 1
    return [Decimal(f) * CENT for f in floors]


def compute(
    lines: Sequence[LineIn],
    document_discount_type: str = "amount",
    document_discount_value: Decimal = ZERO,
) -> Totals:
    if not lines:
        raise CalcError("lines", "Add at least one line.")
    gross: list[Decimal] = []
    discounts: list[Decimal] = []
    for index, line in enumerate(lines):
        if line.quantity <= 0:
            raise CalcError("quantity", "Use a quantity above zero.", index)
        if line.unit_price < 0:
            raise CalcError("unit_price", "Use a price of zero or more.", index)
        if line.tax_percent < 0 or line.tax_percent > HUNDRED:
            raise CalcError("tax_rate_id", "A tax rate is between 0 and 100 percent.", index)
        amount = cents(line.quantity * line.unit_price)
        gross.append(amount)
        discounts.append(
            _discount(
                amount,
                line.discount_type,
                line.discount_value,
                field="discount_value",
                index=index,
            )
        )
    nets = [g - d for g, d in zip(gross, discounts, strict=True)]
    document_discount = _discount(
        sum(nets, ZERO),
        document_discount_type,
        document_discount_value,
        field="discount_value",
        index=None,
    )
    shares = _shares(nets, document_discount)
    out: list[LineOut] = []
    for line, g, d, n, share in zip(lines, gross, discounts, nets, shares, strict=True):
        taxable = n - share
        tax = cents(taxable * line.tax_percent / HUNDRED)
        out.append(LineOut(g, d, n, share, tax, taxable + tax))
    totals = Totals(
        lines=out,
        subtotal=sum((o.gross for o in out), ZERO),
        discount_total=sum((o.discount_amount for o in out), ZERO) + document_discount,
        document_discount=document_discount,
        tax_total=sum((o.tax_amount for o in out), ZERO),
        total=sum((o.total for o in out), ZERO),
    )
    if totals.total > MAX_TOTAL or totals.subtotal > MAX_TOTAL:
        raise CalcError("lines", "The total is too large.")
    return totals
