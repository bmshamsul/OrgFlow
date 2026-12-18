import { Download, FileBarChart } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";

import { monthKey, useOrgZone, zonedDate } from "../attendanceData";
import { MonthSwitch } from "../components/AttendanceBits";
import { Combobox } from "../components/Combobox";
import { downloadFrom } from "../components/LeaveBits";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  SectionCard,
} from "../components/ui";
import { can } from "../permissions";
import {
  figureText,
  useDepartmentChoices,
  useDepartmentReport,
  useReports,
  type Section,
} from "../reportsData";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

function SectionBlock({ section, link }: { section: Section; link: boolean }) {
  return (
    <SectionCard
      title={section.title}
      actions={
        link && section.path ? (
          <Link className="link" to={section.path}>
            {t("rptOpenModuleReport")}
          </Link>
        ) : undefined
      }
    >
      {section.figures.length > 0 ? (
        <dl className="rpt-figures">
          {section.figures.map((figure) => (
            <div key={figure.key} className="stat">
              <dt className="stat-label">{figure.label}</dt>
              <dd className="stat-value">
                {figure.value === null ? (
                  <span className="muted">{t("rptNotAvailable")}</span>
                ) : (
                  figureText(figure)
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {section.note ? <p className="muted rpt-note">{section.note}</p> : null}
    </SectionCard>
  );
}

/** RPT-10: one department at a glance. The page only shows what the server returned: a module
 * that is off, or a figure the person may not see, is simply not there. */
export function DepartmentReport() {
  const { me } = useSession();
  const allowed = can(me, "organization.report.view");
  const zone = useOrgZone();
  const currentMonth = monthKey(zonedDate(new Date().toISOString(), zone));
  const [params, setParams] = useSearchParams();
  const month = params.get("month") || currentMonth;
  const choices = useDepartmentChoices(allowed);
  const list = useMemo(() => choices.data ?? [], [choices.data]);
  const wanted = params.get("department") ?? "";
  const department = list.some((d) => d.id === wanted) ? wanted : "";
  const hub = useReports();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // One department in reach: open it without asking.
    if (!department && list.length === 1 && list[0]) {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set("department", list[0]?.id ?? "");
          return next;
        },
        { replace: true },
      );
    }
  }, [department, list, setParams]);

  const report = useDepartmentReport(department, month, allowed);
  if (!allowed) return <NotFound />;

  function update(key: string, value: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    });
  }

  function download() {
    setFailed(false);
    downloadFrom(
      `/api/v1/reports/departments/${department}/export?month=${month}`,
      `department-${month}.csv`,
    ).catch(() => setFailed(true));
  }

  const paths = new Set((hub.data ?? []).map((r) => r.path));
  if (can(me, "people.employee.view")) paths.add("/employees");
  const data = report.data;
  const head = data?.department.head;

  return (
    <Page
      title={t("rptDepartments")}
      description={t("rptDepartmentsDescription")}
      back={{ to: "/reports", label: t("rptHub") }}
      actions={
        <Button icon={Download} disabled={!data} onClick={download}>
          {t("downloadCsv")}
        </Button>
      }
    >
      <SectionCard flush>
        <div className="toolbar toolbar-fields">
          <Combobox
            label={t("rptDepartmentPick")}
            options={list.map((d) => ({
              value: d.id,
              label: d.name,
              detail: d.code || undefined,
            }))}
            value={department}
            onChange={(value) => update("department", value)}
            placeholder={t("rptDepartmentPlaceholder")}
            loading={choices.isPending}
          />
          <MonthSwitch
            month={month}
            onChange={(value) => update("month", value)}
            currentMonth={currentMonth}
          />
        </div>
        <ErrorBanner error={choices.error ?? report.error} />
        {failed ? (
          <p role="alert" className="field-error report-error">
            {t("rptDownloadFailed")}
          </p>
        ) : null}
      </SectionCard>
      {choices.isPending ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState
          icon={FileBarChart}
          title={t("rptDepartmentNone")}
          body={t("rptDepartmentNoneBody")}
        />
      ) : !department ? (
        <EmptyState icon={FileBarChart} title={t("rptDepartmentIntro")} />
      ) : report.isPending ? (
        <Loading />
      ) : data ? (
        <>
          <h2 className="rpt-department-title">{data.department.name}</h2>
          <p className="muted">
            {head ? t("rptDepartmentHead", { name: head.full_name }) : t("rptDepartmentNoHead")}
            {data.includes_sub_departments ? ` · ${t("rptSubDepartments")}` : ""}
          </p>
          {data.unavailable.length > 0 ? (
            <Notice>{t("rptSectionFailed", { modules: data.unavailable.join(", ") })}</Notice>
          ) : null}
          {data.sections.map((section) => (
            <SectionBlock key={section.key} section={section} link={paths.has(section.path)} />
          ))}
        </>
      ) : null}
    </Page>
  );
}
