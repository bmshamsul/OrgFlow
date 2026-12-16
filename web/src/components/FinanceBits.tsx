/** Small pieces shared by the Finance screens. */
import { financeReimbursementsPay } from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";

import { ApiError, call } from "../api";
import { formatDate, formatDateTime } from "../format";
import {
  METHODS,
  barWidth,
  useMoney,
  useToday,
  type BudgetLine,
  type BudgetWarning,
  type Claim,
  type HistoryRow,
} from "../financeData";
import { t, type MessageKey } from "../strings";
import { ConfirmDialog } from "./Dialog";
import { TextArea } from "./LeaveBits";
import { StatusPill, SelectField, TextField, ErrorBanner, fieldError } from "./ui";

export { StatusPill };

type Tone = "success" | "neutral" | "warning" | "danger";

const CLAIM_TONE: Record<string, Tone> = {
  draft: "neutral",
  submitted: "warning",
  approved: "warning",
  rejected: "danger",
  cancelled: "neutral",
  reimbursed: "success",
};
const ADVANCE_TONE: Record<string, Tone> = {
  requested: "warning",
  approved: "warning",
  rejected: "danger",
  paid: "success",
  partly_repaid: "warning",
  settled: "success",
  cancelled: "neutral",
};
const STATE_TONE: Record<string, Tone> = { ok: "success", warning: "warning", over: "danger" };

/** The status of a claim, always with its words. */
export function ClaimStatus({ status }: { status: string }) {
  return (
    <StatusPill tone={CLAIM_TONE[status] ?? "neutral"}>
      {t(`finStatus.${status}` as MessageKey)}
    </StatusPill>
  );
}

export function AdvanceStatus({ status }: { status: string }) {
  return (
    <StatusPill tone={ADVANCE_TONE[status] ?? "neutral"}>
      {t(`finAdv.${status}` as MessageKey)}
    </StatusPill>
  );
}

export function BudgetState({ state }: { state: string }) {
  return (
    <StatusPill tone={STATE_TONE[state] ?? "neutral"}>
      {t(`finState.${state}` as MessageKey)}
    </StatusPill>
  );
}

export function OverBudgetPill() {
  return <StatusPill tone="warning">{t("finOverBudget")}</StatusPill>;
}

/** Spent and waiting amounts against an allocation. The figures are always written beside it. */
export function UsageBar({
  name,
  allocated,
  spent,
  committed,
  state,
  currency,
}: {
  name: string;
  allocated: string;
  spent: string;
  committed: string;
  state: string;
  currency: string;
}) {
  const money = useMoney();
  const spentNumber = Number(spent);
  const total = Math.max(Number(allocated), spentNumber + Number(committed));
  const spentWidth = barWidth(spent, total);
  const waitingWidth = Math.min(100 - spentWidth, barWidth(committed, total));
  return (
    <div
      className="fin-bar"
      role="img"
      aria-label={t("finBudgetBarLabel", {
        name,
        spent: money(spent, currency),
        committed: money(committed, currency),
        allocated: money(allocated, currency),
      })}
    >
      <div className="fin-bar-track" aria-hidden="true">
        <span className={`fin-bar-spent fin-bar-${state}`} style={{ width: `${spentWidth}%` }} />
        <span className="fin-bar-waiting" style={{ width: `${waitingWidth}%` }} />
      </div>
    </div>
  );
}

export function BudgetLineRow({ line, currency }: { line: BudgetLine; currency: string }) {
  const money = useMoney();
  const name = line.category_name ?? t("finLineOverall");
  return (
    <div className="fin-line">
      <div className="fin-line-head">
        <strong>{name}</strong>
        <BudgetState state={line.state} />
      </div>
      <UsageBar
        name={name}
        allocated={line.allocated}
        spent={line.spent}
        committed={line.committed}
        state={line.state}
        currency={currency}
      />
      <p className="fin-figures">
        <span>
          {t("finBudgetSpent")}: <b>{money(line.spent, currency)}</b>
        </span>
        <span>
          {t("finBudgetCommitted")}: <b>{money(line.committed, currency)}</b>
        </span>
        <span>
          {t("finBudgetAllocated")}: <b>{money(line.allocated, currency)}</b>
        </span>
      </p>
    </div>
  );
}

