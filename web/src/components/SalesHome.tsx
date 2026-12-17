import { salesInvoicesList, salesQuotationsList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { call } from "../api";
import { InvoiceStatus, QuotationStatus } from "./SalesBits";
import { SectionCard } from "./ui";
import {
  as,
  mayInvoices,
  mayQuotations,
  useMoney,
  type Invoice,
  type Page,
  type Quotation,
} from "../salesData";
import { useSession } from "../session";
import { t } from "../strings";

function OverdueInvoices() {
  const money = useMoney();
  const list = useQuery({
    queryKey: ["sales", "invoices", "home-overdue"],
    queryFn: () =>
      call(salesInvoicesList({ query: { status: "overdue", page: 1, page_size: 5 } })).then((r) =>
        as<Page<Invoice>>(r),
      ),
    retry: false,
  });
  // The card exists only while something is overdue; an empty card on Home is noise.
  if (!list.data || list.data.count === 0) return null;
  return (
    <SectionCard title={t("homeInvoicesOverdue")}>
      <ul className="list">
        {list.data.results.map((i) => (
          <li key={i.id}>
            <Link to={`/sales/invoices/${i.id}`}>
              {i.number} · {i.party.name} · {money(i.balance, i.currency)}
            </Link>
            <InvoiceStatus status={i.status} daysOverdue={i.days_overdue} />
          </li>
        ))}
      </ul>
      <p className="card-footnote">
        <Link to="/sales/invoices">{t("homeInvoicesAll", { count: list.data.count })}</Link>
      </p>
    </SectionCard>
  );
}

function OpenQuotations() {
  const money = useMoney();
  const list = useQuery({
    queryKey: ["sales", "quotations", "home-open"],
    queryFn: () =>
      call(salesQuotationsList({ query: { status: "sent", page: 1, page_size: 5 } })).then((r) =>
        as<Page<Quotation>>(r),
      ),
    retry: false,
  });
  if (!list.data || list.data.count === 0) return null;
  return (
    <SectionCard title={t("homeQuotationsOpen")}>
      <ul className="list">
        {list.data.results.map((q) => (
          <li key={q.id}>
            <Link to={`/sales/quotations/${q.id}`}>
              {q.number} · {q.party.name} · {money(q.total, q.currency)}
            </Link>
            <QuotationStatus status={q.status} />
          </li>
        ))}
      </ul>
      <p className="card-footnote">
        <Link to="/sales/quotations">{t("homeQuotationsAll", { count: list.data.count })}</Link>
      </p>
    </SectionCard>
  );
}

/** Home cards of Phase 6: invoices that are late and quotations waiting for an answer. */
export function SalesHomeCards() {
  const { me } = useSession();
  const invoices = mayInvoices(me);
  const quotations = mayQuotations(me);
  if (!invoices && !quotations) return null;
  return (
    <div className="grid-2 work-home">
      {invoices ? <OverdueInvoices /> : null}
      {quotations ? <OpenQuotations /> : null}
    </div>
  );
}
