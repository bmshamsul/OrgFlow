/** A month of attendance: headline counts, a calendar with one coloured cell per day, and the
 * records of the chosen day. Used for the person's own month and for an employee's profile (the
 * caller supplies the load and the actions). */
import { ChevronLeft, ChevronRight } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useLoad, type Outcome } from "../admin/api";
import { t } from "../strings";
import { radius, space, useTheme, type Palette } from "../theme";
import {
  Button,
  Chip,
  ErrorText,
  SectionCard,
  SkeletonRows,
  StatStrip,
  StatusPill,
  Txt,
} from "../ui";
import {
  addMonths,
  classLabel,
  clock,
  durationText,
  explanationStatusLabel,
  hasRuleNote,
  kindLabel,
  longDate,
  monthGrid,
  monthOf,
  monthTitle,
  outcomeLabel,
  outcomeTone,
  sourceLabel,
  spokenDate,
  statusLabel,
  statusTone,
  type AttRecord,
  type Day,
  type History,
  type StatusTone,
} from "./model";

const WEEKDAY_LETTERS = ["M", "T", "W", "T", "F", "S", "S"];

function toneColors(theme: Palette, tone: StatusTone): { fg: string; bg: string } {
  switch (tone) {
    case "success":
      return { fg: theme.success, bg: theme.successSubtle };
    case "warning":
      return { fg: theme.warning, bg: theme.warningSubtle };
    case "danger":
      return { fg: theme.danger, bg: theme.dangerSubtle };
    case "info":
      return { fg: theme.primary, bg: theme.primarySubtle };
    default:
      return { fg: theme.textMuted, bg: theme.surfaceMuted };
  }
}

const LEGEND = ["present", "late", "incomplete", "absent", "on_leave", "holiday"] as const;

export function RecordLines({ records, zone }: { records: AttRecord[]; zone: string }) {
  const theme = useTheme();
  if (records.length === 0)
    return (
      <Txt variant="body" tone="secondary" testID="att-day-no-records">
        {t("attDayNoRecords")}
      </Txt>
    );
  return (
    <View style={styles.records}>
      {records.map((r) => (
        <View
          key={r.id}
          style={[styles.record, { borderColor: theme.border }, r.superseded && styles.dim]}
          testID={`att-record-${r.id}`}
        >
          <Txt variant="body" style={r.superseded ? styles.struck : undefined}>
            {t("attRecordLine", {
              in: clock(r.check_in_at, zone),
              out: r.check_out_at ? clock(r.check_out_at, zone) : t("attNowOpen"),
            })}
          </Txt>
          <View style={styles.chips}>
            {r.late ? <Chip label={t("attLateFlag")} /> : null}
            {r.early_leave ? <Chip label={t("attEarlyFlag")} /> : null}
            {r.outside_geofence ? <Chip label={t("attOutsideArea")} /> : null}
            {r.stale ? (
              <Chip label={t("attStaleFlag")} />
            ) : r.offline ? (
              <Chip label={t("attOfflineFlag")} />
            ) : null}
            {r.auto_closed ? <Chip label={t("attAutoClosed")} /> : null}
            {r.superseded ? <Chip label={t("attSuperseded")} /> : null}
          </View>
          <Txt variant="secondary" tone="secondary">
            {t("attRecordSource", { source: sourceLabel(r.source) })}
          </Txt>
          {r.note ? (
            <Txt variant="secondary" tone="secondary">
              {t("attRecordNote", { note: r.note })}
            </Txt>
          ) : null}
        </View>
      ))}
    </View>
  );
}

