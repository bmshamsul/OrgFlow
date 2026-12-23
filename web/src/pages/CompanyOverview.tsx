import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { Link } from "react-router";

import { Combobox } from "../components/Combobox";
import { OverviewChartView, Sparkline } from "../components/OverviewCharts";
import { Button, EmptyState, ErrorBanner, Segmented, TextField } from "../components/ui";
import { formatDate } from "../format";
import {
  GROUPS,
  PERIODS,
  cardValue,
  changeOf,
  fullValue,
  pathOptions,
  safePath,
  type CompanyOverview as Overview,
  type OverviewCard,
  type PeriodKey,
} from "../overviewData";
import { BarChart3 } from "lucide-react";
import { t, type MessageKey } from "../strings";

export type OverviewFilters = {
  period: PeriodKey;
  from: string;
  to: string;
  branch: string;
  department: string;
};

const PERIOD_LABEL: Record<PeriodKey, MessageKey> = {
  month: "ovMonth",
  quarter: "ovQuarter",
  year: "ovYear",
  custom: "ovCustom",
};

function Marker({ direction, tone }: { direction: string; tone: string }) {
  const Icon = direction === "up" ? ArrowUp : direction === "down" ? ArrowDown : Minus;
  return <Icon size={14} aria-hidden="true" className={`ov-marker ov-tone-${tone}`} />;
}

function KpiCard({ card, period }: { card: OverviewCard; period: string }) {
  const change = changeOf(card, period);
  const value = cardValue(card);
  const spoken = fullValue(card.value, card.unit, card.currency);
  return (
    <li className="ov-card" data-testid={`ov-card-${card.key}`}>
      <h3 className="ov-card-label">
        <Link
          to={safePath(card.link)}
          className="ov-stretch"
          aria-label={t("ovCardAria", { label: card.label, value: spoken })}
        >
          {card.label}
        </Link>
      </h3>
      <p className="ov-card-value">
        <span>{value}</span>
        {card.of !== null && card.of !== undefined ? (
          <span className="ov-card-of">
            {t("ovOf", { n: fullValue(card.of, card.unit, card.currency) })}
          </span>
        ) : null}
      </p>
      <p className={`ov-change ov-tone-${change.tone}`}>
        <Marker direction={change.direction} tone={change.tone} />
        {change.aria === change.text ? (
          <span>{change.text}</span>
        ) : (
          <>
            <span aria-hidden="true">{change.text}</span>
            <span className="sr-only">{change.aria}</span>
          </>
        )}
      </p>
      <Sparkline name={card.label} values={card.trend} unit={card.unit} currency={card.currency} />
    </li>
  );
}

