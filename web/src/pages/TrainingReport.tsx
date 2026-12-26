import { useQuery } from "@tanstack/react-query";
import { Download, GraduationCap } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { downloadFrom } from "../components/LeaveBits";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  Segmented,
  SectionCard,
  TableWrap,
  TextField,
} from "../components/ui";
import { formatDate } from "../format";
import { orgToday } from "../orgDate";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import {
  hoursText,
  percentText,
  queryString,
  rapi,
  REPORT,
  useTrainOn,
  type Report,
} from "../trainingData";
import { Forbidden, NotFound } from "./Status";

const Tile = ({ label, value }: { label: string; value: string | number }) => (
  <div className="stat">
    <span className="stat-label">{label}</span>
    <span className="stat-value">{value}</span>
  </div>
);

/** "Training report": hours and completion for the people in reach, and certificates running out. */
export function TrainingReport() {
  const on = useTrainOn();
  const { me } = useSession();
  const today = orgToday(me);
  const [from, setFrom] = useState(`${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [group, setGroup] = useState<"employee" | "department">("employee");
  const [failed, setFailed] = useState(false);
  const allowed = can(me, REPORT);
  const valid = from !== "" && to !== "" && from <= to;
  const report = useQuery({
    enabled: on && allowed && valid,
    queryKey: ["training", "report", { from, to, group }],
    queryFn: () => rapi<Report>(`training/reports/summary${queryString({ from, to, group })}`),
    retry: false,
  });
  if (!on) return <NotFound />;
  if (!allowed) return <Forbidden />;
  const data = report.data;
  const download = () => {
    setFailed(false);
    downloadFrom(
      `/api/v1/training/reports/summary/export${queryString({ from, to, group })}`,
      `training-${from}-${to}.csv`,
    ).catch(() => setFailed(true));
  };
  const groupWord = group === "employee" ? t("trnGroupEmployee") : t("trnGroupDepartment");
  return (
    <Page
      title={t("trnReportTitle")}
      description={t("trnReportDescription")}
      actions={
        <Button icon={Download} onClick={download} disabled={!valid}>
          {t("downloadCsv")}
        </Button>
      }
    >
      <Notice>{t("trnReportNote")}</Notice>
      {failed ? <Notice>{t("trnExportFailed")}</Notice> : null}
      <SectionCard flush>
        <div className="toolbar toolbar-fields">
          <TextField
            label={t("trnReportFrom")}
            type="date"
            value={from}
            max={to || undefined}
            onChange={(event) => setFrom(event.target.value)}
          />
          <TextField
            label={t("trnReportTo")}
            type="date"
            value={to}
            min={from || undefined}
            onChange={(event) => setTo(event.target.value)}
            error={valid ? undefined : t("trnReportBadRange")}
          />
          <Segmented
            label={t("trnReportGroup")}
            name="trn-report-group"
            value={group}
            options={[
              { value: "employee", label: t("trnGroupEmployee") },
              { value: "department", label: t("trnGroupDepartment") },
            ]}
            onChange={(value) => setGroup(value === "department" ? "department" : "employee")}
          />
        </div>
      </SectionCard>
      {report.isLoading ? <Loading /> : null}
      <ErrorBanner error={report.error} />
      {data ? (
        <>
          <div className="stat-row trn-stat-row" role="group" aria-label={t("trnReportTitle")}>
            <Tile label={t("trnPeople")} value={data.totals.people} />
            <Tile label={t("trnPlaces")} value={data.totals.places} />
            <Tile label={t("trnHeld")} value={data.totals.held} />
            <Tile label={t("trnCompleted")} value={data.totals.completed} />
            <Tile label={t("trnHoursTotal")} value={hoursText(data.totals.hours)} />
            <Tile label={t("trnRate")} value={percentText(data.totals.completion_rate)} />
          </div>
          <SectionCard flush title={t("trnReportRows", { group: groupWord.toLowerCase() })}>
            {data.rows.length === 0 ? (
              <EmptyState icon={GraduationCap} title={t("trnNoReportRows")} />
            ) : (
              <TableWrap label={t("trnReportRows", { group: groupWord.toLowerCase() })}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">{groupWord}</th>
                      <th scope="col" className="cell-num">
                        {t("trnPlaces")}
                      </th>
                      <th scope="col" className="cell-num">
                        {t("trnHeld")}
                      </th>
                      <th scope="col" className="cell-num">
                        {t("trnCompleted")}
                      </th>
                      <th scope="col" className="cell-num">
                        {t("trnHoursTotal")}
                      </th>
                      <th scope="col" className="cell-num">
                        {t("trnRate")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr key={`${row.group.id ?? "none"}-${row.group.name}`}>
                        <td>{row.group.name}</td>
                        <td className="cell-num">{row.places}</td>
                        <td className="cell-num">{row.held}</td>
                        <td className="cell-num">{row.completed}</td>
                        <td className="cell-num">{hoursText(row.hours)}</td>
                        <td className="cell-num">{percentText(row.completion_rate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </SectionCard>
          <SectionCard flush title={t("trnExpiringCerts")}>
            <div
              className="stat-row trn-stat-row-2"
              role="group"
              aria-label={t("trnExpiringCerts")}
            >
              <Tile label={t("trnExpiringCount")} value={data.certificates.expiring_count} />
              <Tile label={t("trnExpiredCount")} value={data.certificates.expired_count} />
            </div>
            {data.certificates.expiring.length === 0 ? (
              <EmptyState icon={GraduationCap} title={t("trnNoExpiring")} />
            ) : (
              <TableWrap label={t("trnExpiringCerts")}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("trnPerson")}</th>
                      <th scope="col">{t("trnCourse")}</th>
                      <th scope="col">{t("trnExpires")}</th>
                      <th scope="col" className="cell-num">
                        {t("trnDaysLeft")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.certificates.expiring.map((row) => (
                      <tr key={row.id}>
                        <td>{row.employee.name}</td>
                        <td>{row.course}</td>
                        <td>{formatDate(row.expires_on)}</td>
                        <td className="cell-num">{row.days_left ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </SectionCard>
        </>
      ) : null}
      <p className="muted">
        <Link to="/training/admin">{t("trnBackAdmin")}</Link>
      </p>
    </Page>
  );
}
