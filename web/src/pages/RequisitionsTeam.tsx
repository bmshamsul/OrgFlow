import { useQueryPage, useQueryState } from "../queryState";
import { orgYear } from "../orgDate";
import { requisitionsList, requisitionsReportSummary } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { ClipboardList, FileBarChart } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
import { Combobox } from "../components/Combobox";
import {
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  TableWrap,
  TextField,
} from "../components/ui";
import { CsvButton } from "../components/WorkBits";
import { departmentOptions, useDepartments } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import {
  REQUISITION_STATUSES,
  as,
  money,
  useOn,
  type Page as PageOf,
  type Requisition,
} from "../workData";
import { RequisitionTable, useRequisitionTypes } from "./Requisitions";
import { NotFound } from "./Status";

const PAGE_SIZE = 25;

/** Requisitions of the people the signed-in person may see (never drafts). */
export function TeamRequisitions() {
  const on = useOn("requisitions", "requests");
  const { me } = useSession();
  const [status, setStatus] = useQueryState("status", "");
  const [type, setType] = useQueryState("type", "");
  const [department, setDepartment] = useQueryState("department", "");
  const [page, setPage] = useQueryPage();
  const departments = useDepartments();
  const types = useRequisitionTypes(true, on);
  const list = useQuery({
    enabled: on,
    queryKey: ["requisitions", "team", { status, type, department, page }],
    queryFn: () =>
      call(
        requisitionsList({
          query: {
            page,
            page_size: PAGE_SIZE,
            status: status || undefined,
            requisition_type: type || undefined,
            department: department || undefined,
          },
        }),
      ).then((r) => as<PageOf<Requisition>>(r)),
    retry: false,
  });
  if (!on || !can(me, "requisitions.request.view")) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page title={t("reqTeam")} description={t("reqTeamDescription")}>
      <SectionCard flush>
        <div className="toolbar toolbar-fields">
          <FilterSelect
            label={t("reqFilterStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("reqAllStatuses") },
              ...REQUISITION_STATUSES.filter((s) => s !== "draft").map((s) => ({
                value: s,
                label: t(`workStatus.${s}`),
              })),
            ]}
          />
          <FilterSelect
            label={t("reqType")}
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("reqAllTypes") },
              ...(types.data ?? []).map((k) => ({ value: k.id, label: k.name })),
            ]}
          />
          <Combobox
            label={t("department")}
            hideLabel
            className="toolbar-combo"
            options={departmentOptions(departments.data)}
            value={department}
            onChange={(value) => {
              setDepartment(value);
              setPage(1);
            }}
            placeholder={t("allDepartments")}
            clearable
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title={t("reqTeamNone")} body={t("reqTeamNoneBody")} />
        ) : (
          <>
            <RequisitionTable rows={rows} label={t("reqTeam")} showRequester />
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
    </Page>
  );
}

const GROUPS = ["type", "department", "status", "month"] as const;

type ReportRows = {
  rows: { key: string; label: string; count: number; amount: string }[];
  total_count: number;
  total_amount: string;
};

export function RequisitionReport() {
  const on = useOn("requisitions", "reports");
  const { me } = useSession();
  const year = orgYear(me);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [group, setGroup] = useState<(typeof GROUPS)[number]>("type");
  const valid = Boolean(from && to && from <= to);
  const report = useQuery({
    enabled: on && valid,
    queryKey: ["requisitions", "report", { from, to, group }],
    queryFn: () =>
      call(requisitionsReportSummary({ query: { from, to, group } })).then((r) =>
        as<ReportRows>(r),
      ),
    retry: false,
  });
  if (!on || !can(me, "requisitions.report.view")) return <NotFound />;
  const rows = report.data?.rows ?? [];
  return (
    <Page
      title={t("reqReport")}
      description={t("reqReportDescription")}
      actions={
        <CsvButton
          label={t("downloadCsv")}
          name={`requisitions-${from}-${to}.csv`}
          path={`/api/v1/requisitions/reports/summary/export?${new URLSearchParams({ from, to, group })}`}
        />
      }
    >
      <SectionCard flush>
        <div className="toolbar toolbar-fields">
          <TextField
            label={t("fromDate")}
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField
            label={t("toDate")}
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => setTo(e.target.value)}
            error={from && to && to < from ? t("endBeforeStart") : undefined}
          />
          <FilterSelect
            label={t("reqGroupBy")}
            value={group}
            onChange={(e) => setGroup(e.target.value as (typeof GROUPS)[number])}
            options={GROUPS.map((g) => ({ value: g, label: t(`reqGroup.${g}`) }))}
          />
        </div>
        <ErrorBanner error={report.error} />
        {report.isPending && valid ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={FileBarChart} title={t("noReportRows")} body={t("noReportRowsBody")} />
        ) : (
          <TableWrap label={t("reqReport")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t(`reqGroup.${group}`)}</th>
                  <th scope="col" className="cell-num">
                    {t("reqCount")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("reqAmount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.key || row.label}>
                    <th scope="row">{row.label}</th>
                    <td className="cell-num">{row.count}</td>
                    <td className="cell-num">{money(row.amount, "")}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">{t("total")}</th>
                  <td className="cell-num">{report.data?.total_count}</td>
                  <td className="cell-num">{money(report.data?.total_amount ?? "0", "")}</td>
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        )}
      </SectionCard>
    </Page>
  );
}
