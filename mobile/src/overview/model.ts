/** The Company overview on the phone: shapes, number text and the wording of a change. These
 * mirror web/src/overviewData.ts (keep them in step). */
import type { Me } from "@orgflow/api-client";

import { t } from "../strings";

export type OverviewCard = {
  key: string;
  label: string;
  value: string | null;
  unit: string;
  currency: string;
  previous: string | null;
  change: string | null;
  change_percent: string | null;
  of: string | null;
  good: "up" | "down" | "none";
  trend: (string | null)[] | null;
  link: string;
};
export type OverviewChart = {
  type: "bars" | "stacked_bars" | "columns" | "line" | "paired_bars";
  unit: string;
  currency: string;
  categories: string[];
  series: { name: string; values: (number | null)[] }[];
};
export type OverviewSection = {
  id: string;
  key: "people" | "time" | "money" | "sales" | "work";
  title: string;
  sentence: string;
  link: string;
  chart: OverviewChart;
};
export type CompanyOverview = {
  period: { key: string; label: string; from: string; to: string };
  previous_period: { from: string; to: string };
  filters_applied: {
    branch: { id: string; name: string } | null;
    department: { id: string; name: string } | null;
  };
  filter_choices: {
    branches: { id: string; name: string }[];
    departments: { id: string; name: string; parent_id: string | null }[];
  };
  cards: OverviewCard[];
  sections: OverviewSection[];
  unavailable: string[];
};

export const PERIODS = ["month", "quarter", "year", "custom"] as const;
export type PeriodKey = (typeof PERIODS)[number];
export const GROUPS = ["people", "time", "money", "sales", "work"] as const;

export type OverviewFilters = {
  period: PeriodKey;
  from: string;
  to: string;
  branch: string;
  department: string;
};
export const NO_FILTERS: OverviewFilters = {
  period: "month",
  from: "",
  to: "",
  branch: "",
  department: "",
};

/** The request for these filters, or null while a custom range is not complete or valid. */
export function toQuery(f: OverviewFilters): Record<string, string> | null {
  const query: Record<string, string> = {};
  if (f.period === "custom") {
    if (!f.from || !f.to || f.from > f.to) return null;
    query.from = f.from;
    query.to = f.to;
  } else {
    query.period = f.period;
  }
  if (f.branch) query.branch = f.branch;
  if (f.department) query.department = f.department;
  return query;
}

const fmt = (digits: number, notation: "standard" | "compact" = "standard") =>
  new Intl.NumberFormat("en", { maximumFractionDigits: digits, notation });

export function shortValue(value: number, unit: string, currency = ""): string {
  const big = Math.abs(value) >= 10000;
  const text = (big ? fmt(1, "compact") : fmt(1)).format(value);
  if (unit === "percent") return `${text}%`;
  if (unit === "money") return currency ? `${currency} ${text}` : text;
  return text;
}

export function fullValue(value: number | string | null, unit: string, currency = ""): string {
  if (value === null || value === "" || Number.isNaN(Number(value))) return t("ovNoValue");
  const n = Number(value);
  const text = fmt(2).format(n);
  if (unit === "percent") return `${fmt(1).format(n)}%`;
  if (unit === "money") return currency ? `${currency} ${text}` : text;
  return text;
}

export function cardValue(card: OverviewCard): string {
  return card.value === null ? "—" : shortValue(Number(card.value), card.unit, card.currency);
}

export type Tone = "good" | "bad" | "neutral";
export type Change = {
  text: string;
  direction: "up" | "down" | "flat" | "none";
  tone: Tone;
  aria: string;
};

const VS = {
  month: "ovVs_month",
  quarter: "ovVs_quarter",
  year: "ovVs_year",
  custom: "ovVs_custom",
} as const;
export const vsText = (period: string) => t(VS[period as PeriodKey] ?? "ovVs_custom");