/** What the rules made of the day: its class, what it means for pay, and the explanations. */
function RuleNote({ day }: { day: Day }) {
  const kinds = ["very_late", "early_leave"];
  const sent = (day.explanations ?? []).filter((e) => kinds.includes(e.kind));
  return (
    <View style={styles.detail} testID="att-rules">
      <View style={styles.chips}>
        <Chip label={classLabel(day.classification)} />
        {day.outcome ? (
          <StatusPill label={outcomeLabel(day.outcome)} tone={outcomeTone(day.outcome)} />
        ) : null}
      </View>
      {(day.late_minutes ?? 0) > 0 &&
      ["late", "very_late", "both"].includes(day.classification ?? "") ? (
        <Txt variant="secondary" tone="secondary">
          {t("attLateBy", { minutes: day.late_minutes ?? 0 })}
        </Txt>
      ) : null}
      {(day.early_minutes ?? 0) > 0 &&
      ["early_leave", "both"].includes(day.classification ?? "") ? (
        <Txt variant="secondary" tone="secondary">
          {t("attEarlyBy", { minutes: day.early_minutes ?? 0 })}
        </Txt>
      ) : null}
      {sent.map((e) => (
        <Txt key={e.id} variant="secondary" tone="secondary" testID={`att-explanation-${e.kind}`}>
          {t("attExplanationLine", {
            kind: kindLabel(e.kind),
            status: explanationStatusLabel(e.status),
          })}
          {e.status === "rejected" && e.note ? ` "${e.note}"` : ""}
        </Txt>
      ))}
      {(day.needs_explanation ?? []).length > 0 && day.explain_by ? (
        <Txt variant="secondary" tone="secondary" testID="att-explain-by">
          {t("attExplainBy", { date: longDate(day.explain_by) })}
        </Txt>
      ) : null}
    </View>
  );
}

export function DayDetail({ day, zone, actions }: { day: Day; zone: string; actions?: ReactNode }) {
  const shift = day.shift;
  return (
    <SectionCard title={longDate(day.date)} testID="att-day-detail">
      <View style={styles.detail}>
        <View style={styles.chips}>
          <StatusPill label={statusLabel(day.status)} tone={statusTone(day.status)} />
          {day.off_day_work ? <Chip label={t("attOffDayWork")} /> : null}
          {day.adjusted ? <Chip label={t("attAdjusted")} /> : null}
          {day.flagged ? <Chip label={t("attFlagged")} /> : null}
        </View>
        {shift ? (
          <Txt variant="secondary" tone="secondary">
            {t("attDayShift", { name: shift.name, start: shift.start_time, end: shift.end_time })}
          </Txt>
        ) : null}
        {hasRuleNote(day) ? <RuleNote day={day} /> : null}
        {day.worked_minutes > 0 ? (
          <Txt variant="secondary" tone="secondary" testID="att-day-worked">
            {t("attDayWorked", { duration: durationText(day.worked_minutes) })}
          </Txt>
        ) : null}
        <Txt variant="label" tone="secondary">
          {t("attDayRecords")}
        </Txt>
        <RecordLines records={day.records ?? []} zone={zone} />
        {actions}
      </View>
    </SectionCard>
  );
}