/** The "this claim takes a budget past its allocation" notice. It never blocks sending. */
export function BudgetWarnings({
  warnings,
  currency,
}: {
  warnings: BudgetWarning[];
  currency: string;
}) {
  const money = useMoney();
  if (warnings.length === 0) return null;
  return (
    <div className="banner banner-warning" role="status">
      <div>
        <p className="fin-warning-title">{t("finWarningsTitle")}</p>
        <p>{t("finWarningsBody")}</p>
        <ul className="fin-warning-list">
          {warnings.map((w) => (
            <li key={`${w.budget_id}-${w.category_id ?? "all"}`}>
              {t("finWarningLine", {
                budget: w.budget_name,
                where: w.category_name ?? t("finWarningAll"),
                over: money(w.over_by, currency),
                allocated: money(w.allocated, currency),
              })}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function HistoryList({ rows, claim = true }: { rows: HistoryRow[]; claim?: boolean }) {
  return (
    <ol className="timeline" aria-label={t("finHistory")}>
      {rows.map((h) => (
        <li key={`${h.at}-${h.to_status}`}>
          {claim ? <ClaimStatus status={h.to_status} /> : <AdvanceStatus status={h.to_status} />}
          {h.by_name ? <strong>{h.by_name}</strong> : null}
          <time dateTime={h.at}>{formatDateTime(h.at)}</time>
          {h.note ? <span className="muted">{h.note}</span> : null}
        </li>
      ))}
    </ol>
  );
}

export function PaymentFields({
  method,
  onMethod,
  reference,
  onReference,
  date,
  onDate,
  note,
  onNote,
  errors,
  dateLabel = t("finPayDate"),
  methodLabel = t("finPayMethod"),
  noteLabel = t("finPayNote"),
  withReference = true,
}: {
  method: string;
  onMethod: (value: string) => void;
  reference?: string;
  onReference?: (value: string) => void;
  date: string;
  onDate: (value: string) => void;
  note?: string;
  onNote?: (value: string) => void;
  errors: Record<string, string>;
  dateLabel?: string;
  methodLabel?: string;
  noteLabel?: string;
  withReference?: boolean;
}) {
  const today = useToday();
  return (
    <>
      <SelectField
        label={methodLabel}
        value={method}
        onChange={(e) => onMethod(e.target.value)}
        options={METHODS.map((m) => ({ value: m, label: t(`finMethod.${m}` as MessageKey) }))}
        error={errors["method"]}
      />
      <TextField
        label={dateLabel}
        type="date"
        value={date}
        max={today}
        onChange={(e) => onDate(e.target.value)}
        error={errors["paid_on"] ?? errors["date"]}
      />
      {withReference && onReference ? (
        <TextField
          label={t("finPayReference")}
          value={reference ?? ""}
          maxLength={100}
          onChange={(e) => onReference(e.target.value)}
          error={errors["reference"]}
        />
      ) : null}
      {onNote ? (
        <TextArea
          label={noteLabel}
          value={note ?? ""}
          maxLength={500}
          onChange={(e) => onNote(e.target.value)}
          error={errors["note"]}
        />
      ) : null}
    </>
  );
}

/** Pays one or more approved claims: method, reference and date, then one payment. */
export function PayClaimsDialog({
  claims,
  open,
  onClose,
  onPaid,
}: {
  claims: Claim[];
  open: boolean;
  onClose: () => void;
  onPaid: () => void;
}) {
  const money = useMoney();
  const today = useToday();
  const queryClient = useQueryClient();
  const [method, setMethod] = useState("bank");
  const [reference, setReference] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const total = claims.reduce((sum, c) => sum + Number(c.due), 0);
  const currency = claims[0]?.currency ?? "";
  const pay = useMutation({
    mutationFn: () =>
      call(
        financeReimbursementsPay({
          body: {
            claim_ids: claims.map((c) => c.id),
            method: method as (typeof METHODS)[number],
            paid_on: date || today,
            reference,
            note,
          },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      onPaid();
    },
  });
  const errors = pay.error instanceof ApiError ? pay.error.fieldErrors() : {};
  return (
    <ConfirmDialog
      open={open}
      title={t("finPayTitle")}
      confirmLabel={t("finPayConfirm")}
      busy={pay.isPending}
      onConfirm={() => pay.mutate()}
      onCancel={() => {
        pay.reset();
        onClose();
      }}
      error={<ErrorBanner error={pay.error} />}
    >
      <p className="dialog-text">
        {t("finPayBody", { count: claims.length, total: money(total, currency) })}
      </p>
      <div className="stack">
        <PaymentFields
          method={method}
          onMethod={setMethod}
          reference={reference}
          onReference={setReference}
          date={date || today}
          onDate={setDate}
          note={note}
          onNote={setNote}
          errors={errors}
        />
        {fieldError(pay.error, "claim_ids") ? (
          <small className="field-error">{fieldError(pay.error, "claim_ids")}</small>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}

export function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fin-figure">
      <span className="fin-figure-label">{label}</span>
      <span className="fin-figure-value">{children}</span>
    </div>
  );
}

export const dateText = (value: string | null | undefined) => (value ? formatDate(value) : "");
