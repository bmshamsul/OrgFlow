import { useQueryPage } from "../queryState";
import {
  financeReportAdvances,
  financeReportBudgets,
  financeReportExpenses,
  financeReportUnpaid,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { FileBarChart } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { BudgetState, UsageBar } from "../components/FinanceBits";
import { Tabs } from "../components/Tabs";
import {
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
} from "../components/ui";
import { CsvButton } from "../components/WorkBits";
import { useDepartments } from "../data";
import { formatDate } from "../format";
import {
  as,
  useFinanceOn,
  useMoney,
  useToday,
  type BudgetReport,
  type ExpenseReport,
  type OutstandingRow,
  type Page as PageOf,
  type UnpaidRow,
} from "../financeData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const GROUPS = ["category", "department", "branch", "employee", "month"] as const;
const PAGE_SIZE = 25;

function Empty() {
  return (
    <EmptyState icon={FileBarChart} title={t("finReportEmpty")} body={t("finReportEmptyBody")} />
  );
}

function ExpensesReport() {
  const money = useMoney();
  const today = useToday();
  const year = today.slice(0, 4);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [group, setGroup] = useState("category");
  const [basis, setBasis] = useState("approved");
  const query = { from, to, group, basis };
  const report = useQuery({
    queryKey: ["finance", "report", "expenses", query],
    queryFn: () => call(financeReportExpenses({ query })).then((r) => as<ExpenseReport>(r)),
    retry: false,
  });
  const data = report.data;
  return (
    <>
      <div className="fin-filters">
        <TextField
          label={t("finFrom")}
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
        <TextField
          label={t("finTo")}
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <SelectField
          label={t("finGroupBy")}
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          options={GROUPS.map((g) => ({ value: g, label: t(`finGroup.${g}` as MessageKey) }))}
        />
        <SelectField
          label={t("finBasis")}
          value={basis}
          onChange={(e) => setBasis(e.target.value)}
          options={[
            { value: "approved", label: t("finBasisApproved") },
            { value: "all", label: t("finBasisAll") },
          ]}
        />
        <CsvButton
          label={t("finCsv")}
          name={t("finCsvName", { report: "expenses" })}
          path={`/api/v1/finance/reports/export?${new URLSearchParams({ report: "expenses", ...query })}`}
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : !data || data.rows.length === 0 ? (
        <Empty />
      ) : (
        <TableWrap label={t("finReportExpenses")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t(`finGroup.${group}` as MessageKey)}</th>
                <th scope="col" className="cell-num">
                  {t("finRowClaims")}
                </th>
                <th scope="col" className="cell-num">
                  {t("finRowItems")}
                </th>
                <th scope="col" className="cell-num">
                  {t("finRowOver")}
                </th>
                <th scope="col" className="cell-num">
                  {t("finRowAmount")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row">{r.label}</th>
                  <td className="cell-num">{r.claims}</td>
                  <td className="cell-num">{r.items}</td>
                  <td className="cell-num">{r.over_budget_claims}</td>
                  <td className="cell-num">{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="fin-report-total">
                <th scope="row">{t("finTotalLine")}</th>
                <td className="cell-num">{data.total_claims}</td>
                <td className="cell-num">{data.total_items}</td>
                <td />
                <td className="cell-num">{money(data.total_amount)}</td>
              </tr>
            </tfoot>
          </table>
        </TableWrap>
      )}
    </>
  );
}

function UnpaidReport() {
  const money = useMoney();
  const [page, setPage] = useQueryPage();
  const report = useQuery({
    queryKey: ["finance", "report", "unpaid", { page }],
    queryFn: () =>
      call(financeReportUnpaid({ query: { page, page_size: PAGE_SIZE } })).then((r) =>
        as<PageOf<UnpaidRow>>(r),
      ),
    retry: false,
  });
  const rows = report.data?.results ?? [];
  return (
    <>
      <div className="fin-filters">
        <CsvButton
          label={t("finCsv")}
          name={t("finCsvName", { report: "unpaid" })}
          path="/api/v1/finance/reports/export?report=unpaid"
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty />
      ) : (
        <>
          <TableWrap label={t("finReportUnpaid")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("finNumber")}</th>
                  <th scope="col">{t("finEmployee")}</th>
                  <th scope="col">{t("finTitle")}</th>
                  <th scope="col" className="cell-num">
                    {t("finDue")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("finDaysWaiting")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.number}</td>
                    <td>{r.employee_name}</td>
                    <th scope="row">
                      <Link to={`/finance/expenses/${r.id}`}>{r.title}</Link>
                    </th>
                    <td className="cell-num">{money(r.due, r.currency)}</td>
                    <td className="cell-num">
                      {t("finDaysWaitingValue", { count: r.days_waiting })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            count={report.data?.count ?? 0}
            onPage={setPage}
          />
        </>
      )}
    </>
  );
}

function BudgetsReport() {
  const money = useMoney();
  const today = useToday();
  const departments = useDepartments();
  const [year, setYear] = useState(today.slice(0, 4));
  const [department, setDepartment] = useState("");
  const query = { year: year ? Number(year) : undefined, department: department || undefined };
  const report = useQuery({
    queryKey: ["finance", "report", "budgets", query],
    queryFn: () => call(financeReportBudgets({ query })).then((r) => as<BudgetReport>(r)),
    retry: false,
  });
  const exportQuery = new URLSearchParams({ report: "budgets" });
  if (year) exportQuery.set("year", year);
  if (department) exportQuery.set("department", department);
  const data = report.data;
  return (
    <>
      <div className="fin-filters">
        <TextField
          label={t("finYear")}
          inputMode="numeric"
          value={year}
          maxLength={4}
          onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))}
        />
        <SelectField
          label={t("finReportDepartment")}
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
          options={[
            { value: "", label: t("finAllDepartments") },
            ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
          ]}
        />
        <CsvButton
          label={t("finCsv")}
          name={t("finCsvName", { report: "budgets" })}
          path={`/api/v1/finance/reports/export?${exportQuery}`}
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : !data || data.budgets.length === 0 ? (
        <Empty />
      ) : (
        <>
          <TableWrap label={t("finDepartments")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("finReportDepartment")}</th>
                  <th scope="col" className="cell-num">
                    {t("finBudgetAllocated")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("finBudgetSpent")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("finBudgetCommitted")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("finBudgetRemaining")}
                  </th>
                  <th scope="col">{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {data.departments.map((d) => (
                  <tr key={d.department_id}>
                    <th scope="row">{d.department_name}</th>
                    <td className="cell-num">{money(d.allocated)}</td>
                    <td className="cell-num">{money(d.spent)}</td>
                    <td className="cell-num">{money(d.committed)}</td>
                    <td className="cell-num">{money(d.remaining)}</td>
                    <td>
                      <BudgetState state={d.state} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <TableWrap label={t("finReportBudgets")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("finReportBudgetName")}</th>
                  <th scope="col">{t("finReportDepartment")}</th>
                  <th scope="col">{t("finBudgetPeriod")}</th>
                  <th scope="col">{t("finBudgetUsage")}</th>
                  <th scope="col" className="cell-num">
                    {t("finBudgetAllocated")}
                  </th>
                  <th scope="col">{t("status")}</th>
                </tr>
              </thead>
              <tbody>
                {data.budgets.map((b) => (
                  <tr key={b.id}>
                    <th scope="row">
                      <Link to={`/finance/budgets/${b.id}`}>{b.name}</Link>
                    </th>
                    <td>{b.department_name}</td>
                    <td>
                      {formatDate(b.start_date)} – {formatDate(b.end_date)}
                    </td>
                    <td>
                      <UsageBar
                        name={b.name}
                        allocated={b.allocated}
                        spent={b.spent}
                        committed={b.committed}
                        state={b.state}
                        currency={b.currency}
                      />
                      <span className="fin-sub">{money(b.spent, b.currency)}</span>
                    </td>
                    <td className="cell-num">{money(b.allocated, b.currency)}</td>
                    <td>
                      <BudgetState state={b.state} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </>
      )}
    </>
  );
}

function AdvancesReport() {
  const money = useMoney();
  const [overdue, setOverdue] = useState(false);
  const [page, setPage] = useQueryPage("adv.");
  const report = useQuery({
    queryKey: ["finance", "report", "advances", { overdue, page }],
    queryFn: () =>
      call(
        financeReportAdvances({
          query: { page, page_size: PAGE_SIZE, overdue: overdue || undefined },
        }),
      ).then((r) => as<PageOf<OutstandingRow>>(r)),
    retry: false,
  });
  const rows = report.data?.results ?? [];
  return (
    <>
      <div className="fin-filters">
        <Checkbox
          label={t("finOnlyOverdueReport")}
          checked={overdue}
          onChange={(e) => {
            setOverdue(e.target.checked);
            setPage(1);
          }}
        />
        <CsvButton
          label={t("finCsv")}
          name={t("finCsvName", { report: "advances" })}
          path={`/api/v1/finance/reports/export?${new URLSearchParams({ report: "advances", ...(overdue ? { overdue: "true" } : {}) })}`}
        />
      </div>
      <ErrorBanner error={report.error} />
      {report.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <Empty />
      ) : (
        <>
          <TableWrap label={t("finReportAdvances")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("finNumber")}</th>
                  <th scope="col">{t("finEmployee")}</th>
                  <th scope="col">{t("finAdvPurpose")}</th>
                  <th scope="col" className="cell-num">
                    {t("finAdvOutstanding")}
                  </th>
                  <th scope="col">{t("finAdvSettleBy")}</th>
                  <th scope="col" className="cell-num">
                    {t("finDaysOverdue")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>{r.number}</td>
                    <td>{r.employee_name}</td>
                    <th scope="row">
                      <Link to={`/finance/advances/${r.id}`}>{r.purpose}</Link>
                    </th>
                    <td className="cell-num">{money(r.outstanding, r.currency)}</td>
                    <td>{formatDate(r.expected_settlement_on)}</td>
                    <td className="cell-num">{r.days_overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager
            page={page}
            pageSize={PAGE_SIZE}
            count={report.data?.count ?? 0}
            onPage={setPage}
          />
        </>
      )}
    </>
  );
}

/** Finance reports (``finance.report.view``): each needs its own feature. */
export function FinanceReports() {
  const on = useFinanceOn("reports");
  const { me } = useSession();
  const [tab, setTab] = useState("expenses");
  const budgetsOn = useFinanceOn("budgets");
  const advancesOn = useFinanceOn("advances");
  const expensesOn = useFinanceOn("expenses");
  if (!on || !can(me, "finance.report.view")) return <NotFound />;
  const tabs = [
    ...(expensesOn
      ? [
          { key: "expenses", label: t("finReportExpenses"), panel: <ExpensesReport /> },
          { key: "unpaid", label: t("finReportUnpaid"), panel: <UnpaidReport /> },
        ]
      : []),
    ...(budgetsOn
      ? [{ key: "budgets", label: t("finReportBudgets"), panel: <BudgetsReport /> }]
      : []),
    ...(advancesOn
      ? [{ key: "advances", label: t("finReportAdvances"), panel: <AdvancesReport /> }]
      : []),
  ];
  return (
    <Page title={t("finReports")} description={t("finReportsDescription")}>
      <SectionCard flush>
        <Tabs label={t("finReportTabs")} tabs={tabs} active={tab} onChange={setTab} />
      </SectionCard>
    </Page>
  );
}
