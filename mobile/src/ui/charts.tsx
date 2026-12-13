/** At-a-glance charts for the Home dashboard, drawn with react-native-svg: a row of headline
 * numbers, a horizontal bar list and a 12-month column chart. Each chart has one accessibility
 * label that reads the values aloud. */
import { Pressable, StyleSheet, View } from "react-native";
import Svg, { Rect } from "react-native-svg";

import { radius, space, useTheme } from "../theme";
import { Txt } from "./text";

export type Stat = { key: string; label: string; value: number | string };

/** Headline numbers in one bordered strip (value above, label below), separated by hairlines. */
export function StatStrip({ stats, testID }: { stats: Stat[]; testID?: string }) {
  const theme = useTheme();
  return (
    <View
      testID={testID}
      style={[styles.strip, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      {stats.map((stat, index) => (
        <View
          key={stat.key}
          accessible
          accessibilityLabel={`${stat.label}: ${stat.value}`}
          style={[
            styles.stat,
            index > 0 && {
              borderLeftWidth: StyleSheet.hairlineWidth,
              borderLeftColor: theme.border,
            },
          ]}
        >
          <Txt variant="pageTitle" style={styles.statValue}>
            {String(stat.value)}
          </Txt>
          <Txt variant="caption" tone="secondary" numberOfLines={2}>
            {stat.label}
          </Txt>
        </View>
      ))}
    </View>
  );
}

export type BarRow = {
  key: string;
  label: string;
  value: number;
  /** Draws the bar in the neutral colour (for the "Others" row). */
  muted?: boolean;
  onPress?: () => void;
  testID?: string;
};

/** A compact horizontal bar list: label and count above a thin bar scaled to the largest value. */
export function BarList({ rows }: { rows: BarRow[] }) {
  const theme = useTheme();
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <View style={styles.bars}>
      {rows.map((row) => {
        const pct = Math.max(row.value > 0 ? 2 : 0, (row.value / max) * 100);
        const content = (
          <>
            <View style={styles.barText}>
              <Txt variant="secondary" numberOfLines={1} style={styles.barLabel}>
                {row.label}
              </Txt>
              <Txt variant="label" style={styles.num}>
                {row.value}
              </Txt>
            </View>
            <Svg width="100%" height={8} accessibilityElementsHidden>
              <Rect width="100%" height={8} rx={4} fill={theme.surfaceMuted} />
              <Rect
                width={`${pct}%`}
                height={8}
                rx={4}
                fill={row.muted ? theme.borderStrong : theme.primary}
              />
            </Svg>
          </>
        );
        return row.onPress ? (
          <Pressable
            key={row.key}
            accessibilityRole="button"
            accessibilityLabel={`${row.label}: ${row.value}`}
            onPress={row.onPress}
            testID={row.testID}
            android_ripple={{ color: theme.ripple }}
            style={styles.bar}
          >
            {content}
          </Pressable>
        ) : (
          <View
            key={row.key}
            accessible
            accessibilityLabel={`${row.label}: ${row.value}`}
            style={styles.bar}
            testID={row.testID}
          >
            {content}
          </View>
        );
      })}
    </View>
  );
}

export type Column = { key: string; initial: string; value: number; spoken: string };

const CHART_HEIGHT = 72;

/** Twelve columns with a month initial under each; the latest column is the strong one. */
export function ColumnChart({
  columns,
  label,
  testID,
}: {
  columns: Column[];
  label: string;
  testID?: string;
}) {
  const theme = useTheme();
  const max = Math.max(1, ...columns.map((c) => c.value));
  const slot = 100 / Math.max(1, columns.length);
  return (
    <View accessible accessibilityLabel={label} testID={testID} style={styles.columns}>
      <Svg width="100%" height={CHART_HEIGHT} accessibilityElementsHidden>
        <Rect y={CHART_HEIGHT - 1} width="100%" height={1} fill={theme.border} />
        {columns.map((column, index) => {
          const height =
            column.value > 0 ? Math.max(4, (column.value / max) * (CHART_HEIGHT - 8)) : 2;
          return (
            <Rect
              key={column.key}
              x={`${index * slot + slot * 0.2}%`}
              y={CHART_HEIGHT - 1 - height}
              width={`${slot * 0.6}%`}
              height={height}
              rx={2}
              fill={theme.primary}
              fillOpacity={column.value === 0 ? 0.25 : index === columns.length - 1 ? 1 : 0.55}
            />
          );
        })}
      </Svg>
      <View style={styles.initials}>
        {columns.map((column) => (
          <Txt
            key={column.key}
            variant="caption"
            tone="muted"
            allowFontScaling={false}
            style={styles.initial}
          >
            {column.initial}
          </Txt>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: radius.card,
    overflow: "hidden",
  },
  stat: { flex: 1, paddingHorizontal: space.md, paddingVertical: space.md, gap: 2 },
  statValue: { fontVariant: ["tabular-nums"] },
  bars: { gap: space.md },
  bar: { gap: 6, minHeight: 40, justifyContent: "center" },
  barText: { flexDirection: "row", alignItems: "baseline", gap: space.md },
  barLabel: { flex: 1 },
  num: { fontVariant: ["tabular-nums"] },
  columns: { gap: 6 },
  initials: { flexDirection: "row" },
  initial: { flex: 1, textAlign: "center" },
});
