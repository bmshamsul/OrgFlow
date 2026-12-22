/** Charts of the Company overview, drawn with react-native-svg. Each chart is one image with a
 * spoken summary that holds every value; values are written on the chart as well. The shapes
 * mirror web/src/components/OverviewCharts.tsx. */
import { StyleSheet, View } from "react-native";
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from "react-native-svg";

import { t } from "../strings";
import { useTheme } from "../theme";
import { Txt } from "../ui";
import { useChartColors } from "./colors";
import { fullValue, shortValue, type OverviewChart } from "./model";

const W = 400;
const trunc = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const num = (v: number | null | undefined) => (typeof v === "number" ? v : 0);

export function hasData(chart: OverviewChart): boolean {
  return (
    chart.categories.length > 0 &&
    chart.series.some((s) => s.values.some((v) => typeof v === "number" && v !== 0))
  );
}

function summarize(chart: OverviewChart): string {
  const fmt = (v: number | null) => fullValue(v, chart.unit, chart.currency);
  const items = chart.categories.slice(0, 12).map((category, i) => {
    const parts = chart.series.map((s) =>
      chart.series.length > 1
        ? t("ovSeries", { name: s.name, value: fmt(s.values[i] ?? null) })
        : fmt(s.values[i] ?? null),
    );
    return `${category} ${parts.join(", ")}`;
  });
  const more = chart.categories.length - items.length;
  return more > 0 ? `${items.join("; ")} ${t("ovAndMore", { n: more })}` : items.join("; ");
}

function Legend({ chart }: { chart: OverviewChart }) {
  const colors = useChartColors();
  if (chart.series.length < 2) return null;
  return (
    <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no">
      {chart.series.map((s, i) => (
        <View key={s.name} style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: colors.series[i % 6] }]} />
          <Txt variant="caption" tone="secondary">
            {s.name}
          </Txt>
        </View>
      ))}
    </View>
  );
}

function Frame({
  name,
  chart,
  height,
  testID,
  children,
}: {
  name: string;
  chart: OverviewChart;
  height: number;
  testID?: string;
  children: React.ReactNode;
}) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={t("ovChartSummary", { name, items: summarize(chart) })}
      testID={testID}
      style={styles.frame}
    >
      <Svg
        width="100%"
        viewBox={`0 0 ${W} ${height}`}
        style={{ aspectRatio: W / height }}
        accessibilityElementsHidden
      >
        {children}
      </Svg>
      <Legend chart={chart} />
    </View>
  );
}

export function NoData() {
  return (
    <Txt variant="secondary" tone="secondary" testID="ov-no-data">
      {t("ovNoData")}
    </Txt>
  );
}

type Props = { name: string; chart: OverviewChart; testID?: string };

function useInk() {
  const theme = useTheme();
  return {
    text: theme.textSecondary,
    value: theme.text,
    axis: theme.borderStrong,
    grid: theme.border,
    surface: theme.surface,
  };
}

export function Bars({ name, chart, testID }: Props) {
  const colors = useChartColors();
  const ink = useInk();
  if (!hasData(chart)) return <NoData />;
  const values = chart.categories.map((_, i) => num(chart.series[0]?.values[i]));
  const max = Math.max(1, ...values);
  const row = 40;
  return (
    <Frame name={name} chart={chart} height={chart.categories.length * row + 4} testID={testID}>
      {chart.categories.map((category, i) => {
        const top = i * row + 2;
        const width = Math.max(2, ((values[i] ?? 0) / max) * 300);
        return (
          <G key={`${category}-${i}`}>
            <SvgText x="0" y={top + 12} fontSize="13" fill={ink.text}>
              {trunc(category, 40)}
            </SvgText>
            <Rect x="0" y={top + 18} width={width} height="15" rx="3" fill={colors.series[0]} />
            <SvgText x={width + 6} y={top + 30} fontSize="13" fontWeight="600" fill={ink.value}>
              {shortValue(values[i] ?? 0, chart.unit, chart.currency)}
            </SvgText>
          </G>
        );
      })}
    </Frame>
  );
}

export function StackedBars({ name, chart, testID }: Props) {
  const colors = useChartColors();
  const ink = useInk();
  if (!hasData(chart)) return <NoData />;
  const totals = chart.categories.map((_, i) =>
    chart.series.reduce((sum, s) => sum + num(s.values[i]), 0),
  );
  const max = Math.max(1, ...totals);
  const row = 42;
  return (
    <Frame name={name} chart={chart} height={chart.categories.length * row + 4} testID={testID}>
      {chart.categories.map((category, i) => {
        const top = i * row + 2;
        let x = 0;
        return (
          <G key={`${category}-${i}`}>
            <SvgText x="0" y={top + 12} fontSize="13" fill={ink.text}>
              {trunc(category, 40)}
            </SvgText>
            {chart.series.map((s, k) => {
              const v = num(s.values[i]);
              const w = (v / max) * 300;
              if (v <= 0) return null;
              const at = x;
              x += w;
              return (
                <G key={s.name}>
                  <Rect
                    x={at}
                    y={top + 18}
                    width={Math.max(1, w)}
                    height="17"
                    fill={colors.series[k % 6]}
                    stroke={ink.surface}
                    strokeWidth="1"
                  />
                  {w >= 26 ? (
                    <SvgText
                      x={at + w / 2}
                      y={top + 31}
                      fontSize="11"
                      fontWeight="600"
                      textAnchor="middle"
                      fill={colors.on[k % 6]}
                    >
                      {shortValue(v, chart.unit, chart.currency)}
                    </SvgText>
                  ) : null}
                </G>
              );
            })}
            <SvgText x={x + 6} y={top + 32} fontSize="13" fontWeight="600" fill={ink.value}>
              {shortValue(totals[i] ?? 0, chart.unit, chart.currency)}
            </SvgText>
          </G>
        );
      })}
    </Frame>
  );
}

