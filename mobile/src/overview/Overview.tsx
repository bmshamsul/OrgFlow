/** The Company overview on the phone: filters, key figure cards in two columns, then the sections
 * with their chart, one plain sentence and a link to the detailed report. */
import { router } from "expo-router";
import { ArrowDown, ArrowUp, BarChart3, Minus } from "lucide-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useLoad } from "../admin/api";
import { longDay } from "../format";
import { t, type MessageKey } from "../strings";
import { radius, space, useTheme } from "../theme";
import {
  Button,
  DateField,
  EmptyState,
  ErrorText,
  FilterChip,
  Notice,
  Picker,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  Txt,
} from "../ui";
import { loadOverview } from "./api";
import { OverviewChartView, Sparkline } from "./Charts";
import {
  GROUPS,
  NO_FILTERS,
  PERIODS,
  cardValue,
  changeOf,
  fullValue,
  pathOptions,
  screenForLink,
  toQuery,
  type CompanyOverview,
  type OverviewCard,
  type OverviewFilters,
} from "./model";

const PERIOD_LABEL: Record<(typeof PERIODS)[number], MessageKey> = {
  month: "ovMonth",
  quarter: "ovQuarter",
  year: "ovYear",
  custom: "ovCustom",
};

function openReport(link: string) {
  const screen = screenForLink(link);
  if (screen) router.push(screen as never);
}

function Marker({ direction, color }: { direction: string; color: string }) {
  const Icon = direction === "up" ? ArrowUp : direction === "down" ? ArrowDown : Minus;
  return <Icon size={14} color={color} strokeWidth={2.25} />;
}

function KpiCard({ card, period }: { card: OverviewCard; period: string }) {
  const theme = useTheme();
  const change = changeOf(card, period);
  const color =
    change.tone === "good"
      ? theme.success
      : change.tone === "bad"
        ? theme.danger
        : theme.textSecondary;
  const linked = screenForLink(card.link) !== null;
  const spoken = fullValue(card.value, card.unit, card.currency);
  return (
    <Pressable
      accessibilityRole={linked ? "button" : "summary"}
      accessibilityLabel={`${t(linked ? "ovCardAria" : "ovCardAriaNoLink", { label: card.label, value: spoken })}. ${change.aria}`}
      onPress={linked ? () => openReport(card.link) : undefined}
      testID={`ov-card-${card.key}`}
      android_ripple={{ color: theme.ripple }}
      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      <Txt variant="caption" tone="secondary" numberOfLines={2}>
        {card.label}
      </Txt>
      <Txt variant="pageTitle" style={styles.value} testID={`ov-value-${card.key}`}>
        {cardValue(card)}
      </Txt>
      {card.of !== null ? (
        <Txt variant="caption" tone="secondary">
          {t("ovOf", { n: fullValue(card.of, card.unit, card.currency) })}
        </Txt>
      ) : null}
      <View style={styles.change}>
        <Marker direction={change.direction} color={color} />
        <Txt variant="caption" style={[styles.changeText, { color }]}>
          {change.text}
        </Txt>
      </View>
      <Sparkline name={card.label} values={card.trend} unit={card.unit} currency={card.currency} />
    </Pressable>
  );
}

