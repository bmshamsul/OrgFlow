/** The Reports hub on the phone: every report the server lists for the person, grouped by module.
 * A report that has a phone screen opens it; the others say they are on the web. */
import { FileBarChart } from "lucide-react-native";
import { router } from "expo-router";
import { useMemo, useState } from "react";

import { OverviewView } from "../overview/Overview";
import { mayOpenOverview } from "../overview/model";
import { useSession } from "../SessionContext";

import { useLoad } from "../admin/api";
import { t } from "../strings";
import {
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SearchField,
  SegmentedControl,
  SectionCard,
  SkeletonRows,
  Button,
} from "../ui";
import { loadReports } from "./api";
import { MOBILE_ROUTES, type ReportDescriptor } from "./model";

export function ReportsHub() {
  const [tab, setTab] = useState<"overview" | "all">("overview");
  const { me } = useSession();
  const [refused, setDenied] = useState(false);
  const denied = refused || !mayOpenOverview(me);
  const showing = denied ? "all" : tab;
  return (
    <Screen
      testID={showing === "all" ? "reports-hub" : "reports-overview"}
      header={
        denied ? undefined : (
          <SegmentedControl
            segments={[
              { key: "overview", label: t("ovTabOverview"), testID: "reports-tab-overview" },
              { key: "all", label: t("ovTabAll"), testID: "reports-tab-all" },
            ]}
            value={tab}
            onChange={(key) => setTab(key as "overview" | "all")}
          />
        )
      }
    >
      {showing === "overview" ? <OverviewView onDenied={() => setDenied(true)} /> : <ReportList />}
    </Screen>
  );
}

function ReportList() {
  const loaded = useLoad(loadReports, "reports");
  const [search, setSearch] = useState("");
  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const found = (loaded.data ?? []).filter(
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
  }, [loaded.data, search]);

  return (
    <>
      {loaded.loading && !loaded.data ? (
        <SkeletonRows count={4} />
      ) : loaded.failed && !loaded.data ? (
        <>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </>
      ) : (loaded.data ?? []).length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("rptNone")} testID="reports-empty" />
      ) : (
        <>
          <SearchField
            value={search}
            onChangeText={setSearch}
            placeholder={t("rptSearch")}
            testID="reports-search"
          />
          {groups.length === 0 ? (
            <EmptyState icon={FileBarChart} title={t("rptNoMatch")} testID="reports-no-match" />
          ) : (
            groups.map(([key, group]) => (
              <SectionCard key={key} title={group.name} padded={false} testID={`reports-${key}`}>
                <ListGroup>
                  {group.items.map((report) => {
                    const route = MOBILE_ROUTES[report.key];
                    return (
                      <ListRow
                        key={report.key}
                        icon={FileBarChart}
                        title={report.title}
                        subtitle={route ? report.description : t("rptWebOnly")}
                        chevron={Boolean(route)}
                        onPress={route ? () => router.push(route as never) : undefined}
                        testID={`open-report-${report.key}`}
                      />
                    );
                  })}
                </ListGroup>
              </SectionCard>
            ))
          )}
        </>
      )}
    </>
  );
}
