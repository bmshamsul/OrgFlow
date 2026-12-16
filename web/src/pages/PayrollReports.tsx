import { useOrgZone } from "../attendanceData";
import {
  payrollReportComponents,
  payrollReportMonthOverMonth,
  payrollReportRunSummary,
  payrollRunsList,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Download, FileBarChart } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
import { downloadFrom } from "../components/LeaveBits";
import { Figure } from "../components/PayrollBits";
import { Tabs } from "../components/Tabs";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  SectionCard,
  Segmented,
  SelectField,
  TableWrap,
} from "../components/ui";
import {
  as,
  formatMoney,
  kindLabel,
  monthName,
  recentMonths,
  usePayrollOn,
  type PayRun,
} from "../payrollData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

type Totals = { employees: number; gross: string; deductions: string; net: string };
type SummaryReport = {
  month: string;
  currency: string;
  group: string;
  rows: ({ group: { id: string; name: string } | null } & Totals)[];
  totals: Totals;
};
type ComponentReport = {
  month: string;
  currency: string;
  rows: { code: string; name: string; kind: string; employees: number; total: string }[];
};
type TrendReport = {
  rows: (Totals & {
    month: string;
    status: string;
    net_change: string | null;
    net_change_percent: string | null;
  })[];
};

function useDownload() {
  const [failed, setFailed] = useState(false);
  const run = (path: string, name: string) => {
    setFailed(false);
    downloadFrom(path, name).catch(() => setFailed(true));
  };
  return { failed, run };
}

