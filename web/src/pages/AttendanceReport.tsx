import { attendanceReportMonthly } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { Download, FileBarChart } from "lucide-react";
import { useState } from "react";

import { call } from "../api";
import { MonthSwitch } from "../components/AttendanceBits";
import { Combobox } from "../components/Combobox";
import { downloadFrom } from "../components/LeaveBits";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  Segmented,
  TableWrap,
} from "../components/ui";
import {
  as,
  dayTitle,
  hoursText,
  monthKey,
  useAttendanceOn,
  useOrgZone,
  zonedDate,
  type AttReport,
  type AttReportRow,
} from "../attendanceData";
import { departmentOptions, useBranches, useDepartments } from "../data";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

function rowName(row: AttReportRow, group: string): { name: string; sub?: string } {
  if (group === "employee" && row.employee)
    return {
      name: row.employee.full_name,
      sub: [row.employee.employee_code, row.employee.department?.name].filter(Boolean).join(" · "),
    };
  if (group === "department") return { name: row.department?.name ?? t("attNoDepartment") };
  return { name: row.branch?.name ?? t("attNoBranch") };
}

export function AttendanceReport() {
  const { me } = useSession();
  const zone = useOrgZone();
  const on = useAttendanceOn("reports");
  const currentMonth = monthKey(zonedDate(new Date().toISOString(), zone));
  const [month, setMonth] = useState(currentMonth);
  const [group, setGroup] = useState("employee");
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const [failed, setFailed] = useState(false);
  const departments = useDepartments();
  const branches = useBranches();
  const report = useQuery({
    enabled: on,
    queryKey: ["attendance", "report", { month, group, department, branch }],
    queryFn: () =>
      call(
        attendanceReportMonthly({
          query: {
            month,
            group,
            department: department || undefined,
            branch: branch || undefined,
          },
        }),
      ).then((r) => as<AttReport>(r)),
    retry: false,
  });
  if (!on || !can(me, "attendance.report.view")) return <NotFound />;
  const rows = report.data?.rows ?? [];
  const totals = report.data?.totals;

  function download() {
    setFailed(false);
    const query = new URLSearchParams({ month, group });
    if (department) query.set("department", department);
    if (branch) query.set("branch", branch);
    downloadFrom(
      `/api/v1/attendance/reports/monthly/export?${query}`,
      `attendance-${month}.csv`,
    ).catch(() => setFailed(true));
  }

  return (
    <Page
      title={t("attReportTitle")}
      description={t("attReportDescription")}
      actions={
        <Button icon={Download} onClick={download}>
          {t("downloadCsv")}
        </Button>
      }
    >
      <SectionCard flush>
        <div className="toolbar toolbar-fields att-toolbar">
          <MonthSwitch month={month} onChange={setMonth} currentMonth={currentMonth} />
          <Segmented
            label={t("attGroupBy")}
            name="att-group"
            value={group}
            onChange={setGroup}
            options={[
              { value: "employee", label: t("attGroupEmployee") },
              { value: "department", label: t("attGroupDepartment") },
              { value: "branch", label: t("attGroupBranch") },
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
            label={t("branch")}
            hideLabel
            className="toolbar-combo"
            options={(branches.data ?? [])
              .filter((b) => b.is_active)
              .map((b) => ({ value: b.id, label: b.name }))}
            value={branch}
            onChange={setBranch}
            placeholder={t("allBranches")}
            clearable
          />
        </div>
        <ErrorBanner error={report.error} />
        {failed ? (
          <p role="alert" className="field-error report-error">
            {t("downloadFailed")}
          </p>
        ) : null}
        {report.data ? (
          <p className="att-report-note muted">
            {t("attReportThrough", { date: dayTitle(report.data.through) })}
          </p>
        ) : null}
        {report.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileBarChart}
            title={t("attNoReportRows")}
            body={t("attNoReportRowsBody")}
          />
        ) : (
          <TableWrap label={t("attReportTitle")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">
                    {group === "employee"
                      ? t("attColEmployee")
                      : group === "department"
                        ? t("department")
                        : t("attColBranch")}
                  </th>
                  {group !== "employee" ? (
                    <th scope="col" className="cell-num">
                      {t("attColPeople")}
                    </th>
                  ) : null}
                  <th scope="col" className="cell-num">
                    {t("attColPresent")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("attColLate")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("attColIncomplete")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("attColAbsent")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("attColLeave")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("attColEarly")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("attColHours")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => {
                  const label = rowName(row, group);
                  return (
                    <tr
                      key={
                        row.employee?.id ?? row.department?.id ?? row.branch?.id ?? `none-${index}`
                      }
                    >
                      <td>
                        <span className="att-name">{label.name}</span>
                        {label.sub ? <span className="muted att-sub">{label.sub}</span> : null}
                      </td>
                      {group !== "employee" ? (
                        <td className="cell-num">{row.employees ?? 0}</td>
                      ) : null}
                      <td className="cell-num">{row.days_present}</td>
                      <td className="cell-num">{row.days_late}</td>
                      <td className="cell-num">{row.days_incomplete}</td>
                      <td className="cell-num">{row.days_absent}</td>
                      <td className="cell-num">{row.days_on_leave}</td>
                      <td className="cell-num">{row.early_leave_days}</td>
                      <td className="cell-num">{hoursText(row.worked_minutes)}</td>
                    </tr>
                  );
                })}
              </tbody>
              {totals ? (
                <tfoot>
                  <tr>
                    <th scope="row">{t("attReportTotals")}</th>
                    {group !== "employee" ? <td className="cell-num">{totals.employees}</td> : null}
                    <td className="cell-num">{totals.days_present}</td>
                    <td className="cell-num">{totals.days_late}</td>
                    <td className="cell-num">{totals.days_incomplete}</td>
                    <td className="cell-num">{totals.days_absent}</td>
                    <td className="cell-num">{totals.days_on_leave}</td>
                    <td className="cell-num">{totals.early_leave_days}</td>
                    <td className="cell-num">{hoursText(totals.worked_minutes)}</td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </TableWrap>
        )}
      </SectionCard>
    </Page>
  );
}
