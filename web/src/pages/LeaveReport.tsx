import { orgYear } from "../orgDate";
import { leaveReportSummary } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Download, FileBarChart } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
import { Combobox } from "../components/Combobox";
import { TypeLabel, downloadFrom } from "../components/LeaveBits";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  SectionCard,
  TableWrap,
  TextField,
} from "../components/ui";
import { departmentOptions, useDepartments } from "../data";
import { as, formatDays, useLeaveOn, useLeaveTypes, type ReportRow } from "../leaveData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

export function LeaveReport() {
  const on = useLeaveOn("reports");
  const { me } = useSession();
  const year = orgYear(me);
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [status, setStatus] = useState("approved");
  const [department, setDepartment] = useState("");
  const [leaveType, setLeaveType] = useState("");
  const [failed, setFailed] = useState(false);
  const departments = useDepartments();
  const types = useLeaveTypes(true);
  const valid = Boolean(from && to && from <= to);
  const report = useQuery({
    enabled: on && valid,
    queryKey: ["leave", "report", { from, to, status, department, leaveType }],
    queryFn: () =>
      call(
        leaveReportSummary({
          query: {
            from,
            to,
            status,
            department: department || undefined,
            leave_type: leaveType || undefined,
          },
        }),
      ),
    retry: false,
  });
  if (!on || !can(me, "leave.report.view")) return <NotFound />;
  const rows = as<ReportRow[]>(report.data?.rows ?? []);

  function download() {
    setFailed(false);
    const query = new URLSearchParams({ from, to, status });
    if (department) query.set("department", department);
    if (leaveType) query.set("leave_type", leaveType);
    downloadFrom(
      `/api/v1/leave/reports/summary/export?${query}`,
      `leave-report-${from}-${to}.csv`,
    ).catch(() => setFailed(true));
  }

  return (
    <Page
      title={t("leaveReport")}
      description={t("leaveReportDescription")}
      actions={
        <Button icon={Download} disabled={!valid} onClick={download}>
          {t("downloadCsv")}
        </Button>
      }
    >
      <SectionCard flush>
        <div className="toolbar toolbar-fields">
          <TextField
            label={t("fromDate")}
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
          <TextField
            label={t("toDate")}
            type="date"
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
            error={from && to && to < from ? t("endBeforeStart") : undefined}
          />
          <FilterSelect
            label={t("countLeaveThatIs")}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            options={[
              { value: "approved", label: t("status.approved") },
              { value: "pending", label: t("status.pending") },
              { value: "all", label: t("approvedAndPending") },
            ]}
          />
          <Combobox
            label={t("department")}
            hideLabel
            className="toolbar-combo"
            options={departmentOptions(departments.data)}
            value={department}
            onChange={setDepartment}
            placeholder={t("allDepartments")}
            clearable
          />
          <Combobox
            label={t("leaveType")}
            hideLabel
            className="toolbar-combo"
            options={(types.data ?? []).map((x) => ({ value: x.id, label: x.name }))}
            value={leaveType}
            onChange={setLeaveType}
            placeholder={t("allLeaveTypes")}
            clearable
          />
        </div>
        <ErrorBanner error={report.error} />
        {failed ? (
          <p role="alert" className="field-error report-error">
            {t("downloadFailed")}
          </p>
        ) : null}
        {report.isPending && valid ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={FileBarChart} title={t("noReportRows")} body={t("noReportRowsBody")} />
        ) : (
          <TableWrap label={t("leaveReport")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("department")}</th>
                  <th scope="col">{t("leaveType")}</th>
                  <th scope="col" className="cell-num">
                    {t("applications")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("days")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={`${row.department?.id ?? "none"}-${row.leave_type.id}`}>
                    <td>{row.department?.name ?? t("unassigned")}</td>
                    <td>
                      <TypeLabel type={row.leave_type} />
                    </td>
                    <td className="cell-num">{row.applications}</td>
                    <td className="cell-num">{formatDays(row.days)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={3}>
                    {t("total")}
                  </th>
                  <td className="cell-num">{formatDays(report.data?.total_days)}</td>
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        )}
      </SectionCard>
    </Page>
  );
}
