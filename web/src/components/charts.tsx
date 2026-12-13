/** Small SVG and CSS charts for the dashboard: no library, values always shown as text. */
import { useId, type ReactNode } from "react";

import { t } from "../strings";

export const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
] as const;

export type Slice = { key: string; label: string; value: number; other?: boolean };

/** Visually hidden data table so the numbers are available without seeing the chart. */
export function ChartTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: [string, string];
  rows: [string, number][];
}) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">{head[0]}</th>
          <th scope="col">{head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, count]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{count}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Top ``limit`` slices plus an "Others" slice for the rest. */
export function topSlices(
  rows: { id: string | null; name: string; count: number }[],
  limit: number,
): Slice[] {
  const sorted = [...rows]
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const head = sorted.slice(0, limit).map((r) => ({
    key: r.id ?? r.name,
    label: r.id ? r.name : t("unassigned"),
    value: r.count,
  }));
  const tail = sorted.slice(limit).reduce((sum, r) => sum + r.count, 0);
  return tail > 0
    ? [...head, { key: "others", label: t("others"), value: tail, other: true }]
    : head;
}

export function BarChart({ name, slices }: { name: string; slices: Slice[] }) {
  const max = Math.max(1, ...slices.map((s) => s.value));
  return (
    <div className="chart">
      <ul className="bars" aria-hidden="true">
        {slices.map((slice) => (
          <li key={slice.key} title={`${slice.label}: ${slice.value}`}>
            <span className="bar-label">{slice.label}</span>
            <span className="bar-track">
              <span
                className="bar-fill"
                style={{
                  width: `${(slice.value / max) * 100}%`,
                  background: slice.other ? "var(--chart-other)" : "var(--chart-1)",
                }}
              />
            </span>
            <span className="bar-value">{slice.value}</span>
          </li>
        ))}
      </ul>
      <ChartTable
        caption={t("chartTable", { name })}
        head={[name, t("headcount")]}
        rows={slices.map((s) => [s.label, s.value])}
      />
    </div>
  );
}

export function Donut({ name, slices }: { name: string; slices: Slice[] }) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  const titleId = useId();
  let offset = 0;
  return (
    <div className="chart donut-chart">
      <svg viewBox="0 0 42 42" className="donut" role="img" aria-labelledby={titleId}>
        <title id={titleId}>{`${name}: ${total}`}</title>
        <circle className="donut-ring" cx="21" cy="21" r="15.9155" fill="none" strokeWidth="6" />
        {total > 0
          ? slices.map((slice, index) => {
              const share = (slice.value / total) * 100;
              const circle = (
                <circle
                  key={slice.key}
                  cx="21"
                  cy="21"
                  r="15.9155"
                  fill="none"
                  strokeWidth="6"
                  stroke={
                    slice.other ? "var(--chart-other)" : CHART_COLORS[index % CHART_COLORS.length]
                  }
                  strokeDasharray={`${Math.max(0, share - 0.6)} ${100 - Math.max(0, share - 0.6)}`}
                  strokeDashoffset={25 - offset}
                >
                  <title>{`${slice.label}: ${slice.value}`}</title>
                </circle>
              );
              offset += share;
              return circle;
            })
          : null}
        <text x="21" y="22.5" textAnchor="middle" className="donut-total">
          {total}
        </text>
      </svg>
      <ul className="legend" aria-hidden="true">
        {slices.map((slice, index) => (
          <li key={slice.key}>
            <span
              className="legend-swatch"
              style={{
                background: slice.other
                  ? "var(--chart-other)"
                  : CHART_COLORS[index % CHART_COLORS.length],
              }}
            />
            <span className="legend-label">{slice.label}</span>
            <span className="legend-value">{slice.value}</span>
          </li>
        ))}
      </ul>
      <ChartTable
        caption={t("chartTable", { name })}
        head={[name, t("headcount")]}
        rows={slices.map((s) => [s.label, s.value])}
      />
    </div>
  );
}

export function Columns({
  name,
  points,
}: {
  name: string;
  points: { key: string; label: string; full: string; value: number }[];
}) {
  const max = Math.max(1, ...points.map((p) => p.value));
  return (
    <div className="chart">
      <div className="columns" aria-hidden="true">
        {points.map((point) => (
          <div key={point.key} className="column" title={`${point.full}: ${point.value}`}>
            <span className="column-value">{point.value}</span>
            <span className="column-track">
              <span
                className={`column-fill${point.value === 0 ? " column-zero" : ""}`}
                style={{
                  height: `${Math.max(point.value === 0 ? 2 : 6, (point.value / max) * 100)}%`,
                }}
              />
            </span>
            <span className="column-label">{point.label}</span>
          </div>
        ))}
      </div>
      <ChartTable
        caption={t("chartTable", { name })}
        head={[t("month"), name]}
        rows={points.map((p) => [p.full, p.value])}
      />
    </div>
  );
}

export function StatTile({
  label,
  value,
  icon,
  note,
}: {
  label: string;
  value: number;
  icon?: ReactNode;
  note?: string;
}) {
  return (
    <div className="stat">
      <span className="stat-label">
        {icon}
        {label}
      </span>
      <span className="stat-value">{value}</span>
      {note ? <span className="stat-note">{note}</span> : null}
    </div>
  );
}
