"""Finance's part of the company overview: claims waiting to be paid, advances still out, and
budget against spend by department. Totals only; no claim, claimant or advance is named.

Claim and advance figures follow ``finance.report.view``. Budget figures follow
``finance.budget.view`` or the totals-only right ``finance.budget_summary.view``, and as in the
department report a budget belongs to its department: it shows only to a viewer whose scope names
that department (or everything), never through an office scope."""

import datetime as dt
from collections import defaultdict
from decimal import Decimal
from typing import Any

from django.db.models import Count, DecimalField, ExpressionWrapper, F, Q, Sum

from orgflow.modules.accounts.interface import resolve
from orgflow.modules.finance import advances as advance_rules
from orgflow.modules.finance import base
from orgflow.modules.finance import budgets as budget_rules
from orgflow.modules.finance.models import Advance, Budget, ExpenseClaim
from orgflow.modules.modules.interface import (
    Card,
    Chart,
    Contribution,
    OverviewContext,
    OverviewSection,
    Series,
    current,
    money,
    plural,
)
from orgflow.modules.organization.interface import get_organization

REPORT = "finance.report.view"
BUDGET_VIEW = "finance.budget.view"
BUDGET_SUMMARY = "finance.budget_summary.view"
PATH = "/finance/reports"
ZERO = Decimal("0.00")
OWED = ExpressionWrapper(F("total") - F("netted_amount"), output_field=DecimalField())


def _on(feature: str) -> bool:
    return current().state.is_feature_enabled(feature)


def _currency() -> str:
    try:
        return get_organization().base_currency
    except Exception:
        return ""


def provider(ctx: OverviewContext) -> Contribution | None:
    cards: list[Card] = []
    sections: list[OverviewSection] = []
    reach = resolve(ctx.viewer, REPORT)
    if not reach.empty:
        if _on(base.EXPENSES):
            cards += _claims(ctx, reach)
        if _on(base.ADVANCES):
            cards += _advances(ctx, reach)
    if _on(base.BUDGETS) and ctx.branch_ids is None:
        cards_b, sections_b = _budgets(ctx)
        cards += cards_b
        sections += sections_b
    return Contribution(cards, sections) if cards or sections else None


def _claims(ctx: OverviewContext, reach: Any) -> list[Card]:
    claims = (
        ExpenseClaim.objects.filter(reach.employee_q("employee__"))
        .filter(ctx.filter_q())
        .filter(status__in=[ExpenseClaim.Status.APPROVED, ExpenseClaim.Status.REIMBURSED])
    )
    days = ctx.stock_dates

    def waiting(day: dt.date) -> Q:
        return Q(approved_at__date__lte=day) & (
            Q(reimbursed_at__isnull=True) | Q(reimbursed_at__date__gt=day)
        )

    agg: dict[str, Any] = {}
    for i, d in enumerate(days):
        agg[f"n{i}"] = Count("pk", filter=waiting(d))
        agg[f"a{i}"] = Sum(OWED, filter=waiting(d))
    found = claims.aggregate(**agg)
    count_at = {d: found[f"n{i}"] for i, d in enumerate(days)}
    amount_at = {d: found[f"a{i}"] or ZERO for i, d in enumerate(days)}
    n_now, n_before, n_trend = ctx.stock(count_at)
    a_now, a_before, a_trend = ctx.stock(amount_at)
    link = ctx.link("/finance/reimbursements")
    currency = _currency()
    return [
        Card("claims_to_pay", "Claims to pay", n_now, previous=n_before, trend=n_trend, link=link),
        Card(
            "claims_to_pay_amount",
            "Amount to pay",
            a_now,
            unit="money",
            currency=currency,
            previous=a_before,
            trend=a_trend,
            link=link,
        ),
    ]