export function changeOf(card: OverviewCard, period: string): Change {
  const vs = vsText(period);
  if (card.change === null || card.change === undefined) {
    const text = t("ovNoComparison");
    return { text, direction: "none", tone: "neutral", aria: text };
  }
  const delta = Number(card.change);
  if (delta === 0) {
    const text = t("ovNoChange", { vs });
    return { text, direction: "flat", tone: "neutral", aria: text };
  }
  const size = Math.abs(delta);
  const amount =
    card.unit === "percent"
      ? t("ovPoints", { n: fmt(1).format(size) })
      : card.unit === "money"
        ? shortValue(size, "money", card.currency)
        : fmt(1).format(size);
  const hasPercent =
    card.unit !== "percent" && card.change_percent !== null && card.change_percent !== undefined;
  const pct = hasPercent ? `${fmt(1).format(Math.abs(Number(card.change_percent)))}%` : "";
  const pctSign = Number(card.change_percent) < 0 ? "−" : "+";
  const tone: Tone =
    card.good === "none" ? "neutral" : (card.good === "up") === delta > 0 ? "good" : "bad";
  const verdict = tone === "good" ? t("ovBetter") : tone === "bad" ? t("ovWorse") : "";
  return {
    text: t("ovChange", {
      change: `${delta > 0 ? "+" : "−"}${amount}${hasPercent ? ` (${pctSign}${pct})` : ""}`,
      vs,
    }),
    direction: delta > 0 ? "up" : "down",
    tone,
    aria: t("ovChangeAria", {
      direction: delta > 0 ? t("ovUpWord") : t("ovDownWord"),
      change: `${amount}${hasPercent ? ` (${pct})` : ""}`,
      vs,
      verdict: verdict ? `, ${verdict}` : "",
    }),
  };
}

/** The phone screen of the detailed report a web link points to, or null (open it on the web). */
const SCREENS: [RegExp, string][] = [
  [/^\/reports\/employees$/, "/reports/employees"],
  [/^\/reports\/departments$/, "/reports/departments"],
  [/^\/attendance\/report$/, "/attendance/report"],
  [/^\/leave\/report$/, "/leave/report"],
  [/^\/finance\/reports$/, "/finance/reports"],
  [/^\/finance\/reimbursements$/, "/finance/payable"],
  [/^\/finance\/advances\/team$/, "/finance/advances"],
  [/^\/sales\/reports$/, "/sales/reports"],
  [/^\/sales\/quotations$/, "/sales/quotations"],
  [/^\/requisitions\/report$/, "/requisitions/report"],
  [/^\/tasks\/report$/, "/tasks/report"],
  [/^\/projects\/report$/, "/projects/report"],
  [/^\/approvals$/, "/approvals"],
];
export function screenForLink(link: string): string | null {
  const path = link.split("?")[0] ?? "";
  if (!link.startsWith("/") || link.startsWith("//")) return null;
  return SCREENS.find(([pattern]) => pattern.test(path))?.[1] ?? null;
}

/** "Parent / Child" labels so two departments of one name can be told apart. */
export function pathOptions(
  rows: { id: string; name: string; parent_id?: string | null }[],
): { key: string; label: string }[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return rows.map((row) => {
    const names = [row.name];
    let parent = row.parent_id ? byId.get(row.parent_id) : undefined;
    for (let depth = 0; parent && depth < 20; depth += 1) {
      names.unshift(parent.name);
      parent = parent.parent_id ? byId.get(parent.parent_id) : undefined;
    }
    return { key: row.id, label: names.join(" / ") };
  });
}

const EXTRA = ["payroll.cost.view", "finance.budget_summary.view"];
/** Reports entry: a report right, or one of the two totals-only money rights. */
export function reportCodes(me: Me | null): string[] {
  return Object.keys(me?.permissions ?? {}).filter(
    (code) => code.endsWith(".report.view") || EXTRA.includes(code),
  );
}

/** The rights that feed the overview (keep in step with web/src/permissions.ts). */
export const OVERVIEW_CODES = [
  "people.report.view",
  "attendance.report.view",
  "leave.report.view",
  "requisitions.report.view",
  "tasks.report.view",
  "sales.report.view",
  "organization.report.view",
  "finance.report.view",
  "finance.budget.view",
  "finance.budget_summary.view",
  "payroll.cost.view",
];
export const mayOpenOverview = (me: Me | null): boolean =>
  OVERVIEW_CODES.some((code) => (me?.permissions[code]?.length ?? 0) > 0);