export function MonthView({
  load,
  scope,
  zone,
  today,
  actions,
}: {
  /** Loads a month ("2026-12"); ``scope`` changes when the person changes. */
  load: (month: string) => Promise<Outcome<History>>;
  scope: string;
  zone: string;
  /** Today's date in the organization (the newest month shown). */
  today: string;
  actions?: (day: Day) => ReactNode;
}) {
  const theme = useTheme();
  const [month, setMonth] = useState(() => monthOf(today));
  const [chosen, setChosen] = useState<string | null>(null);
  const loaded = useLoad(() => load(month), `${scope}|${month}`);
  const history = loaded.data;
  const byDate = new Map((history?.days ?? []).map((d) => [d.date, d] as const));
  const selected = chosen ? (byDate.get(chosen) ?? null) : null;
  const newest = monthOf(today);
  const counts = history?.summary ?? {};

  return (
    <>
      <View style={styles.nav}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("attPrevMonth")}
          onPress={() => {
            setChosen(null);
            setMonth(addMonths(month, -1));
          }}
          style={styles.navButton}
          testID="att-month-prev"
        >
          <ChevronLeft size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
        <Txt variant="sectionTitle" testID="att-month-title" accessibilityRole="header">
          {monthTitle(month)}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("attNextMonth")}
          accessibilityState={{ disabled: month >= newest }}
          disabled={month >= newest}
          onPress={() => {
            setChosen(null);
            setMonth(addMonths(month, 1));
          }}
          style={[styles.navButton, month >= newest && styles.dim]}
          testID="att-month-next"
        >
          <ChevronRight size={24} strokeWidth={1.75} color={theme.text} />
        </Pressable>
      </View>

      {loaded.loading && !history ? (
        <SkeletonRows count={4} />
      ) : loaded.failed && !history ? (
        <View style={styles.detail}>
          <ErrorText testID="att-month-failed">{t("attMonthFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </View>
      ) : history ? (
        <>
          <StatStrip
            testID="att-summary"
            stats={[
              { key: "present", label: t("attSummaryPresent"), value: counts.days_present ?? 0 },
              { key: "late", label: t("attSummaryLate"), value: counts.days_late ?? 0 },
              { key: "absent", label: t("attSummaryAbsent"), value: counts.days_absent ?? 0 },
              { key: "leave", label: t("attSummaryLeave"), value: counts.days_on_leave ?? 0 },
              {
                key: "worked",
                label: t("attSummaryWorked"),
                value: durationText(counts.worked_minutes ?? 0),
              },
            ]}
          />
          <SectionCard testID="att-calendar">
            <View style={styles.week}>
              {WEEKDAY_LETTERS.map((letter, index) => (
                <Txt key={index} variant="caption" tone="muted" style={styles.weekday}>
                  {letter}
                </Txt>
              ))}
            </View>
            {monthGrid(month).map((week, row) => (
              <View key={row} style={styles.week}>
                {week.map((date, col) => {
                  if (!date) return <View key={col} style={styles.cell} />;
                  const day = byDate.get(date);
                  const colors = day ? toneColors(theme, statusTone(day.status)) : null;
                  const isChosen = chosen === date;
                  const label = day
                    ? `${spokenDate(date)}, ${statusLabel(day.status)}`
                    : spokenDate(date);
                  return (
                    <Pressable
                      key={col}
                      accessibilityRole="button"
                      accessibilityLabel={label}
                      accessibilityState={{ selected: isChosen, disabled: !day }}
                      disabled={!day}
                      onPress={() => setChosen(date)}
                      testID={`att-day-${date}`}
                      style={[
                        styles.cell,
                        styles.dayCell,
                        {
                          backgroundColor: colors?.bg ?? "transparent",
                          borderColor: isChosen ? theme.primary : "transparent",
                        },
                      ]}
                    >
                      <Txt
                        variant="label"
                        style={{ color: colors ? colors.fg : theme.textMuted }}
                        numberOfLines={1}
                      >
                        {Number(date.slice(8))}
                      </Txt>
                    </Pressable>
                  );
                })}
              </View>
            ))}
            <View style={styles.legend} accessibilityLabel={t("attLegend")}>
              {LEGEND.map((status) => {
                const colors = toneColors(theme, statusTone(status));
                return (
                  <View key={status} style={styles.legendItem}>
                    <View style={[styles.swatch, { backgroundColor: colors.fg }]} />
                    <Txt variant="caption" tone="secondary">
                      {statusLabel(status)}
                    </Txt>
                  </View>
                );
              })}
            </View>
          </SectionCard>

          {selected ? (
            <DayDetail day={selected} zone={zone} actions={actions?.(selected)} />
          ) : (
            <Txt variant="secondary" tone="muted" testID="att-pick-day">
              {t("attPickDay")}
            </Txt>
          )}
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  navButton: { width: 48, height: 48, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.4 },
  struck: { textDecorationLine: "line-through" },
  week: { flexDirection: "row", gap: space.xs, marginBottom: space.xs },
  weekday: { flex: 1, textAlign: "center" },
  cell: { flex: 1, height: 44 },
  dayCell: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
    borderWidth: 2,
  },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: space.md, marginTop: space.md },
  legendItem: { flexDirection: "row", alignItems: "center", gap: space.xs },
  swatch: { width: 10, height: 10, borderRadius: 5 },
  detail: { gap: space.md },
  chips: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  records: { gap: space.sm },
  record: {
    gap: space.xs,
    paddingBottom: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
