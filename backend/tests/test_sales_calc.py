"""Line and document arithmetic (SAL-02, SAL-03). The cases are the table in
docs/planning/phase-6-implementation-plan.md section 4."""

from decimal import Decimal as D
from typing import Any

import pytest

from orgflow.modules.sales.calc import CalcError, LineIn, compute


def line(qty: str, price: str, kind: str = "amount", disc: str = "0", tax: str = "0") -> LineIn:
    return LineIn(D(qty), D(price), kind, D(disc), D(tax))


# name, lines, document discount (type, value), expected per line (gross, discount, net, share,
# tax, total) and document figures (subtotal, discount_total, tax_total, total)
CASES = [
    (
        "plain line with tax",
        [line("2", "1000", tax="15")],
        ("amount", "0"),
        [("2000.00", "0.00", "2000.00", "0.00", "300.00", "2300.00")],
        ("2000.00", "0.00", "300.00", "2300.00"),
    ),
    (
        "percent discount rounds half up, tax on the discounted amount",
        [line("3", "33.33", "percent", "10", "15")],
        ("amount", "0"),
        [("99.99", "10.00", "89.99", "0.00", "13.50", "103.49")],
        ("99.99", "10.00", "13.50", "103.49"),
    ),
    (
        "quantity with decimals, fixed discount",
        [line("1.5", "10.01", "amount", "0.02", "5")],
        ("amount", "0"),
        [("15.02", "0.02", "15.00", "0.00", "0.75", "15.75")],
        ("15.02", "0.02", "0.75", "15.75"),
    ),
    (
        "tax is rounded per line, not on the sum",
        [line("1", "0.10", tax="15"), line("1", "0.10", tax="15")],
        ("amount", "0"),
        [
            ("0.10", "0.00", "0.10", "0.00", "0.02", "0.12"),
            ("0.10", "0.00", "0.10", "0.00", "0.02", "0.12"),
        ],
        ("0.20", "0.00", "0.04", "0.24"),
    ),
    (
        "document percent discount is shared in proportion, tax follows",
        [line("1", "100", tax="15"), line("1", "200", tax="15"), line("1", "300", tax="15")],
        ("percent", "10"),
        [
            ("100.00", "0.00", "100.00", "10.00", "13.50", "103.50"),
            ("200.00", "0.00", "200.00", "20.00", "27.00", "207.00"),
            ("300.00", "0.00", "300.00", "30.00", "40.50", "310.50"),
        ],
        ("600.00", "60.00", "81.00", "621.00"),
    ),
    (
        "shares are whole cents that add up (largest remainder)",
        [line("1", "33.33"), line("1", "33.33"), line("1", "33.34")],
        ("amount", "10"),
        [
            ("33.33", "0.00", "33.33", "3.33", "0.00", "30.00"),
            ("33.33", "0.00", "33.33", "3.33", "0.00", "30.00"),
            ("33.34", "0.00", "33.34", "3.34", "0.00", "30.00"),
        ],
        ("100.00", "10.00", "0.00", "90.00"),
    ),
    (
        "equal remainders: the extra cent goes to the earlier line",
        [line("1", "70"), line("1", "40"), line("1", "10")],
        ("amount", "40"),
        [
            ("70.00", "0.00", "70.00", "23.34", "0.00", "46.66"),
            ("40.00", "0.00", "40.00", "13.33", "0.00", "26.67"),
            ("10.00", "0.00", "10.00", "3.33", "0.00", "6.67"),
        ],
        ("120.00", "40.00", "0.00", "80.00"),
    ),
    (
        "equal remainders with tax: the tie decides the tax too",
        [line("1", "70", tax="50"), line("1", "40", tax="50"), line("1", "10", tax="50")],
        ("amount", "40"),
        [
            ("70.00", "0.00", "70.00", "23.34", "23.33", "69.99"),
            ("40.00", "0.00", "40.00", "13.33", "13.34", "40.01"),
            ("10.00", "0.00", "10.00", "3.33", "3.34", "10.01"),
        ],
        ("120.00", "40.00", "40.01", "120.01"),
    ),
    (
        "line and document discounts together, mixed tax",
        [line("2", "50", "percent", "20", "15"), line("1", "100")],
        ("amount", "18"),
        [
            ("100.00", "20.00", "80.00", "8.00", "10.80", "82.80"),
            ("100.00", "0.00", "100.00", "10.00", "0.00", "90.00"),
        ],
        ("200.00", "38.00", "10.80", "172.80"),
    ),
    (
        "a free line",
        [line("1", "0")],
        ("amount", "0"),
        [("0.00", "0.00", "0.00", "0.00", "0.00", "0.00")],
        ("0.00", "0.00", "0.00", "0.00"),
    ),
]


@pytest.mark.parametrize("case", CASES, ids=[c[0] for c in CASES])
def test_line_math_table(case: tuple[Any, ...]) -> None:
    _, lines, (kind, value), expected, document = case
    totals = compute(lines, kind, D(value))
    got = [
        tuple(
            str(x)
            for x in (
                o.gross,
                o.discount_amount,
                o.net,
                o.document_discount_share,
                o.tax_amount,
                o.total,
            )
        )
        for o in totals.lines
    ]
    assert got == expected
    assert (
        str(totals.subtotal),
        str(totals.discount_total),
        str(totals.tax_total),
        str(totals.total),
    ) == document
    # The document total is the sum of the rounded line totals (never a rounding of a sum).
    assert totals.total == sum((o.total for o in totals.lines), D("0.00"))
    assert totals.total == totals.subtotal - totals.discount_total + totals.tax_total


def test_the_same_input_always_gives_the_same_totals() -> None:
    lines = [line("3", "19.99", "percent", "7.5", "15"), line("0.5", "200")]
    assert compute(lines, "percent", D("3")) == compute(lines, "percent", D("3"))


@pytest.mark.parametrize(
    ("lines", "document", "field"),
    [
        ([line("1", "10", "amount", "10.01")], ("amount", "0"), "discount_value"),
        ([line("1", "10", "percent", "100.01")], ("amount", "0"), "discount_value"),
        ([line("1", "10", "amount", "-1")], ("amount", "0"), "discount_value"),
        ([line("0", "10")], ("amount", "0"), "quantity"),
        ([line("1", "-1")], ("amount", "0"), "unit_price"),
        ([line("1", "10", tax="100.01")], ("amount", "0"), "tax_rate_id"),
        ([line("1", "10")], ("amount", "10.01"), "discount_value"),
        ([line("1", "10")], ("percent", "101"), "discount_value"),
        ([line("1", "10", "weird", "1")], ("amount", "0"), "discount_value"),
        ([], ("amount", "0"), "lines"),
        ([line("999999999", "999999999")], ("amount", "0"), "lines"),
    ],
)
def test_impossible_input_is_refused(
    lines: list[LineIn], document: tuple[str, str], field: str
) -> None:
    with pytest.raises(CalcError) as caught:
        compute(lines, document[0], D(document[1]))
    assert caught.value.field == field