function RunReports({ run, currency }: { run: string; currency: string }) {
  const [group, setGroup] = useState("department");
  const { failed, run: download } = useDownload();
  const summary = useQuery({
    queryKey: ["payroll", "report", "summary", run, group],
    queryFn: () =>
      call(payrollReportRunSummary({ query: { run, group } })).then((r) => as<SummaryReport>(r)),
    retry: false,
  });
  const components = useQuery({
    queryKey: ["payroll", "report", "components", run],
    queryFn: () =>
      call(payrollReportComponents({ query: { run } })).then((r) => as<ComponentReport>(r)),
    retry: false,
  });
  const csv = (report: string, extra = "") =>
    download(
      `/api/v1/payroll/reports/export?report=${report}&run=${run}${extra}`,
      `payroll-${report}.csv`,
    );
  return (
    <>
      {failed ? <ErrorBanner error={new Error("download")} /> : null}
      <SectionCard
        title={t("payReportSummary")}
        flush
        actions={
          <Button icon={Download} onClick={() => csv("run-summary", `&group=${group}`)}>
            {t("payDownloadCsvOf", { name: t("payReportSummary") })}
          </Button>
        }
      >
        <div className="toolbar toolbar-fields">
          <Segmented
            label={t("payGroupBy")}
            name="pay-report-group"
            value={group}
            onChange={setGroup}
            options={[
              { value: "department", label: t("department") },
              { value: "branch", label: t("branch") },
            ]}
          />
        </div>
        <ErrorBanner error={summary.error} />
        {summary.isPending ? (
          <Loading />
        ) : (
          <>
            <div className="stat-row pay-stat-row">
              <Figure label={t("payPeople")} value={summary.data?.totals.employees ?? 0} />
              <Figure
                label={t("payGross")}
                value={formatMoney(summary.data?.totals.gross, currency)}
              />
              <Figure
                label={t("payDeductions")}
                value={formatMoney(summary.data?.totals.deductions, currency)}
              />
              <Figure label={t("payNet")} value={formatMoney(summary.data?.totals.net, currency)} />
            </div>
            <TableWrap label={t("payReportSummary")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{group === "branch" ? t("branch") : t("department")}</th>
                    <th scope="col" className="cell-num">
                      {t("payPeople")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payGross")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payDeductions")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payNet")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(summary.data?.rows ?? []).map((row, index) => (
                    <tr key={row.group?.id ?? `none-${index}`}>
                      <td>{row.group?.name ?? t("payNoGroup")}</td>
                      <td className="cell-num">{row.employees}</td>
                      <td className="cell-num">{formatMoney(row.gross, currency)}</td>
                      <td className="cell-num">{formatMoney(row.deductions, currency)}</td>
                      <td className="cell-num">{formatMoney(row.net, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </>
        )}
      </SectionCard>
      <SectionCard
        title={t("payReportComponents")}
        flush
        actions={
          <Button icon={Download} onClick={() => csv("components")}>
            {t("payDownloadCsvOf", { name: t("payReportComponents") })}
          </Button>
        }
      >
        <ErrorBanner error={components.error} />
        {components.isPending ? (
          <Loading />
        ) : (
          <TableWrap label={t("payReportComponents")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("payItem")}</th>
                  <th scope="col">{t("payKind")}</th>
                  <th scope="col" className="cell-num">
                    {t("payPeople")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("total")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {(components.data?.rows ?? []).map((row) => (
                  <tr key={`${row.code}-${row.kind}`}>
                    <td>{row.name}</td>
                    <td>{kindLabel(row.kind)}</td>
                    <td className="cell-num">{row.employees}</td>
                    <td className="cell-num">{formatMoney(row.total, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
    </>
  );
}

function Trend({ currency }: { currency: string }) {
  const zone = useOrgZone();
  const months = recentMonths(24, zone);
  const [from, setFrom] = useState(months[Math.min(5, months.length - 1)]?.value ?? "");
  const [to, setTo] = useState(months[0]?.value ?? "");
  const { failed, run: download } = useDownload();
  const trend = useQuery({
    queryKey: ["payroll", "report", "trend", from, to],
    queryFn: () =>
      call(payrollReportMonthOverMonth({ query: { from, to } })).then((r) => as<TrendReport>(r)),
    retry: false,
  });
  const rows = trend.data?.rows ?? [];
  return (
    <SectionCard
      title={t("payReportTrend")}
      flush
      actions={
        <Button
          icon={Download}
          onClick={() =>
            download(
              `/api/v1/payroll/reports/export?report=month-over-month&from=${from}&to=${to}`,
              "payroll-month-over-month.csv",
            )
          }
        >
          {t("payDownloadCsvOf", { name: t("payReportTrend") })}
        </Button>
      }
    >
      {failed ? <ErrorBanner error={new Error("download")} /> : null}
      <div className="toolbar toolbar-fields">
        <SelectField
          label={t("payFromMonth")}
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          options={months}
        />
        <SelectField
          label={t("payToMonth")}
          value={to}
          onChange={(event) => setTo(event.target.value)}
          options={months}
        />
      </div>
      <ErrorBanner error={trend.error} />
      {trend.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("payNoTrend")} />
      ) : (
        <TableWrap label={t("payReportTrend")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("payMonth")}</th>
                <th scope="col" className="cell-num">
                  {t("payPeople")}
                </th>
                <th scope="col" className="cell-num">
                  {t("payGross")}
                </th>
                <th scope="col" className="cell-num">
                  {t("payNet")}
                </th>
                <th scope="col" className="cell-num">
                  {t("payChange")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.month}>
                  <td>{monthName(row.month)}</td>
                  <td className="cell-num">{row.employees}</td>
                  <td className="cell-num">{formatMoney(row.gross, currency)}</td>
                  <td className="cell-num">{formatMoney(row.net, currency)}</td>
                  <td className="cell-num">
                    {row.net_change === null
                      ? "—"
                      : `${formatMoney(row.net_change, currency)}${
                          row.net_change_percent === null
                            ? ""
                            : ` (${Number(row.net_change_percent)}%)`
                        }`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </SectionCard>
  );
}

export function PayrollReports() {
  const { me } = useSession();
  const on = usePayrollOn("reports");
  const [picked, setRun] = useState("");
  const [tab, setTab] = useState("run");
  const mayReport = can(me, "payroll.report.view");
  const runs = useQuery({
    enabled: on && mayReport,
    queryKey: ["payroll", "runs", "report-choice"],
    queryFn: () =>
      call(payrollRunsList({ query: { page: 1, page_size: 36 } })).then((r) =>
        as<{ results: PayRun[] }>(r),
      ),
    retry: false,
  });
  const usable = (runs.data?.results ?? []).filter(
    (r) => r.status === "calculated" || r.status === "finalized",
  );
  const run = picked || usable[0]?.id || "";
  if (!on || !mayReport) return <NotFound />;
  const chosen = usable.find((r) => r.id === run);
  const currency = chosen?.currency ?? me?.organization?.base_currency ?? "";
  return (
    <Page title={t("payReportsTitle")} description={t("payReportsDescription")}>
      <Tabs
        label={t("payReportsTitle")}
        active={tab}
        onChange={setTab}
        tabs={[
          {
            key: "run",
            label: t("payReportOfRun"),
            panel: (
              <div className="tab-stack">
                <ErrorBanner error={runs.error} />
                {runs.isPending ? (
                  <Loading />
                ) : usable.length === 0 ? (
                  <EmptyState
                    icon={FileBarChart}
                    title={t("payNoReportRuns")}
                    body={t("payNoReportRunsBody")}
                  />
                ) : (
                  <>
                    <SelectField
                      label={t("payRun")}
                      value={run}
                      onChange={(event) => setRun(event.target.value)}
                      options={usable.map((r) => ({
                        value: r.id,
                        label: `${monthName(r.month)} (${
                          r.status === "finalized"
                            ? t("payRunStatus.finalized")
                            : t("payRunStatus.calculated")
                        })`,
                      }))}
                    />
                    {chosen && chosen.status !== "finalized" ? (
                      <Notice>{t("payReportNotFinal")}</Notice>
                    ) : null}
                    {run ? <RunReports run={run} currency={currency} /> : null}
                  </>
                )}
              </div>
            ),
          },
          { key: "trend", label: t("payReportTrend"), panel: <Trend currency={currency} /> },
        ]}
      />
    </Page>
  );
}
