import { financeExpensesMyList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { call } from "../api";
import { ClaimStatus } from "./FinanceBits";
import { SectionCard } from "./ui";
import { as, useFinanceOn, useMoney, type Claim, type Page } from "../financeData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";

const OPEN = ["submitted", "approved"];

function OpenClaims() {
  const money = useMoney();
  const list = useQuery({
    queryKey: ["finance", "expenses", "mine", "home-open"],
    queryFn: async () => {
      // Waiting and approved-but-unpaid claims are the ones still open.
      const found = await Promise.all(
        OPEN.map((status) =>
          call(financeExpensesMyList({ query: { status, page: 1, page_size: 5 } })).then((r) =>
            as<Page<Claim>>(r),
          ),
        ),
      );
      return {
        count: found.reduce((n, p) => n + p.count, 0),
        rows: found.flatMap((p) => p.results),
      };
    },
    retry: false,
  });
  // The card exists only while something is open; an empty card on Home is noise.
  if (!list.data || list.data.count === 0) return null;
  return (
    <SectionCard title={t("homeClaimsOpen")}>
      <ul className="list">
        {list.data.rows.slice(0, 5).map((c) => (
          <li key={c.id}>
            <Link to={`/finance/expenses/${c.id}`}>
              {c.number} · {c.title} · {money(c.total, c.currency)}
            </Link>
            <ClaimStatus status={c.status} />
          </li>
        ))}
      </ul>
      <p className="card-footnote">
        <Link to="/finance/expenses">{t("homeClaimsAll")}</Link>
      </p>
    </SectionCard>
  );
}

/** Home card of Phase 5: the person's claims that are still open. */
export function FinanceHomeCards() {
  const { me } = useSession();
  const on = useFinanceOn("expenses") && can(me, "finance.expense.create");
  if (!on) return null;
  return (
    <div className="grid-2 work-home">
      <OpenClaims />
    </div>
  );
}
