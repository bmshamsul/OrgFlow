import { FileBarChart } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";

import { Chip, EmptyState, ErrorBanner, Loading, Page, SearchField } from "../components/ui";
import { useReports, type ReportDescriptor } from "../reportsData";
import { t } from "../strings";

/** The Reports hub (RPT-01, RPT-10): the reports of enabled modules the person may open. The
 * server decides what is listed; each report opens in its own module's page. */
export function ReportsHub() {
  const reports = useReports();
  const [search, setSearch] = useState("");
  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const found = (reports.data ?? []).filter(
      (r) =>
        !needle || `${r.title} ${r.description} ${r.module_name}`.toLowerCase().includes(needle),
    );
    const byModule = new Map<string, { name: string; items: ReportDescriptor[] }>();
    for (const report of found) {
      const group = byModule.get(report.module) ?? { name: report.module_name, items: [] };
      group.items.push(report);
      byModule.set(report.module, group);
    }
    return [...byModule.entries()];
  }, [reports.data, search]);

  return (
    <Page title={t("rptHub")} description={t("rptHubDescription")}>
      <ErrorBanner error={reports.error} />
      {reports.isPending ? (
        <Loading />
      ) : (reports.data ?? []).length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("rptNone")} body={t("rptNoneBody")} />
      ) : (
        <>
          <SearchField
            label={t("rptSearch")}
            placeholder={t("rptSearch")}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {groups.length === 0 ? (
            <EmptyState icon={FileBarChart} title={t("rptNoMatch")} />
          ) : (
            groups.map(([key, group]) => (
              <section key={key} className="rpt-group" aria-labelledby={`rpt-${key}`}>
                <h2 id={`rpt-${key}`} className="rpt-group-title">
                  {group.name}
                </h2>
                <ul className="rpt-grid">
                  {group.items.map((report) => (
                    <li key={report.key} className="rpt-card">
                      <h3>
                        <Link to={report.path} aria-label={t("rptOpen", { title: report.title })}>
                          {report.title}
                        </Link>
                      </h3>
                      <p>{report.description}</p>
                      {report.csv ? <Chip>{t("rptCsv")}</Chip> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}
    </Page>
  );
}
