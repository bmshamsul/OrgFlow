/** Charts of the Company overview: hand-written SVG, no library. Every chart is one image with a
 * spoken summary and a hidden data table; values are written on the chart, never colour only.
 * Colours come from the chart tokens through CSS classes (no inline styles). */
import type { OverviewChart } from "@orgflow/api-client";
import { useId, type ReactNode } from "react";

import { fullValue, monthsEarlier, shortValue } from "../overviewData";
import { t } from "../strings";

const W = 400;

type Props = { name: string; chart: OverviewChart };

const trunc = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
const cls = (prefix: string, index: number) => `${prefix}${index % 6}`;
const num = (v: number | null | undefined) => (typeof v === "number" ? v : 0);

export function hasData(chart: OverviewChart): boolean {
  return (
    chart.categories.length > 0 &&
    chart.series.some((s) => s.values.some((v) => typeof v === "number" && v !== 0))
  );
}

/** "Offices: HQ 12, Plant 8 and 3 more" for the label of the image. */
function summarize(chart: OverviewChart): string {
  const fmt = (v: number | null) => fullValue(v, chart.unit, chart.currency);
  const items = chart.categories.slice(0, 6).map((category, i) => {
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

function DataTable({ name, chart }: Props) {
  return (
    <div className="sr-only">
      <table>
        <caption>{t("ovTableCaption", { name })}</caption>
        <thead>
          <tr>
            <th scope="col">{t("ovCategory")}</th>
            {chart.series.map((s) => (
              <th key={s.name} scope="col">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {chart.categories.map((category, i) => (
            <tr key={`${category}-${i}`}>
              <th scope="row">{category}</th>
              {chart.series.map((s) => (
                <td key={s.name}>{fullValue(s.values[i] ?? null, chart.unit, chart.currency)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Legend({ chart }: { chart: OverviewChart }) {
  if (chart.series.length < 2) return null;
  return (
    <ul className="ov-legend" aria-hidden="true">
      {chart.series.map((s, i) => (
        <li key={s.name}>
          <span className={`ov-swatch ${cls("ov-sw", i)}`} />
          {s.name}
        </li>
      ))}
    </ul>
  );
}

function Frame({
  name,
  chart,
  height,
  kind,
  children,
}: Props & { height: number; kind: string; children: ReactNode }) {
  const label = t("ovChartSummary", { name, items: summarize(chart) });
  return (
    <figure className={`ov-chart ov-${kind}`}>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={label} className="ov-svg">
        {children}
      </svg>
      <Legend chart={chart} />
      <DataTable name={name} chart={chart} />
    </figure>
  );
}

export function NoData() {
  return <p className="ov-empty">{t("ovNoData")}</p>;
}

/** Horizontal bars of the first series, the name above each bar and the value after it. */
export function Bars({ name, chart }: Props) {
  if (!hasData(chart)) return <NoData />;
  const series = chart.series[0];
  const values = chart.categories.map((_, i) => num(series?.values[i]));
  const max = Math.max(1, ...values);
  const barMax = 316;
  const row = 38;
  return (
    <Frame name={name} chart={chart} height={chart.categories.length * row + 4} kind="bars">
      {chart.categories.map((category, i) => {
        const top = i * row + 2;
        const width = Math.max(2, ((values[i] ?? 0) / max) * barMax);
        return (
          <g key={`${category}-${i}`}>
            <text x="0" y={top + 11} className="ov-text">
              {trunc(category, 44)}
            </text>
            <rect x="0" y={top + 17} width={width} height="14" rx="3" className="ov-f0" />
            <text x={width + 6} y={top + 29} className="ov-value">
              {shortValue(values[i] ?? 0, chart.unit, chart.currency)}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}

/** One stacked bar per category, with the series named in the legend and the total at the end. */
export function StackedBars({ name, chart }: Props) {
  if (!hasData(chart)) return <NoData />;
  const totals = chart.categories.map((_, i) =>
    chart.series.reduce((sum, s) => sum + num(s.values[i]), 0),
  );
  const max = Math.max(1, ...totals);
  const barMax = 316;
  const row = 40;
  return (
    <Frame name={name} chart={chart} height={chart.categories.length * row + 4} kind="stacked">
      {chart.categories.map((category, i) => {
        const top = i * row + 2;
        let x = 0;
        return (
          <g key={`${category}-${i}`}>
            <text x="0" y={top + 11} className="ov-text">
              {trunc(category, 44)}
            </text>
            {chart.series.map((s, k) => {
              const v = num(s.values[i]);
              const w = (v / max) * barMax;
              if (v <= 0) return null;
              const at = x;
              x += w;
              return (
                <g key={s.name}>
                  <rect
                    x={at}
                    y={top + 17}
                    width={Math.max(1, w)}
                    height="16"
                    className={cls("ov-f", k)}
                    stroke="var(--surface)"
                    strokeWidth="1"
                  />
                  {w >= 26 ? (
                    <text
                      x={at + w / 2}
                      y={top + 29}
                      textAnchor="middle"
                      className={`ov-inside ${cls("ov-on", k)}`}
                    >
                      {shortValue(v, chart.unit, chart.currency)}
                    </text>
                  ) : null}
                </g>
              );
            })}
            <text x={x + 6} y={top + 30} className="ov-value">
              {shortValue(totals[i] ?? 0, chart.unit, chart.currency)}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}

/** Two bars per category (budget and spent, invoiced and collected), values after the bars. */
export function PairedBars({ name, chart }: Props) {
  if (!hasData(chart)) return <NoData />;
  const all = chart.series.slice(0, 2).flatMap((s) => s.values.map(num));
  const max = Math.max(1, ...all);
  const barMax = 300;
  const row = 58;
  return (
    <Frame name={name} chart={chart} height={chart.categories.length * row + 4} kind="paired">
      {chart.categories.map((category, i) => {
        const top = i * row + 2;
        return (
          <g key={`${category}-${i}`}>
            <text x="0" y={top + 11} className="ov-text">
              {trunc(category, 44)}
            </text>
            {chart.series.slice(0, 2).map((s, k) => {
              const v = num(s.values[i]);
              const w = Math.max(2, (v / max) * barMax);
              const y = top + 17 + k * 18;
              return (
                <g key={s.name}>
                  <rect x="0" y={y} width={w} height="14" rx="3" className={cls("ov-f", k)} />
                  <text x={w + 6} y={y + 11} className="ov-value">
                    {shortValue(v, chart.unit, chart.currency)}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </Frame>
  );
}

/** A label that fits its column: the first word for many columns, else cut to the slot width. */
const labelFor = (text: string, n: number) =>
  n > 8 ? text.split(" ")[0] || text : trunc(text, Math.max(4, Math.floor((W - 16) / n / 7)));

/** Vertical columns (a month or a department each), values above the columns. */
export function ColumnsChart({ name, chart }: Props) {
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
    <Frame name={name} chart={chart} height={height} kind="columns">
      <line x1="0" y1={base} x2={W} y2={base} className="ov-axis" />
      {chart.categories.map((category, i) => {
        const left = 8 + i * group + (group - bar * k) / 2;
        return (
          <g key={`${category}-${i}`}>
            {chart.series.map((s, j) => {
              const v = num(s.values[i]);
              const h = v > 0 ? Math.max(2, (v / max) * (base - top)) : 0;
              const x = left + j * bar;
              return (
                <g key={s.name}>
                  {h > 0 ? (
                    <rect
                      x={x + 1}
                      y={base - h}
                      width={Math.max(2, bar - 2)}
                      height={h}
                      rx="2"
                      className={cls("ov-f", j)}
                    />
                  ) : null}
                  {(n * k <= 8 && v > 0) || peakAt === `${i}-${j}` ? (
                    <text
                      x={x + bar / 2}
                      y={base - h - 5}
                      textAnchor="middle"
                      className="ov-value ov-small"
                    >
                      {shortValue(v, chart.unit, chart.currency)}
                    </text>
                  ) : null}
                </g>
              );
            })}
            <text
              x={8 + i * group + group / 2}
              y={base + 16}
              textAnchor="middle"
              className="ov-text ov-small"
            >
              {labelFor(category, n)}
            </text>
          </g>
        );
      })}
    </Frame>
  );
}

/** A line over time (several series allowed); the last value and the highest are written. */
export function LineChart({ name, chart }: Props) {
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
  const ticks = [0, 0.5, 1].map((f) => f * max);
  return (
    <Frame name={name} chart={chart} height={height} kind="line">
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={left} y1={y(tick)} x2={W - right} y2={y(tick)} className="ov-grid" />
          <text x={left - 6} y={y(tick) + 4} textAnchor="end" className="ov-text ov-small">
            {shortValue(tick, chart.unit, chart.currency)}
          </text>
        </g>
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
        const peak = present.reduce<{ v: number; i: number } | undefined>(
          (best, p) => (!best || p.v > best.v ? p : best),
          undefined,
        );
        return (
          <g key={s.name}>
            {segments
              .filter((points) => points.length > 0)
              .map((points, g) => (
                <polyline
                  key={g}
                  points={points.join(" ")}
                  fill="none"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className={cls("ov-s", k)}
                />
              ))}
            {present.map((p) => (
              <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r="2.8" className={cls("ov-f", k)} />
            ))}
            {last ? (
              <text
                x={Math.min(x(last.i), W - 4)}
                y={y(last.v) - 8}
                textAnchor="end"
                className="ov-value ov-small"
              >
                {shortValue(last.v, chart.unit, chart.currency)}
              </text>
            ) : null}
            {peak && last && peak.i !== last.i ? (
              <text
                x={x(peak.i)}
                y={y(peak.v) - 8}
                textAnchor="middle"
                className="ov-text ov-small"
              >
                {shortValue(peak.v, chart.unit, chart.currency)}
              </text>
            ) : null}
          </g>
        );
      })}
      {[0, Math.floor((n - 1) / 2), n - 1]
        .filter((i, p, all) => all.indexOf(i) === p && chart.categories[i] !== undefined)
        .map((i) => (
          <text
            key={i}
            x={x(i)}
            y={height - 8}
            textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}
            className="ov-text ov-small"
          >
            {chart.categories[i]}
          </text>
        ))}
    </Frame>
  );
}

/** The chart a section asks for. */
export function OverviewChartView({ name, chart }: Props) {
  switch (chart.type) {
    case "stacked_bars":
      return <StackedBars name={name} chart={chart} />;
    case "paired_bars":
      // Many categories (twelve months) are a time series: grouped columns, not twelve rows.
      return chart.categories.length > 6 ? (
        <ColumnsChart name={name} chart={chart} />
      ) : (
        <PairedBars name={name} chart={chart} />
      );
    case "columns":
      return <ColumnsChart name={name} chart={chart} />;
    case "line":
      return <LineChart name={name} chart={chart} />;
    default:
      return <Bars name={name} chart={chart} />;
  }
}

/** Twelve months as a small line on a card; the numbers are in the spoken summary. */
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
  const id = useId();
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
  const summary = t("ovTrendSummary", {
    name,
    first: f(present[0] ?? 0),
    latest: f(present[present.length - 1] ?? 0),
    min: f(min),
    max: f(max),
  });
  return (
    <div className="ov-spark">
      <svg viewBox="0 0 120 32" role="img" aria-label={summary} className="ov-spark-svg">
        {segments
          .filter((s) => s.length > 0)
          .map((s, g) => (
            <polyline
              key={g}
              points={s.join(" ")}
              fill="none"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              className="ov-s0"
            />
          ))}
        {lastIndex >= 0 ? (
          <circle cx={x(lastIndex)} cy={y(points[lastIndex] ?? min)} r="2.6" className="ov-f0" />
        ) : null}
      </svg>
      <div className="sr-only">
        <table aria-labelledby={id}>
          <caption id={id}>{t("ovTableCaption", { name })}</caption>
          <tbody>
            {points.map((v, i) => (
              <tr key={i}>
                <th scope="row">{monthsEarlier(n - 1 - i)}</th>
                <td>{v === null ? t("ovNoValue") : f(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
