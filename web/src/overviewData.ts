/** The Company overview: the request, number formatting and the wording of changes. */
import {
  companyOverview,
  type CompanyOverview,
  type OverviewCard,
  type OverviewChart,
} from "@orgflow/api-client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { call } from "./api";
import { formatMoney } from "./payrollData";
import { t } from "./strings";

export type { CompanyOverview, OverviewCard, OverviewChart };

export const PERIODS = ["month", "quarter", "year", "custom"] as const;
export type PeriodKey = (typeof PERIODS)[number];
export const GROUPS = ["people", "time", "money", "sales", "work"] as const;

export type OverviewQuery = {
  period?: string;
  from?: string;
  to?: string;
  branch?: string;
  department?: string;
};

export function useOverview(query: OverviewQuery, enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["reports", "overview", query],
    queryFn: () => call(companyOverview({ query: query as never })),
    placeholderData: keepPreviousData,
    retry: false,
  });
}

const number = (maximumFractionDigits: number, notation: "standard" | "compact" = "standard") =>
  new Intl.NumberFormat("en", { maximumFractionDigits, notation });

/** A figure as short text for a chart label: 12,400 · 387.5K · 28.6% · BDT 1.2M. */
export function shortValue(value: number, unit: string, currency = ""): string {
  const big = Math.abs(value) >= 10000;
  const text = (big ? number(1, "compact") : number(1)).format(value);
  if (unit === "percent") return `${text}%`;
  if (unit === "money") return currency ? `${currency} ${text}` : text;
  return text;
}

/** A figure in full (data tables, spoken summaries). */
export function fullValue(value: number | string | null, unit: string, currency = ""): string {
  if (value === null || value === "" || Number.isNaN(Number(value))) return t("ovNoValue");
  const n = Number(value);
  if (unit === "money") return formatMoney(n, currency);
  if (unit === "percent") return `${number(1).format(n)}%`;
  return number(2).format(n);
}

/** The big number of a card. */
export function cardValue(card: OverviewCard): string {
  if (card.value === null) return "—";
  return shortValue(Number(card.value), card.unit, card.currency);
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

/** `+3 (+2.1%)` with a marker; the words say the same as the colour. */
export function changeOf(card: OverviewCard, period: string): Change {
  const vs = vsText(period);
  if (card.change === null || card.change === undefined) {
    return {
      text: t("ovNoComparison"),
      direction: "none",
      tone: "neutral",
      aria: t("ovNoComparison"),
    };
  }
  const delta = Number(card.change);
  if (delta === 0) {
    const text = t("ovNoChange", { vs });
    return { text, direction: "flat", tone: "neutral", aria: text };
  }
  const sign = delta > 0 ? "+" : "−";
  const size = Math.abs(delta);
  const amount =
    card.unit === "percent"
      ? t("ovPoints", { n: number(1).format(size) })
      : card.unit === "money"
        ? shortValue(size, "money", card.currency)
        : number(1).format(size);
  const hasPercent =
    card.unit !== "percent" && card.change_percent !== null && card.change_percent !== undefined;
  const pct = hasPercent ? `${number(1).format(Math.abs(Number(card.change_percent)))}%` : "";
  const pctSign = Number(card.change_percent) < 0 ? "−" : "+";
  const tone: Tone =
    card.good === "none" ? "neutral" : (card.good === "up") === delta > 0 ? "good" : "bad";
  const verdict = tone === "good" ? t("ovBetter") : tone === "bad" ? t("ovWorse") : "";
  return {
    text: t("ovChange", {
      change: `${sign}${amount}${hasPercent ? ` (${pctSign}${pct})` : ""}`,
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

/** Only in-app paths are followed (the server sends them; this is a second check). */
export function safePath(link: string): string {
  return link.startsWith("/") && !link.startsWith("//") ? link : "/reports";
}

export type Choice = { id: string; name: string; parent_id?: string | null };

/** "Parent / Child" labels so two departments of the same name can be told apart. */
export function pathOptions(rows: Choice[]): { value: string; label: string }[] {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const label = (row: Choice): string => {
    const names = [row.name];
    let parent = row.parent_id ? byId.get(row.parent_id) : undefined;
    for (let depth = 0; parent && depth < 20; depth += 1) {
      names.unshift(parent.name);
      parent = parent.parent_id ? byId.get(parent.parent_id) : undefined;
    }
    return names.join(" / ");
  };
  return rows.map((row) => ({ value: row.id, label: label(row) }));
}

export function monthsEarlier(n: number): string {
  return n === 0 ? t("ovLatest") : n === 1 ? t("ovMonthEarlier") : t("ovMonthsEarlier", { n });
}
