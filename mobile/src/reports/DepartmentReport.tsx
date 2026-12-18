/** RPT-10 on the phone: one department at a glance. The screen shows only what the server sent:
 * a module that is off, or a figure the person may not see, is not there. */
import { ChevronLeft, ChevronRight, FileBarChart } from "lucide-react-native";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, Share, StyleSheet, View } from "react-native";

import { addMonths, monthTitle } from "../attendance/model";
import { errorText, useLoad } from "../admin/api";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { useTheme } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  SkeletonRows,
  Txt,
} from "../ui";
import {
  exportDepartmentReport,
  loadDepartmentChoices,
  loadDepartmentReport,
  loadReports,
} from "./api";
import { MOBILE_ROUTES, figureText, nowMonth } from "./model";

export function DepartmentReport() {
  const theme = useTheme();
  const { me } = useSession();
  const newest = nowMonth(me?.organization?.timezone);
  const [month, setMonth] = useState(newest);
  const [chosen, setChosen] = useState("");
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const choices = useLoad(loadDepartmentChoices, "department-choices");
  const list = useMemo(() => choices.data ?? [], [choices.data]);
  // One department in reach: open it without asking.
  const department = chosen || (list.length === 1 ? (list[0]?.id ?? "") : "");
  const hub = useLoad(loadReports, "reports");

  const loaded = useLoad(
    () => loadDepartmentReport(department, month),
    `${department}|${month}`,
    Boolean(department),
  );
  const data = department ? loaded.data : null;
  const open = new Set(
    (hub.data ?? []).map((r) => MOBILE_ROUTES[r.key]).filter((r): r is string => Boolean(r)),
  );

  async function share() {
    setError("");
    const result = await exportDepartmentReport(department, month);
    if (!result.ok || typeof result.data !== "string") {
      setError(result.ok ? t("rptShareFailed") : errorText(result));
      return;
    }
    try {
      await Share.share({ message: result.data, title: `department-${month}.csv` });
    } catch {
      setError(t("rptShareFailed"));
    }
  }

  return (
    <Screen testID="department-report" refreshing={false} onRefresh={loaded.reload}>
      <PickerField
        label={t("rptDepartmentPick")}
        value={list.find((d) => d.id === department)?.name ?? ""}
        placeholder={t("rptDepartmentPlaceholder")}
        onPress={() => setPicking(true)}
        testID="report-department"
      />
      <Picker
        visible={picking}
        title={t("rptDepartmentPick")}
        options={list.map((d) => ({ key: d.id, label: d.name, detail: d.code || undefined }))}
        selected={department || null}
        onClose={() => setPicking(false)}
        onSelect={(key) => {
          setPicking(false);
          if (key) setChosen(key);
        }}
      />
      <View style={styles.nav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("rptPrevMonth")}
          onPress={() => setMonth(addMonths(month, -1))}
          style={styles.navButton}
          testID="report-prev"
        >
          <ChevronLeft size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
        <Txt variant="sectionTitle" testID="report-month" accessibilityRole="header">
          {monthTitle(month)}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("rptNextMonth")}
          accessibilityState={{ disabled: month >= newest }}
          disabled={month >= newest}
          onPress={() => setMonth(addMonths(month, 1))}
          style={[styles.navButton, month >= newest && styles.dim]}
          testID="report-next"
        >
          <ChevronRight size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
      </View>

      {choices.loading && !choices.data ? (
        <SkeletonRows count={3} />
      ) : choices.failed && !choices.data ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : list.length === 0 ? (
        <EmptyState icon={FileBarChart} title={t("rptDepartmentNone")} testID="report-none" />
      ) : !department ? (
        <EmptyState icon={FileBarChart} title={t("rptDepartmentIntro")} testID="report-intro" />
      ) : loaded.loading && !data ? (
        <SkeletonRows count={4} />
      ) : loaded.failed && !data ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : data ? (
        <>
          <View testID="report-header">
            <Txt variant="sectionTitle">{data.department.name}</Txt>
            <Txt variant="secondary" tone="secondary">
              {data.department.head
                ? t("rptDepartmentHead", { name: data.department.head.full_name })
                : t("rptDepartmentNoHead")}
              {data.includes_sub_departments ? ` · ${t("rptSubDepartments")}` : ""}
            </Txt>
          </View>
          {data.unavailable.length > 0 ? (
            <Notice testID="report-unavailable">
              {t("rptSectionFailed", { modules: data.unavailable.join(", ") })}
            </Notice>
          ) : null}
          {data.sections.map((section) => (
            <SectionCard
              key={section.key}
              title={section.title}
              padded={false}
              testID={`report-section-${section.key}`}
            >
              <ListGroup>
                {section.figures.map((figure) => (
                  <ListRow
                    key={figure.key}
                    title={figure.label}
                    value={figure.value === null ? t("rptNotAvailable") : figureText(figure)}
                    chevron={false}
                    testID={`figure-${section.key}-${figure.key}`}
                  />
                ))}
                {section.note ? (
                  <ListRow title={section.note} chevron={false} testID={`note-${section.key}`} />
                ) : null}
                {section.path && open.has(section.path) ? (
                  <ListRow
                    title={t("rptOpenModuleReport")}
                    onPress={() => router.push(section.path as never)}
                    testID={`open-${section.key}`}
                  />
                ) : null}
              </ListGroup>
            </SectionCard>
          ))}
        </>
      ) : null}
      <ErrorText testID="report-error">{error}</ErrorText>
      {data ? (
        <Button
          label={t("rptShareCsv")}
          kind="tonal"
          onPress={() => void share()}
          testID="report-share"
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  navButton: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.4 },
});