def _advances(ctx: OverviewContext, reach: Any) -> list[Card]:
    out = (
        Advance.objects.filter(reach.employee_q("employee__"))
        .filter(ctx.filter_q())
        .filter(status__in=advance_rules.OUTSTANDING)
    )
    given = out.aggregate(total=Sum("amount"))["total"] or ZERO
    from orgflow.modules.finance.models import AdvanceRepayment

    repaid = (
        AdvanceRepayment.objects.filter(advance__in=out).aggregate(t=Sum("amount"))["t"] or ZERO
    )
    return [
        Card(
            "advances_out",
            "Advances not yet repaid",
            given - repaid,
            unit="money",
            currency=_currency(),
            link=ctx.link("/finance/advances/team"),
        )
    ]


def _budget_reach(ctx: OverviewContext) -> tuple[bool, set[Any]]:
    scopes = [
        s
        for s in (resolve(ctx.viewer, BUDGET_VIEW), resolve(ctx.viewer, BUDGET_SUMMARY))
        if not s.empty
    ]
    everything = any(s.all for s in scopes)
    named: set[Any] = set()
    for s in scopes:
        named |= set(s.department_ids)
    return everything, named


def _budgets(ctx: OverviewContext) -> tuple[list[Card], list[OverviewSection]]:
    everything, named = _budget_reach(ctx)
    if not everything and not named:
        return [], []
    queryset = Budget.objects.filter(
        status=Budget.Status.ACTIVE, start_date__lte=ctx.effective_end, end_date__gte=ctx.start
    )
    if not everything:
        queryset = queryset.filter(department_id__in=named)
    if ctx.department_ids is not None:
        queryset = queryset.filter(department_id__in=ctx.department_ids)
    budgets = list(queryset.select_related("department").prefetch_related("lines__category"))
    if not budgets:
        return [], []
    # Money of different currencies is never added: the most common one is shown.
    tally: dict[str, int] = defaultdict(int)
    for b in budgets:
        tally[b.currency] += 1
    currency = max(tally, key=lambda c: (tally[c], c))
    budgets = [b for b in budgets if b.currency == currency]
    used = budget_rules.utilization_many(budgets)
    rows: dict[str, list[Decimal]] = defaultdict(lambda: [ZERO, ZERO])
    for b in budgets:
        name = b.department.name if b.department else "No department"
        rows[name][0] += used[b.pk]["allocated"]
        rows[name][1] += used[b.pk]["spent"]
    ordered = sorted(rows.items(), key=lambda kv: kv[0])
    allocated = sum((v[0] for v in rows.values()), ZERO)
    spent = sum((v[1] for v in rows.values()), ZERO)
    pct = budget_rules.percent(spent, allocated)
    link = ctx.link(PATH)
    card = Card(
        "budget_used",
        "Budget used",
        pct,
        unit="percent",
        link=link,
        good="down",
    )
    section = OverviewSection(
        id="money-budgets",
        key="money",
        title="Budget and spend by department",
        chart=Chart(
            "paired_bars",
            [n for n, _ in ordered],
            [
                Series("Budget", [v[0] for _, v in ordered]),
                Series("Spent", [v[1] for _, v in ordered]),
            ],
            unit="money",
            currency=currency,
        ),
        sentence=_sentence(allocated, spent, pct, ordered, currency),
        link=link,
    )
    return [card], [section]


def _sentence(
    allocated: Decimal,
    spent: Decimal,
    pct: Decimal | None,
    ordered: list[tuple[str, list[Decimal]]],
    currency: str,
) -> str:
    text = f"Spending is {money(spent, currency)} of {money(allocated, currency)} budgeted"
    if pct is not None:
        text += f" ({pct:.0f}%)"
    shares = [
        (name, budget_rules.percent(v[1], v[0]))
        for name, v in ordered
        if budget_rules.percent(v[1], v[0]) is not None
    ]
    over = [n for n, p in shares if p is not None and p >= 100]
    if over:
        text += f"; {plural(len(over), 'department is', 'departments are')} over budget"
    elif shares:
        name, top = max(shares, key=lambda kv: (kv[1], kv[0]))
        text += f"; {name} has used the most at {top:.0f}%"
    return text + "."
