import { FileBarChart } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";

import { Tabs } from "../components/Tabs";
import { Chip, EmptyState, ErrorBanner, Loading, Page, SearchField } from "../components/ui";
import { ApiError } from "../api";
import { mayOpenOverview } from "../permissions";
import { useSession } from "../session";
import { useOverview, type OverviewQuery, type PeriodKey, PERIODS } from "../overviewData";
import { useReports, type ReportDescriptor } from "../reportsData";
import { t } from "../strings";
import { OverviewPanel, type OverviewFilters } from "./CompanyOverview";

function readFilters(params: URLSearchParams): OverviewFilters {
  const period = params.get("period") as PeriodKey | null;
  return {
    period: period && (PERIODS as readonly string[]).includes(period) ? period : "month",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    branch: params.get("branch") ?? "",
    department: params.get("department") ?? "",
  };
}

/** The request for these filters, or ``null`` while a custom range is not complete or valid. */
function toQuery(filters: OverviewFilters): OverviewQuery | null {
  const query: OverviewQuery = {};
  if (filters.period === "custom") {
    if (!filters.from || !filters.to || filters.from > filters.to) return null;
    query.from = filters.from;
    query.to = filters.to;
  } else {
    query.period = filters.period;
  }
  if (filters.branch) query.branch = filters.branch;
  if (filters.department) query.department = filters.department;
  return query;
}

/** The Reports page (RPT-01, RPT-10): the company overview first, then every report the person
 * may open. The server decides what each shows; each report opens in its own module's page. */
export function ReportsHub() {
  const [params, setParams] = useSearchParams();
  // The filters live in state (a radio must answer at once) and are copied to the address.
  const [filters, setFilters] = useState<OverviewFilters>(() => readFilters(params));
  const query = toQuery(filters);
  const { me } = useSession();
  const mayOverview = mayOpenOverview(me);
  const overview = useOverview(query ?? {}, query !== null && mayOverview);
  const denied =
    !mayOverview || (overview.error instanceof ApiError && overview.error.status === 403);
  const tab = denied || params.get("tab") === "all" ? "all" : "overview";

  useEffect(() => {
    setParams(
      (previous) => {
        const out = new URLSearchParams();
        if (previous.get("tab") === "all") out.set("tab", "all");
        if (filters.period !== "month") out.set("period", filters.period);
        if (filters.period === "custom") {
          if (filters.from) out.set("from", filters.from);
          if (filters.to) out.set("to", filters.to);
        }
        if (filters.branch) out.set("branch", filters.branch);
        if (filters.department) out.set("department", filters.department);
        return out.toString() === previous.toString() ? previous : out;
      },
      { replace: true },
    );
  }, [filters, setParams]);

  function update(next: Partial<OverviewFilters>) {
    setFilters((current) => ({ ...current, ...next }));
  }

  function changeTab(key: string) {
    setParams(
      (previous) => {
        const out = new URLSearchParams(previous);
        if (key === "all") out.set("tab", "all");
        else out.delete("tab");
        return out;
      },
      { replace: true },
    );
  }

  return (
    <Page title={t("rptHub")} description={denied ? t("rptHubDescription") : t("ovDescription")}>
      {denied ? (
        <AllReports />
      ) : (
        <Tabs
          label={t("ovTabs")}
          active={tab}
          onChange={changeTab}
          tabs={[
            {
              key: "overview",
              label: t("ovTab"),
              panel: (
                <OverviewPanel
                  filters={filters}
                  onChange={update}
                  customReady={query !== null}
                  overview={overview}
                />
              ),
            },
            { key: "all", label: t("ovTabAll"), panel: <AllReports /> },
          ]}
        />
      )}
    </Page>
  );
}

function AllReports() {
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
    <>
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
    </>
  );
}