export function PairedBars({ name, chart, testID }: Props) {
  const colors = useChartColors();
  const ink = useInk();
  if (!hasData(chart)) return <NoData />;
  const max = Math.max(1, ...chart.series.slice(0, 2).flatMap((s) => s.values.map(num)));
  const row = 60;
  return (
    <Frame name={name} chart={chart} height={chart.categories.length * row + 4} testID={testID}>
      {chart.categories.map((category, i) => {
        const top = i * row + 2;
        return (
          <G key={`${category}-${i}`}>
            <SvgText x="0" y={top + 12} fontSize="13" fill={ink.text}>
              {trunc(category, 40)}
            </SvgText>
            {chart.series.slice(0, 2).map((s, k) => {
              const v = num(s.values[i]);
              const w = Math.max(2, (v / max) * 290);
              const y = top + 18 + k * 19;
              return (
                <G key={s.name}>
                  <Rect x="0" y={y} width={w} height="15" rx="3" fill={colors.series[k]} />
                  <SvgText x={w + 6} y={y + 12} fontSize="13" fontWeight="600" fill={ink.value}>
                    {shortValue(v, chart.unit, chart.currency)}
                  </SvgText>
                </G>
              );
            })}
          </G>
        );
      })}
    </Frame>
  );
}

const labelFor = (text: string, n: number) =>
  n > 8 ? text.split(" ")[0] || text : trunc(text, Math.max(4, Math.floor((W - 16) / n / 7)));

export function ColumnsChart({ name, chart, testID }: Props) {
  const colors = useChartColors();
  const ink = useInk();
  if (!hasData(chart)) return <NoData />;
  const n = chart.categories.length;
  const k = Math.max(1, chart.series.length);
  const height = 190;
  const top = 24;
  const base = height - 34;
  const group = (W - 16) / n;
  const bar = Math.min(40, (group * 0.72) / k);
  const max = Math.max(1, ...chart.series.flatMap((s) => s.values.map(num)));
  // The first bar that reaches the highest value (one label when the chart is crowded).
  let peakAt = "";
  chart.categories.forEach((_, i) =>
    chart.series.forEach((s, j) => {
      if (!peakAt && num(s.values[i]) === max) peakAt = `${i}-${j}`;
    }),
  );
  return (
    <Frame name={name} chart={chart} height={height} testID={testID}>
      <Line x1="0" y1={base} x2={W} y2={base} stroke={ink.axis} strokeWidth="1" />
      {chart.categories.map((category, i) => {
        const left = 8 + i * group + (group - bar * k) / 2;
        return (
          <G key={`${category}-${i}`}>
            {chart.series.map((s, j) => {
              const v = num(s.values[i]);
              const h = v > 0 ? Math.max(2, (v / max) * (base - top)) : 0;
              const x = left + j * bar;
              return (
                <G key={s.name}>
                  {h > 0 ? (
                    <Rect
                      x={x + 1}
                      y={base - h}
                      width={Math.max(2, bar - 2)}
                      height={h}
                      rx="2"
                      fill={colors.series[j % 6]}
                    />
                  ) : null}
                  {(n * k <= 8 && v > 0) || peakAt === `${i}-${j}` ? (
                    <SvgText
                      x={x + bar / 2}
                      y={base - h - 5}
                      fontSize="12"
                      fontWeight="600"
                      textAnchor="middle"
                      fill={ink.value}
                    >
                      {shortValue(v, chart.unit, chart.currency)}
                    </SvgText>
                  ) : null}
                </G>
              );
            })}
            <SvgText
              x={8 + i * group + group / 2}
              y={base + 16}
              fontSize="12"
              textAnchor="middle"
              fill={ink.text}
            >
              {labelFor(category, n)}
            </SvgText>
          </G>
        );
      })}
    </Frame>
  );
}

