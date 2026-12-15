/** The monthly attendance report (attendance.report.view): a month per person, department or branch
 * for the people in the viewer's scope, and the same CSV the web downloads, handed to the system
 * share sheet. */
import { attendanceReportMonthly, attendanceReportMonthlyExport } from "@orgflow/api-client";
import { ChevronLeft, ChevronRight, FileText, Share2 } from "lucide-react-native";
import { useState } from "react";
import { Pressable, Share, StyleSheet, View } from "react-native";

import { call, errorText, useLoad } from "../admin/api";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  StatStrip,
  Txt,
} from "../ui";
import { addMonths, durationText, longDate, monthTitle } from "./model";

type Counts = {
  days_present: number;
  days_late: number;
  days_absent: number;
  days_on_leave: number;
  worked_minutes: number;
};
type Row = Counts & {
  employee?: { id: string; employee_code: string; full_name: string };
  department?: { id: string; name: string } | null;
  branch?: { id: string; name: string } | null;
  employees?: number;
};

const nowMonth = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
};

export function AttendanceReport() {
  const theme = useTheme();
  const [month, setMonth] = useState(nowMonth);
  const [group, setGroup] = useState("employee");
  const loaded = useLoad(
    () => call(attendanceReportMonthly({ query: { month, group } })),
    `${month}|${group}`,
  );
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState("");
  const data = loaded.data as unknown as {
    rows: Row[];
    totals: Counts & { employees: number };
    through: string;
  } | null;
  const newest = nowMonth();

  async function share() {
    setSharing(true);
    setError("");
    const result = await call(attendanceReportMonthlyExport({ query: { month, group } }));
    setSharing(false);
    if (!result.ok || typeof result.data !== "string") {
      setError(result.ok ? t("attReportShareFailed") : errorText(result));
      return;
    }
    try {
      await Share.share({ message: result.data, title: `attendance-${month}-${group}.csv` });
    } catch {
      setError(t("attReportShareFailed"));
    }
  }

  const titleOf = (r: Row): string =>
    r.employee
      ? r.employee.full_name
      : group === "department"
        ? (r.department?.name ?? t("attReportNoDepartment"))
        : (r.branch?.name ?? t("attReportNoBranch"));

  return (
    <Screen testID="att-report">
      <View style={styles.nav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("attPrevMonth")}
          onPress={() => setMonth(addMonths(month, -1))}
          style={styles.navButton}
          testID="att-report-prev"
        >
          <ChevronLeft size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
        <Txt variant="sectionTitle" testID="att-report-month" accessibilityRole="header">
          {monthTitle(month)}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("attNextMonth")}
          accessibilityState={{ disabled: month >= newest }}
          disabled={month >= newest}
          onPress={() => setMonth(addMonths(month, 1))}
          style={[styles.navButton, month >= newest && styles.dim]}
          testID="att-report-next"
        >
          <ChevronRight size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
      </View>
      <SegmentedControl
        value={group}
        onChange={setGroup}
        segments={[
          { key: "employee", label: t("attReportGroupEmployee"), testID: "att-group-employee" },
          {
            key: "department",
            label: t("attReportGroupDepartment"),
            testID: "att-group-department",
          },
          { key: "branch", label: t("attReportGroupBranch"), testID: "att-group-branch" },
        ]}
      />

      {loaded.loading && !data ? (
        <SkeletonRows count={4} />
      ) : loaded.failed && !data ? (
        <View style={styles.gap}>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </View>
      ) : data ? (
        <>
          <StatStrip
            testID="att-report-totals"
            stats={[
              { key: "people", label: t("attReportTotalPeople"), value: data.totals.employees },
              { key: "present", label: t("attSummaryPresent"), value: data.totals.days_present },
              { key: "late", label: t("attSummaryLate"), value: data.totals.days_late },
              { key: "absent", label: t("attSummaryAbsent"), value: data.totals.days_absent },
            ]}
          />
          {data.through ? (
            <Txt variant="caption" tone="muted">
              {t("attReportThrough", { date: longDate(data.through) })}
            </Txt>
          ) : null}
          <SectionCard padded={false} testID="att-report-rows">
            {data.rows.length === 0 ? (
              <EmptyState icon={FileText} title={t("attReportEmpty")} testID="att-report-empty" />
            ) : (
              <ListGroup>
                {data.rows.map((r, index) => (
                  <ListRow
                    key={r.employee?.id ?? r.department?.id ?? r.branch?.id ?? `none-${index}`}
                    title={titleOf(r)}
                    subtitle={[
                      r.employees !== undefined
                        ? t("attReportRowEmployees", { count: r.employees })
                        : "",
                      t("attReportRow", {
                        present: r.days_present,
                        late: r.days_late,
                        absent: r.days_absent,
                        leave: r.days_on_leave,
                      }),
                      durationText(r.worked_minutes),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    chevron={false}
                    testID={`att-report-row-${r.employee?.employee_code ?? index}`}
                  />
                ))}
              </ListGroup>
            )}
          </SectionCard>
        </>
      ) : null}
      <ErrorText testID="att-report-error">{error}</ErrorText>
      <Button
        label={t("attReportShare")}
        kind="tonal"
        icon={Share2}
        busy={sharing}
        onPress={() => void share()}
        testID="att-report-share"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  navButton: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.4 },
  gap: { gap: space.md },
});