export function OverviewPanel({
  filters,
  onChange,
  customReady,
  overview,
}: {
  filters: OverviewFilters;
  onChange: (next: Partial<OverviewFilters>) => void;
  customReady: boolean;
  overview: {
    data: Overview | undefined;
    error: unknown;
    isPending: boolean;
    isPlaceholderData: boolean;
  };
}) {
  const data = overview.data;
  const choices = data?.filter_choices;
  const offices = (choices?.branches ?? []).map((b) => ({ value: b.id, label: b.name }));
  const departments = pathOptions(choices?.departments ?? []);
  const filtered = Boolean(filters.branch || filters.department || filters.period !== "month");
  const sections = data?.sections ?? [];
  const cards = data?.cards ?? [];
  const customInvalid = filters.period === "custom" && filters.from && filters.to && !customReady;

  return (
    <div className="ov" aria-busy={overview.isPlaceholderData || undefined}>
      <div className="ov-filters" role="group" aria-label={t("ovFilters")}>
        <Segmented
          label={t("ovPeriod")}
          name="ov-period"
          value={filters.period}
          options={PERIODS.map((p) => ({ value: p, label: t(PERIOD_LABEL[p]) }))}
          onChange={(value) => onChange({ period: value as PeriodKey })}
        />
        {filters.period === "custom" ? (
          <>
            <TextField
              className="ov-date"
              type="date"
              label={t("ovFrom")}
              value={filters.from}
              max={filters.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
            />
            <TextField
              className="ov-date"
              type="date"
              label={t("ovTo")}
              value={filters.to}
              min={filters.from || undefined}
              onChange={(event) => onChange({ to: event.target.value })}
            />
          </>
        ) : null}
        {offices.length > 0 || filters.branch ? (
          <Combobox
            label={t("ovOffice")}
            hideLabel
            className="ov-select"
            options={offices}
            value={filters.branch}
            selected={
              filters.branch && data?.filters_applied.branch
                ? { value: filters.branch, label: data.filters_applied.branch.name }
                : undefined
            }
            clearable
            placeholder={t("ovAllOffices")}
            onChange={(value) => onChange({ branch: value })}
          />
        ) : null}
        {departments.length > 0 || filters.department ? (
          <Combobox
            label={t("ovDepartment")}
            hideLabel
            className="ov-select"
            options={departments}
            value={filters.department}
            selected={
              filters.department && data?.filters_applied.department
                ? { value: filters.department, label: data.filters_applied.department.name }
                : undefined
            }
            clearable
            placeholder={t("ovAllDepartments")}
            onChange={(value) => onChange({ department: value })}
          />
        ) : null}
        {filtered ? (
          <Button
            kind="ghost"
            onClick={() =>
              onChange({ period: "month", from: "", to: "", branch: "", department: "" })
            }
          >
            {t("ovClear")}
          </Button>
        ) : null}
      </div>
      {filters.period === "custom" && !customReady ? (
        <p className="ov-note" role={customInvalid ? "alert" : undefined}>
          {customInvalid ? t("ovCustomInvalid") : t("ovCustomHint")}
        </p>
      ) : data ? (
        <p className="ov-note">
          {t("ovPeriodNow", {
            label: data.period.label,
            from: formatDate(data.period.from),
            to: formatDate(data.period.to),
          })}
        </p>
      ) : null}

      <ErrorBanner error={overview.error} />
      {data && data.unavailable.length > 0 ? (
        <div role="status" className="banner banner-warning">
          <span>{t("ovPartial")}</span>
        </div>
      ) : null}

      {overview.isPending && customReady ? (
        <div role="status" aria-live="polite" className="ov-loading">
          <span className="sr-only">{t("ovLoading")}</span>
          <span className="skeleton skeleton-block" />
          <span className="skeleton skeleton-block" />
        </div>
      ) : data && cards.length === 0 && sections.length === 0 ? (
        <EmptyState icon={BarChart3} title={t("ovEmptyTitle")} body={t("ovEmptyBody")} />
      ) : data ? (
        <>
          {cards.length > 0 ? (
            <section aria-labelledby="ov-figures">
              <h2 id="ov-figures" className="sr-only">
                {t("ovFigures")}
              </h2>
              <ul className="ov-cards">
                {cards.map((card) => (
                  <KpiCard key={card.key} card={card} period={data.period.key} />
                ))}
              </ul>
            </section>
          ) : null}
          {GROUPS.map((group) => {
            const items = sections.filter((s) => s.key === group);
            if (items.length === 0) return null;
            const key = `ovGroup_${group}` as MessageKey;
            return (
              <section key={group} aria-labelledby={`ov-group-${group}`} className="ov-group">
                <h2 id={`ov-group-${group}`} className="ov-group-title">
                  {t(key)}
                </h2>
                <ul className="ov-sections">
                  {items.map((section) => (
                    <li
                      key={section.id}
                      className="ov-section"
                      data-testid={`ov-section-${section.id}`}
                    >
                      <h3>{section.title}</h3>
                      <p className="ov-sentence">{section.sentence}</p>
                      <OverviewChartView name={section.title} chart={section.chart} />
                      <Link
                        to={safePath(section.link)}
                        className="ov-more ov-stretch"
                        aria-label={t("ovSeeFullFor", { title: section.title })}
                      >
                        {t("ovSeeFull")}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      ) : null}
    </div>
  );
}