export function LineChart({ name, chart, testID }: Props) {
  const colors = useChartColors();
  const ink = useInk();
  if (!hasData(chart)) return <NoData />;
  const n = chart.categories.length;
  const height = 176;
  const left = 38;
  const right = 14;
  const top = 18;
  const base = height - 30;
  const max = Math.max(1, ...chart.series.flatMap((s) => s.values.map(num))) * 1.08;
  const x = (i: number) =>
    left + (n <= 1 ? (W - left - right) / 2 : (i / (n - 1)) * (W - left - right));
  const y = (v: number) => base - (v / max) * (base - top);
  return (
    <Frame name={name} chart={chart} height={height} testID={testID}>
      {[0, 0.5, 1].map((f) => (
        <G key={f}>
          <Line
            x1={left}
            y1={y(f * max)}
            x2={W - right}
            y2={y(f * max)}
            stroke={ink.grid}
            strokeWidth="1"
          />
          <SvgText x={left - 6} y={y(f * max) + 4} fontSize="12" textAnchor="end" fill={ink.text}>
            {shortValue(f * max, chart.unit, chart.currency)}
          </SvgText>
        </G>
      ))}
      {chart.series.map((s, k) => {
        const segments: string[][] = [[]];
        s.values.forEach((v, i) => {
          if (typeof v !== "number") segments.push([]);
          else segments[segments.length - 1]?.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
        });
        const present = s.values
          .map((v, i) => ({ v, i }))
          .filter((p): p is { v: number; i: number } => typeof p.v === "number");
        const last = present[present.length - 1];
        return (
          <G key={s.name}>
            {segments
              .filter((points) => points.length > 0)
              .map((points, g) => (
                <Polyline
                  key={g}
                  points={points.join(" ")}
                  fill="none"
                  stroke={colors.series[k % 6]}
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ))}
            {present.map((p) => (
              <Circle key={p.i} cx={x(p.i)} cy={y(p.v)} r="2.8" fill={colors.series[k % 6]} />
            ))}
            {last ? (
              <SvgText
                x={Math.min(x(last.i), W - 4)}
                y={y(last.v) - 8}
                fontSize="12"
                fontWeight="600"
                textAnchor="end"
                fill={ink.value}
              >
                {shortValue(last.v, chart.unit, chart.currency)}
              </SvgText>
            ) : null}
          </G>
        );
      })}
      {[0, Math.floor((n - 1) / 2), n - 1]
        .filter((i, p, all) => all.indexOf(i) === p && chart.categories[i] !== undefined)
        .map((i) => (
          <SvgText
            key={i}
            x={x(i)}
            y={height - 8}
            fontSize="12"
            textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
            fill={ink.text}
          >
            {chart.categories[i]}
          </SvgText>
        ))}
    </Frame>
  );
}

export function OverviewChartView(props: Props) {
  switch (props.chart.type) {
    case "stacked_bars":
      return <StackedBars {...props} />;
    case "paired_bars":
      // Many categories (twelve months) are a time series: grouped columns, not twelve rows.
      return props.chart.categories.length > 6 ? (
        <ColumnsChart {...props} />
      ) : (
        <PairedBars {...props} />
      );
    case "columns":
      return <ColumnsChart {...props} />;
    case "line":
      return <LineChart {...props} />;
    default:
      return <Bars {...props} />;
  }
}

/** Twelve months as a small line; the summary reads the first, last, lowest and highest value. */
export function Sparkline({
  name,
  values,
  unit,
  currency = "",
}: {
  name: string;
  values: (string | null)[] | null | undefined;
  unit: string;
  currency?: string;
}) {
  const colors = useChartColors();
  const points = (values ?? []).map((v) => (v === null || v === undefined ? null : Number(v)));
  const present = points.filter((v): v is number => v !== null && Number.isFinite(v));
  if (present.length < 2) return null;
  const min = Math.min(...present);
  const max = Math.max(...present);
  const span = max - min || 1;
  const n = points.length;
  const x = (i: number) => 3 + (i / Math.max(1, n - 1)) * 114;
  const y = (v: number) => 27 - ((v - min) / span) * 22;
  const segments: string[][] = [[]];
  points.forEach((v, i) => {
    if (v === null) segments.push([]);
    else segments[segments.length - 1]?.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
  });
  const lastIndex = points.reduce<number>((found, v, i) => (v !== null ? i : found), -1);
  const f = (v: number) => fullValue(v, unit, currency);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={t("ovTrendSummary", {
        name,
        first: f(present[0] ?? 0),
        latest: f(present[present.length - 1] ?? 0),
        min: f(min),
        max: f(max),
      })}
      style={styles.spark}
    >
      <Svg width="100%" viewBox="0 0 120 32" style={{ aspectRatio: 120 / 32 }}>
        {segments
          .filter((s) => s.length > 0)
          .map((s, g) => (
            <Polyline
              key={g}
              points={s.join(" ")}
              fill="none"
              stroke={colors.series[0]}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
        {lastIndex >= 0 ? (
          <Circle
            cx={x(lastIndex)}
            cy={y(points[lastIndex] ?? min)}
            r="2.6"
            fill={colors.series[0]}
          />
        ) : null}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { gap: 8, maxWidth: 520, width: "100%" },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 4 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 2 },
  spark: { width: "100%", maxWidth: 130, marginTop: 4 },
});
