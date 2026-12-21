/** Small pieces shared by the Payroll screens: statuses, source badges, figures. */
import type { ReactNode } from "react";

import { t } from "../strings";
import {
  inputFieldLabel,
  runStatusLabel,
  sourceLabel,
  warningText,
  type PayRunStatus,
} from "../payrollData";
import { Chip, StatusPill } from "./ui";

const RUN_TONE: Record<PayRunStatus, "neutral" | "warning" | "success"> = {
  draft: "neutral",
  calculating: "warning",
  calculated: "warning",
  finalized: "success",
};

/** The state of a run as a pill; the word is always shown. */
export function RunStatus({ status, stale = false }: { status: PayRunStatus; stale?: boolean }) {
  return (
    <>
      <StatusPill tone={RUN_TONE[status] ?? "neutral"}>{runStatusLabel(status)}</StatusPill>
      {stale && status === "calculated" ? <Chip tone="warning">{t("payStale")}</Chip> : null}
    </>
  );
}

/** Where an input value came from. Manual beats an import, an import beats the OrgFlow modules. */
export function SourceBadge({ source }: { source: string }) {
  return <Chip tone={source === "manual" ? "primary" : "quiet"}>{sourceLabel(source)}</Chip>;
}

/** One headline figure of a run or a report. */
export function Figure({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value pay-figure">{value}</span>
      {note ? <span className="stat-note">{note}</span> : null}
    </div>
  );
}

export function Warnings({ codes }: { codes: string[] }) {
  if (codes.length === 0) return null;
  return (
    <ul className="pay-warnings">
      {codes.map((code) => (
        <li key={code}>{warningText(code)}</li>
      ))}
    </ul>
  );
}

export function InputSources({ sources }: { sources: Record<string, string> | undefined }) {
  const entries = Object.entries(sources ?? {});
  if (entries.length === 0) return <span className="muted">—</span>;
  const unique = [...new Set(entries.map(([, source]) => source))];
  return (
    <span
      className="pay-sources"
      title={entries.map(([f, s]) => `${inputFieldLabel(f)}: ${sourceLabel(s)}`).join(", ")}
    >
      {unique.map((source) => (
        <SourceBadge key={source} source={source} />
      ))}
    </span>
  );
}
