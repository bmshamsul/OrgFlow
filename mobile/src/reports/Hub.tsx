/** The Reports hub on the phone: every report the server lists for the person, grouped by module.
 * A report that has a phone screen opens it; the others say they are on the web. */
import { FileBarChart } from "lucide-react-native";
import { router } from "expo-router";
import { useMemo, useState } from "react";

import { useLoad } from "../admin/api";
import { t } from "../strings";
import {
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SearchField,
  SectionCard,
  SkeletonRows,
  Button,
} from "../ui";
import { loadReports } from "./api";
import { MOBILE_ROUTES, type ReportDescriptor } from "./model";

export function ReportsHub() {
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
    <Screen testID="reports-hub" refreshing={false} onRefresh={loaded.reload}>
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
    </Screen>
  );
}
