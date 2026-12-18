import { Download, FileBarChart } from "lucide-react";
import { useState } from "react";

import { Combobox } from "../components/Combobox";
import { downloadFrom } from "../components/LeaveBits";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  SectionCard,
  Segmented,
  TableWrap,
  TextField,
} from "../components/ui";
import { departmentOptions, useBranches, useDepartments } from "../data";
import { can } from "../permissions";
import { GROUP_LABEL, useEmployeeReport } from "../reportsData";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const YEAR = new Date().getFullYear();

/** RPT-01: headcount, joiners and leavers by department, branch, job title and employment type. */
export function EmployeeReport() {
  const { me } = useSession();
  const allowed = can(me, "people.report.view");
  const [from, setFrom] = useState(`${YEAR}-01-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const [department, setDepartment] = useState("");
  const [branch, setBranch] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [employmentType, setEmploymentType] = useState("");
  const [group, setGroup] = useState("department");
  const [failed, setFailed] = useState(false);
  const departments = useDepartments();
  const branches = useBranches();
  const valid = Boolean(from && to && from <= to);
  const query = {
    from,
    to,
    department: department || undefined,
    branch: branch || undefined,
    job_title: jobTitle.trim() || undefined,
    employment_type: employmentType || undefined,
  };
  const report = useEmployeeReport(query, allowed && valid);
  if (!allowed) return <NotFound />;

  const dimensions = report.data?.dimensions ?? [];
  const active = dimensions.some((d) => d.key === group) ? group : "department";
  const rows = report.data?.groups[active] ?? [];
  const totals = report.data?.totals;
  const hasType = dimensions.some((d) => d.key === "employment_type");
  const types = (report.data?.groups["employment_type"] ?? []).filter((r) => r.key !== "");

  function download() {
    setFailed(false);
    const params = new URLSearchParams({ from, to, group: active });
    for (const [key, value] of Object.entries(query)) {
      if (value && key !== "from" && key !== "to") params.set(key, value);
    }
    downloadFrom(`/api/v1/reports/employees/export?${params}`, `employees-by-${active}.csv`).catch(
      () => setFailed(true),
    );
  }

  const label = (key: string, fallback: string) =>
    GROUP_LABEL[key] ? t(GROUP_LABEL[key] as MessageKey) : fallback;

  return (
    <Page
      title={t("rptEmployees")}
      description={t("rptEmployeesDescription")}
      back={{ to: "/reports", label: t("rptHub") }}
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
          <TextField
            label={t("rptEmpJobTitle")}
            value={jobTitle}
            onChange={(event) => setJobTitle(event.target.value)}
          />
          {hasType ? (
            <FilterSelect
              label={t("rptEmpGroupEmploymentType")}
              value={employmentType}
              onChange={(event) => setEmploymentType(event.target.value)}
              options={[
                { value: "", label: t("rptEmpAllTypes") },
                ...types.map((r) => ({ value: r.key, label: r.label })),
              ]}
            />
          ) : null}
        </div>
        <p className="muted rpt-note">{t("rptEmpPeriod")}</p>
        <ErrorBanner error={report.error} />
        {failed ? (
          <p role="alert" className="field-error report-error">
            {t("rptDownloadFailed")}
          </p>
        ) : null}
        {report.isPending && valid ? (
          <Loading />
        ) : (
          <>
            <div className="stat-row rpt-totals">
              <div className="stat">
                <span className="stat-label">{t("rptHeadcount")}</span>
                <span className="stat-value">{totals?.headcount ?? 0}</span>
              </div>
              <div className="stat">
                <span className="stat-label">{t("rptJoiners")}</span>
                <span className="stat-value">{totals?.joiners ?? 0}</span>
              </div>
              <div className="stat">
                <span className="stat-label">{t("rptLeavers")}</span>
                <span className="stat-value">{totals?.leavers ?? 0}</span>
              </div>
            </div>
            <div className="toolbar">
              <Segmented
                label={t("rptEmpGroup")}
                name="rpt-group"
                value={active}
                onChange={setGroup}
                options={dimensions.map((d) => ({ value: d.key, label: label(d.key, d.label) }))}
              />
            </div>
            {rows.length === 0 ? (
              <EmptyState
                icon={FileBarChart}
                title={t("rptEmpEmpty")}
                body={t("rptEmpEmptyBody")}
              />
            ) : (
              <TableWrap label={t("rptEmployees")}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">
                        {label(active, dimensions.find((d) => d.key === active)?.label ?? "")}
                      </th>
                      <th scope="col" className="cell-num">
                        {t("rptHeadcount")}
                      </th>
                      <th scope="col" className="cell-num">
                        {t("rptJoiners")}
                      </th>
                      <th scope="col" className="cell-num">
                        {t("rptLeavers")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.key || row.label}>
                        <th scope="row">{row.label}</th>
                        <td className="cell-num">{row.headcount}</td>
                        <td className="cell-num">{row.joiners}</td>
                        <td className="cell-num">{row.leavers}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">{t("total")}</th>
                      <td className="cell-num">{totals?.headcount}</td>
                      <td className="cell-num">{totals?.joiners}</td>
                      <td className="cell-num">{totals?.leavers}</td>
                    </tr>
                  </tfoot>
                </table>
              </TableWrap>
            )}
          </>
        )}
      </SectionCard>
    </Page>
  );
}
