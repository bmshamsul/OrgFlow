/** Small pieces shared by the Sales screens. */
import {
  salesInvoiceDocumentsAttach,
  salesInvoiceDocumentsRemove,
  salesPartyDocumentsAttach,
  salesPartyDocumentsRemove,
  salesQuotationDocumentsAttach,
  salesQuotationDocumentsRemove,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, Paperclip, Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { ApiError, call } from "../api";
import { formatDate, formatDateTime } from "../format";
import {
  centsText,
  useMoney,
  type DocLine,
  type DocumentFile,
  type Figures,
  type HistoryRow,
  type Party,
} from "../salesData";
import { t, type MessageKey } from "../strings";
import { uploadFile } from "./DynamicField";
import { downloadFrom } from "./LeaveBits";
import { Button, ErrorBanner, StatusPill } from "./ui";

type Tone = "success" | "neutral" | "warning" | "danger";

const QUOTATION_TONE: Record<string, Tone> = {
  draft: "neutral",
  sent: "warning",
  accepted: "success",
  declined: "danger",
  expired: "neutral",
  cancelled: "neutral",
  converted: "success",
};
const INVOICE_TONE: Record<string, Tone> = {
  draft: "neutral",
  issued: "warning",
  partly_paid: "warning",
  paid: "success",
  overdue: "danger",
  void: "neutral",
};

/** The status of a quotation, always with its words. */
export function QuotationStatus({ status }: { status: string }) {
  return (
    <StatusPill tone={QUOTATION_TONE[status] ?? "neutral"}>
      {t(`salQStatus.${status}` as MessageKey)}
    </StatusPill>
  );
}

/** The status of an invoice. An overdue one also says how late it is. */
export function InvoiceStatus({
  status,
  daysOverdue = 0,
}: {
  status: string;
  daysOverdue?: number;
}) {
  return (
    <StatusPill tone={INVOICE_TONE[status] ?? "neutral"}>
      {t(`salIStatus.${status}` as MessageKey)}
      {status === "overdue" && daysOverdue > 0
        ? ` · ${t("salDaysLate", { count: daysOverdue })}`
        : ""}
    </StatusPill>
  );
}

export function PartyRoles({ party }: { party: Pick<Party, "is_customer" | "is_vendor"> }) {
  return (
    <span className="sales-roles">
      {party.is_customer ? <StatusPill tone="neutral">{t("salCustomer")}</StatusPill> : null}
      {party.is_vendor ? <StatusPill tone="neutral">{t("salVendor")}</StatusPill> : null}
    </span>
  );
}

/** One label and amount of a totals block. */
function TotalRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className={`sales-total-row${strong ? " sales-total-strong" : ""}`}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

type TotalsData = {
  subtotal: string;
  discount_total: string;
  tax_total: string;
  total: string;
};

/** The totals of a document as the server saved them, or as the screen has just worked them out. */
export function Totals({
  data,
  currency,
  label,
  extra,
}: {
  data: TotalsData;
  currency: string;
  label: string;
  extra?: { label: string; value: string; strong?: boolean }[];
}) {
  const money = useMoney();
  return (
    <dl className="sales-totals" aria-label={label}>
      <TotalRow label={t("salSubtotal")} value={money(data.subtotal, currency)} />
      <TotalRow label={t("salDiscount")} value={money(data.discount_total, currency)} />
      <TotalRow label={t("salTax")} value={money(data.tax_total, currency)} />
      <TotalRow label={t("salTotal")} value={money(data.total, currency)} strong />
      {extra?.map((row) => (
        <TotalRow key={row.label} label={row.label} value={row.value} strong={row.strong} />
      ))}
    </dl>
  );
}

export function figuresData(figures: Figures): TotalsData {
  return {
    subtotal: centsText(figures.subtotal),
    discount_total: centsText(figures.discountTotal),
    tax_total: centsText(figures.taxTotal),
    total: centsText(figures.total),
  };
}

/** The saved lines of a document. */
export function LinesTable({ lines, currency }: { lines: DocLine[]; currency: string }) {
  const money = useMoney();
  return (
    <div className="table-wrap" role="region" aria-label={t("salLinesTable")} tabIndex={0}>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{t("salLineDescription")}</th>
            <th scope="col" className="cell-num">
              {t("salLineQuantity")}
            </th>
            <th scope="col" className="cell-num">
              {t("salLinePrice")}
            </th>
            <th scope="col" className="cell-num">
              {t("salLineDiscount")}
            </th>
            <th scope="col">{t("salLineTax")}</th>
            <th scope="col" className="cell-num">
              {t("salLineTotal")}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id}>
              <th scope="row">
                {line.description}
                {line.item ? <span className="fin-sub">{line.item.code}</span> : null}
              </th>
              <td className="cell-num">
                {Number(line.quantity)} {line.unit}
              </td>
              <td className="cell-num">{money(line.unit_price, currency)}</td>
              <td className="cell-num">
                {Number(line.discount_amount) + Number(line.document_discount_share) > 0
                  ? money(
                      (Number(line.discount_amount) + Number(line.document_discount_share)).toFixed(
                        2,
                      ),
                      currency,
                    )
                  : ""}
              </td>
              <td>{line.tax_name ? `${line.tax_name}` : ""}</td>
              <td className="cell-num">{money(line.total, currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function HistoryList({ rows, kind }: { rows: HistoryRow[]; kind: "q" | "i" }) {
  return (
    <ol className="timeline" aria-label={t("salHistory")}>
      {rows.map((h) => (
        <li key={`${h.at}-${h.to_status}`}>
          {kind === "q" ? (
            <QuotationStatus status={h.to_status} />
          ) : (
            <InvoiceStatus status={h.to_status} />
          )}
          {h.by?.name ? <strong>{h.by.name}</strong> : null}
          <time dateTime={h.at}>{formatDateTime(h.at)}</time>
          {h.note ? <span className="muted">{h.note}</span> : null}
        </li>
      ))}
    </ol>
  );
}

export const dateText = (value: string | null | undefined) => (value ? formatDate(value) : "");

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

type DocumentKind = "party" | "quotation" | "invoice";
const PURPOSE: Record<DocumentKind, string> = {
  party: "sales.party_document",
  quotation: "sales.quotation_document",
  invoice: "sales.invoice_document",
};

/** Related files of a customer, quotation or invoice: download, attach, remove. */
export function DocumentsPanel({
  kind,
  recordId,
  files,
  canManage,
  invalidate,
}: {
  kind: DocumentKind;
  recordId: string;
  files: DocumentFile[];
  canManage: boolean;
  invalidate: readonly unknown[];
}) {
  const queryClient = useQueryClient();
  const inputId = useId();
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: invalidate as unknown[] });
  const attach = useMutation({
    mutationFn: async (chosen: File) => {
      const stored = await uploadFile(chosen, PURPOSE[kind]);
      const body = { file_id: stored.id };
      if (kind === "party")
        return call(salesPartyDocumentsAttach({ path: { party_id: recordId }, body }));
      if (kind === "quotation")
        return call(salesQuotationDocumentsAttach({ path: { quotation_id: recordId }, body }));
      return call(salesInvoiceDocumentsAttach({ path: { invoice_id: recordId }, body }));
    },
    onSuccess: refresh,
    onError: setFailed,
    onSettled: () => setBusy(false),
  });
  const remove = useMutation({
    mutationFn: (fileId: string) => {
      if (kind === "party")
        return call(salesPartyDocumentsRemove({ path: { party_id: recordId, file_id: fileId } }));
      if (kind === "quotation")
        return call(
          salesQuotationDocumentsRemove({ path: { quotation_id: recordId, file_id: fileId } }),
        );
      return call(salesInvoiceDocumentsRemove({ path: { invoice_id: recordId, file_id: fileId } }));
    },
    onSuccess: refresh,
    onError: setFailed,
  });
  return (
    <div className="sales-docs">
      {files.length === 0 ? (
        <p className="muted">{t("salDocumentsNone")}</p>
      ) : (
        <ul className="attachment-list" aria-label={t("salDocuments")}>
          {files.map((file) => (
            <li key={file.id}>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setFailed(null);
                  downloadFrom(`/api/v1/files/${file.id}`, file.name).catch((error: unknown) =>
                    setFailed(error ?? new ApiError(0, "NETWORK", "")),
                  );
                }}
              >
                <Paperclip size={14} aria-hidden="true" />
                {file.name}
                <span className="muted"> ({sizeText(file.size)})</span>
                <Download size={14} aria-hidden="true" />
              </button>
              {canManage ? (
                <Button
                  kind="ghost"
                  icon={Trash2}
                  busy={remove.isPending && remove.variables === file.id}
                  onClick={() => remove.mutate(file.id)}
                >
                  {t("salDocumentRemove")}
                  <span className="sr-only"> {file.name}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <div className="field">
          <label htmlFor={inputId}>{t("salDocumentAdd")}</label>
          <input
            id={inputId}
            type="file"
            disabled={busy}
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = "";
              if (!chosen) return;
              setFailed(null);
              setBusy(true);
              attach.mutate(chosen);
            }}
          />
          {busy ? (
            <small role="status" className="muted">
              {t("hrUploading")}
            </small>
          ) : null}
        </div>
      ) : null}
      <ErrorBanner error={failed} />
    </div>
  );
}

/** A label above a value (the head of a document page). */
export function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fin-figure">
      <span className="fin-figure-label">{label}</span>
      <span className="fin-figure-value">{children}</span>
    </div>
  );
}
