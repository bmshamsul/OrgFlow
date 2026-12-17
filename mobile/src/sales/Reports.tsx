/** Sales reports (RPT-08, RPT-09): quotations, invoices, receivables by age and sales. Currencies
 * are kept apart, never added. Each report can be shared as CSV through the system share sheet. */
import { salesReportExport } from "@orgflow/api-client";
import { FileBarChart } from "lucide-react-native";
import { useState } from "react";
import { Share } from "react-native";

import { call, errorText, useLoad } from "../admin/api";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  SkeletonRows,
  Txt,
} from "../ui";
import { useSession } from "../SessionContext";
import { salesAccess } from "./access";
import { loadAgingReport, loadInvoiceReport, loadQuotationReport, loadSalesReport } from "./api";
import { AGING_BUCKETS, money, todayInZone } from "./model";

type Kind = "quotations" | "invoices" | "aging" | "sales";

const GROUPS: Record<Kind, readonly string[]> = {
  quotations: ["status", "owner", "month"],
  invoices: ["status", "customer", "owner", "month"],
  aging: [],
  sales: ["month", "item"],
};

type Range = { from: string; to: string; group: string };

function Amount({ children, testID }: { children: string; testID?: string }) {
  return (
    <Txt variant="body" testID={testID}>
      {children}
    </Txt>
  );
}

function QuotationsReport({ from, to, group }: Range) {
  const report = useLoad(() => loadQuotationReport(from, to, group), `q|${from}|${to}|${group}`);
  const data = report.data;
  if (report.loading) return <SkeletonRows count={3} />;
  if (report.failed || !data) return <ErrorText>{t("loadFailed")}</ErrorText>;
  if (data.rows.length === 0)
    return <EmptyState icon={FileBarChart} title={t("salReportEmpty")} testID="report-empty" />;
  return (
    <>
      <SectionCard padded={false} testID="report-quotation-summary">
        <ListGroup>
          <ListRow title={t("salQuotationsSent")} value={String(data.summary.sent)} />
          <ListRow
            title={t("salRateAcceptance")}
            value={`${data.summary.acceptance_rate}%`}
            testID="rate-acceptance"
          />
          <ListRow
            title={t("salRateConversion")}
            value={`${data.summary.conversion_rate}%`}
            testID="rate-conversion"
          />
        </ListGroup>
      </SectionCard>
      <SectionCard padded={false} testID="report-quotations">
        <ListGroup>
          {data.rows.map((row) => (
            <ListRow
              key={`${row.key}-${row.currency}`}
              title={row.label}
              subtitle={`${money(row.total, row.currency)} · ${t("salCountText", { count: row.count })}`}
              chevron={false}
              testID={`report-row-${row.key}-${row.currency}`}
            />
          ))}
          {data.totals.map((row) => (
            <ListRow
              key={row.currency}
              title={`${t("salTotal")} ${row.currency}`}
              value={money(row.total, row.currency)}
              chevron={false}
              testID={`report-total-${row.currency}`}
            />
          ))}
        </ListGroup>
      </SectionCard>
    </>
  );
}