export function OverviewView({ onDenied }: { onDenied?: () => void }) {
  const [filters, setFilters] = useState<OverviewFilters>(NO_FILTERS);
  const [picking, setPicking] = useState<"branch" | "department" | null>(null);
  const query = toQuery(filters);
  const loaded = useLoad<CompanyOverview>(
    async () => {
      const outcome = await loadOverview(filters);
      if (!outcome.ok && outcome.status === 403) onDenied?.();
      return outcome;
    },
    JSON.stringify(query),
    query !== null,
  );
  const data = loaded.data;
  const offices = (data?.filter_choices.branches ?? []).map((b) => ({ key: b.id, label: b.name }));
  const departments = pathOptions(data?.filter_choices.departments ?? []);
  const patch = (next: Partial<OverviewFilters>) => setFilters((f) => ({ ...f, ...next }));
  const filtered = Boolean(filters.branch || filters.department || filters.period !== "month");
  const customInvalid = Boolean(
    filters.period === "custom" && filters.from && filters.to && query === null,
  );
  const nameOf = (id: string, options: { key: string; label: string }[], fallback?: string) =>
    options.find((o) => o.key === id)?.label ?? fallback ?? "";

  return (
    <View style={styles.root} testID="overview">
      <SegmentedControl
        segments={PERIODS.map((p) => ({
          key: p,
          label: t(PERIOD_LABEL[p]),
          testID: `ov-period-${p}`,
        }))}
        value={filters.period}
        onChange={(key) => patch({ period: key as OverviewFilters["period"] })}
      />
      {filters.period === "custom" ? (
        <>
          <DateField
            label={t("ovFrom")}
            value={filters.from}
            onChange={(from) => patch({ from })}
            testID="ov-from"
          />
          <DateField
            label={t("ovTo")}
            value={filters.to}
            onChange={(to) => patch({ to })}
            error={customInvalid ? t("ovCustomInvalid") : undefined}
            testID="ov-to"
          />
        </>
      ) : null}
      <View style={styles.chips}>
        {offices.length > 0 || filters.branch ? (
          <FilterChip
            label={t("ovOffice")}
            value={nameOf(filters.branch, offices, data?.filters_applied.branch?.name)}
            onPress={() => setPicking("branch")}
            testID="ov-office"
          />
        ) : null}
        {departments.length > 0 || filters.department ? (
          <FilterChip
            label={t("ovDepartment")}
            value={nameOf(filters.department, departments, data?.filters_applied.department?.name)}
            onPress={() => setPicking("department")}
            testID="ov-department"
          />
        ) : null}
        {filtered ? (
          <FilterChip
            label={t("ovClear")}
            onPress={() => setFilters(NO_FILTERS)}
            testID="ov-clear"
          />
        ) : null}
      </View>
      <Picker
        visible={picking === "branch"}
        title={t("ovOffice")}
        options={offices}
        selected={filters.branch || null}
        clearLabel={t("ovAllOffices")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setPicking(null);
          patch({ branch: key ?? "" });
        }}
      />
      <Picker
        visible={picking === "department"}
        title={t("ovDepartment")}
        options={departments}
        selected={filters.department || null}
        clearLabel={t("ovAllDepartments")}
        onClose={() => setPicking(null)}
        onSelect={(key) => {
          setPicking(null);
          patch({ department: key ?? "" });
        }}
      />

      {query === null ? (
        <Txt variant="secondary" tone="secondary" testID="ov-custom-hint">
          {t("ovCustomHint")}
        </Txt>
      ) : data ? (
        <Txt variant="caption" tone="secondary">
          {t("ovPeriodNow", {
            label: data.period.label,
            from: longDay(data.period.from) ?? "",
            to: longDay(data.period.to) ?? "",
          })}
        </Txt>
      ) : null}

      {loaded.failed && !data ? (
        <>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} testID="ov-retry" />
        </>
      ) : loaded.loading && !data ? (
        <SkeletonRows count={4} />
      ) : data && data.cards.length === 0 && data.sections.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title={t("ovEmptyTitle")}
          body={t("ovEmptyBody")}
          testID="ov-empty"
        />
      ) : data ? (
        <>
          {data.unavailable.length > 0 ? <Notice>{t("ovPartial")}</Notice> : null}
          {data.cards.length > 0 ? (
            <View style={styles.grid} testID="ov-cards">
              {data.cards.map((card) => (
                <View key={card.key} style={styles.cell}>
                  <KpiCard card={card} period={data.period.key} />
                </View>
              ))}
            </View>
          ) : null}
          {GROUPS.map((group) => {
            const items = data.sections.filter((s) => s.key === group);
            if (items.length === 0) return null;
            return (
              <View key={group} style={styles.group} testID={`ov-group-${group}`}>
                <Txt variant="sectionTitle" accessibilityRole="header">
                  {t(`ovGroup_${group}` as MessageKey)}
                </Txt>
                {items.map((section) => {
                  const screen = screenForLink(section.link);
                  return (
                    <SectionCard
                      key={section.id}
                      title={section.title}
                      testID={`ov-section-${section.id}`}
                    >
                      <View style={styles.section}>
                        <Txt variant="body">{section.sentence}</Txt>
                        <OverviewChartView
                          name={section.title}
                          chart={section.chart}
                          testID={`ov-chart-${section.id}`}
                        />
                        {screen ? (
                          <Pressable
                            accessibilityRole="link"
                            accessibilityLabel={`${t("ovSeeFull")}: ${section.title}`}
                            onPress={() => openReport(section.link)}
                            testID={`ov-link-${section.id}`}
                            hitSlop={8}
                          >
                            <Txt variant="label" tone="primary">
                              {t("ovSeeFull")}
                            </Txt>
                          </Pressable>
                        ) : (
                          <Txt variant="caption" tone="muted" testID={`ov-web-${section.id}`}>
                            {t("ovWebOnly")}
                          </Txt>
                        )}
                      </View>
                    </SectionCard>
                  );
                })}
              </View>
            );
          })}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.lg },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -space.xs },
  cell: { width: "50%", padding: space.xs },
  card: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.card,
    padding: space.md,
    gap: 4,
    minHeight: 120,
  },
  value: { fontVariant: ["tabular-nums"] },
  change: { flexDirection: "row", alignItems: "center", gap: 4 },
  changeText: { flex: 1 },
  group: { gap: space.md },
  section: { gap: space.md },
});
