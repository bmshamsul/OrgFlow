import {
  salesReportAging,
  salesReportInvoices,
  salesReportQuotations,
  salesReportSales,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { FileBarChart } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { Figure } from "../components/SalesBits";
import { Tabs } from "../components/Tabs";
import {
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
} from "../components/ui";
import { CsvButton } from "../components/WorkBits";
import { formatDate } from "../format";
import {
  AGING_BUCKETS,
  as,
  mayReports,
  salesOn,
  useMoney,
  useToday,
  type AgingReport,
  type InvoiceReport,
  type QuotationReport,
  type SalesReport,
} from "../salesData";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

function Empty() {
  return (
    <EmptyState icon={FileBarChart} title={t("salReportEmpty")} body={t("salReportEmptyBody")} />
  );
}

/** From and to dates (the issue date of the documents), the year so far by default. */
function useRange() {
  const year = useToday().slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const fields = (
    <>
      <TextField
        label={t("salFrom")}
        type="date"
        value={from}
        onChange={(e) => setFrom(e.target.value)}
      />
      <TextField
        label={t("salTo")}
        type="date"
        value={to}
        onChange={(e) => setTo(e.target.value)}
      />
    </>
  );
  return { from, to, fields };
}

const exportPath = (report: string, params: Record<string, string>) =>
  `/api/v1/sales/reports/export?${new URLSearchParams({ report, ...params })}`;

function QuotationsReport() {
  const money = useMoney();
  const { from, to, fields } = useRange();
  const [group, setGroup] = useState("status");
  const report = useQuery({
    queryKey: ["sales", "report", "quotations", { from, to, group }],
    queryFn: () =>
      call(salesReportQuotations({ query: { from, to, group } })).then((r) =>
        as<QuotationReport>(r),
      ),
    retry: false,
  });
  const data = report.data;
  return (
    <>
      <div className="fin-filters">
        {fields}
        <SelectField
          label={t("salGroupBy")}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          options={["status", "owner", "month"].map((g) => ({
            value: g,
            label: t(`salGroup.${g}` as MessageKey),
          }))}
        />
        <CsvButton
          label={t("salCsv")}
          name={t("salCsvName", { report: "quotations" })}
          path={exportPath("quotations", { from, to, group })}
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : !data || data.rows.length === 0 ? (
        <Empty />
      ) : (
        <>
          <div className="fin-stat-row">
            <Figure label={t("salRateAcceptance")}>{data.summary.acceptance_rate}%</Figure>
            <Figure label={t("salRateConversion")}>{data.summary.conversion_rate}%</Figure>
            <Figure label={t("salQuotationsSent")}>{data.summary.sent}</Figure>
            <Figure label={t("salQuotationsConverted")}>{data.summary.converted}</Figure>
          </div>
          <TableWrap label={t("salReportQuotations")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t(`salGroup.${group}` as MessageKey)}</th>
                  <th scope="col">{t("salCurrency")}</th>
                  <th scope="col" className="cell-num">
                    {t("salCount")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("salTotal")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={`${r.key}-${r.currency}`}>
                    <th scope="row">
                      {group === "status" ? t(`salQStatus.${r.key}` as MessageKey) : r.label}
                    </th>
                    <td>{r.currency}</td>
                    <td className="cell-num">{r.count}</td>
                    <td className="cell-num">{money(r.total, r.currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {data.totals.map((r) => (
                  <tr key={r.currency}>
                    <th scope="row">{t("salTotalRow")}</th>
                    <td>{r.currency}</td>
                    <td className="cell-num">{r.count}</td>
                    <td className="cell-num">{money(r.total, r.currency)}</td>
                  </tr>
                ))}
              </tfoot>
            </table>
          </TableWrap>
        </>
      )}
    </>
  );
}

function InvoicesReport() {
  const money = useMoney();
  const { from, to, fields } = useRange();
  const [group, setGroup] = useState("status");
  const report = useQuery({
    queryKey: ["sales", "report", "invoices", { from, to, group }],
    queryFn: () =>
      call(salesReportInvoices({ query: { from, to, group } })).then((r) => as<InvoiceReport>(r)),
    retry: false,
  });
  const data = report.data;
  return (
    <>
      <div className="fin-filters">
        {fields}
        <SelectField
          label={t("salGroupBy")}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          options={["status", "customer", "owner", "month"].map((g) => ({
            value: g,
            label: t(`salGroup.${g}` as MessageKey),
          }))}
        />
        <CsvButton
          label={t("salCsv")}
          name={t("salCsvName", { report: "invoices" })}
          path={exportPath("invoices", { from, to, group })}
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : !data || data.rows.length === 0 ? (
        <Empty />
      ) : (
        <TableWrap label={t("salReportInvoices")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t(`salGroup.${group}` as MessageKey)}</th>
                <th scope="col">{t("salCurrency")}</th>
                <th scope="col" className="cell-num">
                  {t("salCount")}
                </th>
                <th scope="col" className="cell-num">
                  {t("salTotal")}
                </th>
                <th scope="col" className="cell-num">
                  {t("salPaid")}
                </th>
                <th scope="col" className="cell-num">
                  {t("salBalance")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.key}-${r.currency}`}>
                  <th scope="row">
                    {group === "status" ? t(`salIStatus.${r.key}` as MessageKey) : r.label}
                  </th>
                  <td>{r.currency}</td>
                  <td className="cell-num">{r.count}</td>
                  <td className="cell-num">{money(r.total, r.currency)}</td>
                  <td className="cell-num">{money(r.paid, r.currency)}</td>
                  <td className="cell-num">{money(r.balance, r.currency)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              {data.totals.map((r) => (
                <tr key={r.currency}>
                  <th scope="row">{t("salTotalRow")}</th>
                  <td>{r.currency}</td>
                  <td className="cell-num">{r.count}</td>
                  <td className="cell-num">{money(r.total, r.currency)}</td>
                  <td className="cell-num">{money(r.paid, r.currency)}</td>
                  <td className="cell-num">{money(r.balance, r.currency)}</td>
                </tr>
              ))}
            </tfoot>
          </table>
        </TableWrap>
      )}
    </>
  );
}

function AgingTab() {
  const money = useMoney();
  const report = useQuery({
    queryKey: ["sales", "report", "aging"],
    queryFn: () => call(salesReportAging({ query: {} })).then((r) => as<AgingReport>(r)),
    retry: false,
  });
  const data = report.data;
  return (
    <>
      <div className="fin-filters">
        <CsvButton
          label={t("salCsv")}
          name={t("salCsvName", { report: "aging" })}
          path={exportPath("aging", {})}
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : !data || data.customers.length === 0 ? (
        <Empty />
      ) : (
        <>
          <p className="muted">{t("salAsOf", { date: formatDate(data.as_of) })}</p>
          <TableWrap label={t("salReportAging")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("salCustomer")}</th>
                  <th scope="col">{t("salCurrency")}</th>
                  {AGING_BUCKETS.map((b) => (
                    <th key={b} scope="col" className="cell-num">
                      {t(`salBucket.${b}` as MessageKey)}
                    </th>
                  ))}
                  <th scope="col" className="cell-num">
                    {t("salTotal")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.customers.map((c) => (
                  <tr key={`${c.party.id}-${c.currency}`}>
                    <th scope="row">
                      <Link to={`/sales/customers/${c.party.id}`}>{c.party.name}</Link>
                    </th>
                    <td>{c.currency}</td>
                    {AGING_BUCKETS.map((b) => (
                      <td key={b} className="cell-num">
                        {Number(c[b]) ? money(c[b], c.currency) : ""}
                      </td>
                    ))}
                    <td className="cell-num">{money(c.total, c.currency)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                {data.totals.map((c) => (
                  <tr key={c.currency}>
                    <th scope="row">{t("salTotalRow")}</th>
                    <td>{c.currency}</td>
                    {AGING_BUCKETS.map((b) => (
                      <td key={b} className="cell-num">
                        {money(c[b], c.currency)}
                      </td>
                    ))}
                    <td className="cell-num">{money(c.total, c.currency)}</td>
                  </tr>
                ))}
              </tfoot>
            </table>
          </TableWrap>
        </>
      )}
    </>
  );
}

function SalesTab() {
  const money = useMoney();
  const { from, to, fields } = useRange();
  const [group, setGroup] = useState("month");
  const report = useQuery({
    queryKey: ["sales", "report", "sales", { from, to, group }],
    queryFn: () =>
      call(salesReportSales({ query: { from, to, group } })).then((r) => as<SalesReport>(r)),
    retry: false,
  });
  const rows = report.data?.rows ?? [];
  return (
    <>
      <div className="fin-filters">
        {fields}
        <SelectField
          label={t("salGroupBy")}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          options={["month", "item"].map((g) => ({
            value: g,
            label: t(`salGroup.${g}` as MessageKey),
          }))}
        />
        <CsvButton
          label={t("salCsv")}
          name={t("salCsvName", { report: "sales" })}
          path={exportPath("sales", { from, to, group })}
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty />
      ) : (
        <TableWrap label={t("salReportSales")}>
          <table className="data-table">
            <thead>
              {group === "month" ? (
                <tr>
                  <th scope="col">{t("salGroup.month")}</th>
                  <th scope="col">{t("salCurrency")}</th>
                  <th scope="col" className="cell-num">
                    {t("salInvoices")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("salSubtotal")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("salDiscount")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("salTax")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("salTotal")}
                  </th>
                </tr>
              ) : (
                <tr>
                  <th scope="col">{t("salGroup.item")}</th>
                  <th scope="col">{t("salCurrency")}</th>
                  <th scope="col" className="cell-num">
                    {t("salLineQuantity")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("salAmountBeforeTax")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("salTotal")}
                  </th>
                </tr>
              )}
            </thead>
            <tbody>
              {rows.map((r) =>
                group === "month" ? (
                  <tr key={`${r.key}-${r.currency}`}>
                    <th scope="row">{r.label}</th>
                    <td>{r.currency}</td>
                    <td className="cell-num">{r.invoices}</td>
                    <td className="cell-num">{money(r.subtotal, r.currency)}</td>
                    <td className="cell-num">{money(r.discount, r.currency)}</td>
                    <td className="cell-num">{money(r.tax, r.currency)}</td>
                    <td className="cell-num">{money(r.total, r.currency)}</td>
                  </tr>
                ) : (
                  <tr key={`${r.key}-${r.currency}`}>
                    <th scope="row">
                      {r.label}
                      {r.code ? <span className="fin-sub">{r.code}</span> : null}
                    </th>
                    <td>{r.currency}</td>
                    <td className="cell-num">{Number(r.quantity)}</td>
                    <td className="cell-num">{money(r.amount, r.currency)}</td>
                    <td className="cell-num">{money(r.total, r.currency)}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </TableWrap>
      )}
    </>
  );
}

/** Sales reports (``sales.report.view``): quotations, invoices, receivables, sales. */
export function SalesReports() {
  const { me } = useSession();
  const [tab, setTab] = useState("quotations");
  if (!mayReports(me)) return <NotFound />;
  const tabs = [
    ...(salesOn(me, "quotations")
      ? [{ key: "quotations", label: t("salReportQuotations"), panel: <QuotationsReport /> }]
      : []),
    ...(salesOn(me, "invoices")
      ? [
          { key: "invoices", label: t("salReportInvoices"), panel: <InvoicesReport /> },
          { key: "aging", label: t("salReportAging"), panel: <AgingTab /> },
          { key: "sales", label: t("salReportSales"), panel: <SalesTab /> },
        ]
      : []),
  ];
  return (
    <Page title={t("salReports")} description={t("salReportsDescription")}>
      <SectionCard flush>
        <Tabs label={t("salReportTabs")} tabs={tabs} active={tab} onChange={setTab} />
      </SectionCard>
    </Page>
  );
}