function InvoicesReport({ from, to, group }: Range) {
  const report = useLoad(() => loadInvoiceReport(from, to, group), `i|${from}|${to}|${group}`);
  const data = report.data;
  if (report.loading) return <SkeletonRows count={3} />;
  if (report.failed || !data) return <ErrorText>{t("loadFailed")}</ErrorText>;
  if (data.rows.length === 0)
    return <EmptyState icon={FileBarChart} title={t("salReportEmpty")} testID="report-empty" />;
  return (
    <SectionCard padded={false} testID="report-invoices">
      <ListGroup>
        {data.rows.map((row) => (
          <ListRow
            key={`${row.key}-${row.currency}`}
            title={row.label}
            subtitle={[
              money(row.total, row.currency),
              t("salRowPaid", { paid: money(row.paid, row.currency) }),
              t("salRowBalance", { balance: money(row.balance, row.currency) }),
            ].join(" · ")}
            chevron={false}
            testID={`report-row-${row.key}-${row.currency}`}
          />
        ))}
        {data.totals.map((row) => (
          <ListRow
            key={row.currency}
            title={`${t("salTotal")} ${row.currency}`}
            subtitle={[
              t("salRowPaid", { paid: money(row.paid, row.currency) }),
              t("salRowBalance", { balance: money(row.balance, row.currency) }),
              t("salRowOverdue", { overdue: money(row.overdue, row.currency) }),
            ].join(" · ")}
            trailing={<Amount>{money(row.total, row.currency)}</Amount>}
            chevron={false}
            testID={`report-total-${row.currency}`}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}

function AgingReport() {
  const report = useLoad(() => loadAgingReport(), "aging");
  const data = report.data;
  if (report.loading) return <SkeletonRows count={3} />;
  if (report.failed || !data) return <ErrorText>{t("loadFailed")}</ErrorText>;
  if (data.customers.length === 0)
    return <EmptyState icon={FileBarChart} title={t("salReportEmpty")} testID="report-empty" />;
  return (
    <>
      <Txt variant="secondary" tone="muted">
        {t("salAsOf", { date: longDay(data.as_of) ?? data.as_of })}
      </Txt>
      <SectionCard padded={false} testID="report-aging">
        <ListGroup>
          {data.customers.map((row) => (
            <ListRow
              key={`${row.party.id}-${row.currency}`}
              title={row.party.name}
              subtitle={AGING_BUCKETS.filter((b) => Number(row[b]) > 0)
                .map((b) => `${t(`salBucket.${b}` as MessageKey)} ${money(row[b], row.currency)}`)
                .join(" · ")}
              trailing={<Amount>{money(row.total, row.currency)}</Amount>}
              chevron={false}
              testID={`aging-row-${row.party.id}-${row.currency}`}
            />
          ))}
          {data.totals.map((row) => (
            <ListRow
              key={row.currency}
              title={`${t("salTotal")} ${row.currency}`}
              subtitle={AGING_BUCKETS.map(
                (b) => `${t(`salBucket.${b}` as MessageKey)} ${money(row[b], row.currency)}`,
              ).join(" · ")}
              trailing={<Amount>{money(row.total, row.currency)}</Amount>}
              chevron={false}
              testID={`aging-total-${row.currency}`}
            />
          ))}
        </ListGroup>
      </SectionCard>
    </>
  );
}

function SalesByReport({ from, to, group }: Range) {
  const report = useLoad(() => loadSalesReport(from, to, group), `s|${from}|${to}|${group}`);
  const data = report.data;
  if (report.loading) return <SkeletonRows count={3} />;
  if (report.failed || !data) return <ErrorText>{t("loadFailed")}</ErrorText>;
  if (data.rows.length === 0)
    return <EmptyState icon={FileBarChart} title={t("salReportEmpty")} testID="report-empty" />;
  return (
    <SectionCard padded={false} testID="report-sales">
      <ListGroup>
        {data.rows.map((row) => (
          <ListRow
            key={`${row.key}-${row.currency}`}
            title={row.label}
            subtitle={t("salCountText", { count: row.invoices })}
            trailing={<Amount>{money(row.total, row.currency)}</Amount>}
            chevron={false}
            testID={`report-row-${row.key}-${row.currency}`}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}

export function Reports() {
  const { me } = useSession();
  const access = salesAccess(me);
  const kinds: Kind[] = [
    ...(access.quotationsOn ? (["quotations"] as const) : []),
    ...(access.invoicesOn ? (["invoices", "aging", "sales"] as const) : []),
  ];
  const year = Number(todayInZone(me?.organization?.timezone).slice(0, 4));
  const [kind, setKind] = useState<Kind>(kinds[0] ?? "quotations");
  const [groups, setGroups] = useState<Record<Kind, string>>({
    quotations: "status",
    invoices: "status",
    aging: "",
    sales: "month",
  });
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [pickKind, setPickKind] = useState(false);
  const [pickGroup, setPickGroup] = useState(false);
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const group = groups[kind];
  const range = { from, to, group };

  async function share() {
    setError("");
    setSharing(true);
    const query: Record<string, string> = { report: kind };
    if (kind !== "aging") Object.assign(query, { from, to, group });
    const result = await call(salesReportExport({ query: query as never }));
    setSharing(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    await Share.share({
      message: result.data as unknown as string,
      title: `sales-${kind}-${new Date().toISOString().slice(0, 10)}.csv`,
    });
  }

  return (
    <Screen testID="sales-reports">
      <PickerField
        label={t("salReportKind")}
        value={t(`salReport.${kind}` as MessageKey)}
        onPress={() => setPickKind(true)}
        testID="report-kind"
      />
      <Picker
        visible={pickKind}
        title={t("salReportKind")}
        options={kinds.map((key) => ({ key, label: t(`salReport.${key}` as MessageKey) }))}
        selected={kind}
        onClose={() => setPickKind(false)}
        onSelect={(key) => {
          setPickKind(false);
          if (key) setKind(key as Kind);
        }}
        testID="report-kind-picker"
      />
      {kind !== "aging" ? (
        <>
          <PickerField
            label={t("salGroupBy")}
            value={t(`salGroup.${group}` as MessageKey)}
            onPress={() => setPickGroup(true)}
            testID="report-group"
          />
          <Picker
            visible={pickGroup}
            title={t("salGroupBy")}
            options={GROUPS[kind].map((key) => ({
              key,
              label: t(`salGroup.${key}` as MessageKey),
            }))}
            selected={group}
            onClose={() => setPickGroup(false)}
            onSelect={(key) => {
              setPickGroup(false);
              if (key) setGroups((all) => ({ ...all, [kind]: key }));
            }}
            testID="report-group-picker"
          />
          <DateField label={t("salFrom")} value={from} onChange={setFrom} testID="report-from" />
          <DateField label={t("salTo")} value={to} onChange={setTo} testID="report-to" />
        </>
      ) : null}
      {kind === "quotations" ? <QuotationsReport {...range} /> : null}
      {kind === "invoices" ? <InvoicesReport {...range} /> : null}
      {kind === "aging" ? <AgingReport /> : null}
      {kind === "sales" ? <SalesByReport {...range} /> : null}
      {error ? <ErrorText testID="report-error">{error}</ErrorText> : null}
      <Button
        label={t("salShareCsv")}
        kind="outlined"
        busy={sharing}
        onPress={() => void share()}
        testID="report-share"
      />
      <Txt variant="secondary" tone="muted">
        {t("salReportScope")}
      </Txt>
    </Screen>
  );
}
