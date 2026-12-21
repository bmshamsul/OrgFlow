/** Pieces shared by the Sales screens: status pills and filters, the paging list, the lines and
 * totals of a document, history, attached documents, PDF sharing and call/email links. */
import {
  salesInvoiceDocumentsAttach,
  salesInvoiceDocumentsRemove,
  salesInvoicesPdf,
  salesPartyDocumentsAttach,
  salesPartyDocumentsRemove,
  salesQuotationDocumentsAttach,
  salesQuotationDocumentsRemove,
  salesQuotationsPdf,
} from "@orgflow/api-client";
import { FileText, Mail, Phone } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Linking, StyleSheet, View } from "react-native";

import { call, errorText } from "../admin/api";
import { shareDownloaded } from "../files";
import { relativeTime } from "../format";
import { FileInput } from "../hr/FileInput";
import { AttachmentRow } from "../leave/Attachments";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  FilterChip,
  ListGroup,
  ListRow,
  Picker,
  SectionCard,
  SkeletonRows,
  StatusPill,
  Txt,
} from "../ui";
import { usePageFeed } from "../work/Bits";
import { scall } from "./api";
import {
  centsText,
  money,
  percentText,
  quantityText,
  type DocLine,
  type DocumentFile,
  type Figures,
  type HistoryRow,
} from "./model";

export { usePageFeed };

type Tone = "success" | "neutral" | "warning" | "danger" | "info";

const QUOTATION_TONE: Record<string, Tone> = {
  draft: "neutral",
  sent: "info",
  accepted: "success",
  declined: "danger",
  expired: "warning",
  cancelled: "neutral",
  converted: "success",
};
const INVOICE_TONE: Record<string, Tone> = {
  draft: "neutral",
  issued: "info",
  partly_paid: "warning",
  paid: "success",
  overdue: "danger",
  void: "neutral",
};

export const quotationStatus = (status: string): string => t(`salQStatus.${status}` as MessageKey);
export const invoiceStatus = (status: string): string => t(`salIStatus.${status}` as MessageKey);

export function QuotationStatus({ status }: { status: string }) {
  return <StatusPill label={quotationStatus(status)} tone={QUOTATION_TONE[status] ?? "neutral"} />;
}

export function InvoiceStatus({ status, daysOverdue }: { status: string; daysOverdue?: number }) {
  const late =
    status === "overdue" && daysOverdue ? ` · ${t("salDaysLate", { count: daysOverdue })}` : "";
  return (
    <StatusPill
      label={`${invoiceStatus(status)}${late}`}
      tone={INVOICE_TONE[status] ?? "neutral"}
    />
  );
}

/** A filter chip that opens a list of statuses. */
export function StatusFilter({
  value,
  onChange,
  statuses,
  label,
  testID = "filter-status",
}: {
  value: string;
  onChange: (value: string) => void;
  statuses: readonly string[];
  label: (status: string) => string;
  testID?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <FilterChip
        label={t("salStatusFilter")}
        value={value ? label(value) : null}
        onPress={() => setOpen(true)}
        testID={testID}
      />
      <Picker
        visible={open}
        title={t("salStatusFilter")}
        options={statuses.map((key) => ({ key, label: label(key) }))}
        selected={value || null}
        clearLabel={t("salAllStatuses")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          onChange(key ?? "");
        }}
        testID={`${testID}-picker`}
      />
    </>
  );
}

type Feed<T> = ReturnType<typeof usePageFeed<T>>;

/** Loading, failure, empty and "Load more" around a list of rows. */
export function FeedList<T>({
  feed,
  empty,
  children,
  testID,
}: {
  feed: Feed<T>;
  empty: string;
  children: (rows: T[]) => ReactNode;
  testID: string;
}) {
  if (feed.loading) return <SkeletonRows count={3} />;
  if (feed.failed && feed.rows.length === 0)
    return (
      <View style={styles.pad}>
        <ErrorText testID={`${testID}-error`}>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
      </View>
    );
  if (feed.rows.length === 0)
    return <EmptyState icon={FileText} title={empty} testID={`${testID}-empty`} />;
  return (
    <>
      {children(feed.rows)}
      {feed.hasMore ? (
        <View style={styles.pad}>
          <Button
            label={t("loadMore")}
            kind="outlined"
            busy={feed.loadingMore}
            onPress={feed.more}
            testID={`${testID}-more`}
          />
        </View>
      ) : null}
    </>
  );
}

// --- a document's lines and totals ------------------------------------------------------------

export function LinesCard({ lines, currency }: { lines: DocLine[]; currency: string }) {
  return (
    <SectionCard title={t("salLines")} padded={false} testID="doc-lines">
      <ListGroup>
        {lines.map((l, index) => (
          <ListRow
            key={l.id}
            title={l.description}
            subtitle={[
              `${quantityText(l.quantity)}${l.unit ? ` ${l.unit}` : ""} × ${money(l.unit_price, currency)}`,
              Number(l.discount_amount) ? `− ${money(l.discount_amount, currency)}` : null,
              l.tax_name ? `${l.tax_name} ${percentText(l.tax_percent)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            trailing={<MoneyText value={money(l.total, currency)} testID={`line-total-${index}`} />}
            chevron={false}
            testID={`doc-line-${index}`}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}

function MoneyText({ value, testID }: { value: string; testID?: string }) {
  return (
    <Txt variant="body" testID={testID}>
      {value}
    </Txt>
  );
}

/** The totals as the server saved them. */
export function TotalsCard({
  doc,
  extra,
}: {
  doc: {
    currency: string;
    subtotal: string;
    discount_total: string;
    tax_total: string;
    total: string;
  };
  extra?: ReactNode;
}) {
  return (
    <SectionCard padded={false} testID="doc-totals">
      <ListGroup>
        <ListRow title={t("salSubtotal")} value={money(doc.subtotal, doc.currency)} />
        {Number(doc.discount_total) ? (
          <ListRow
            title={t("salDiscount")}
            value={`− ${money(doc.discount_total, doc.currency)}`}
          />
        ) : null}
        <ListRow title={t("salTax")} value={money(doc.tax_total, doc.currency)} />
        <ListRow title={t("salTotal")} value={money(doc.total, doc.currency)} testID="doc-total" />
        {extra}
      </ListGroup>
    </SectionCard>
  );
}

/** The live totals of the editor (from ``computeFigures``). */
export function LiveTotals({ figures, currency }: { figures: Figures; currency: string }) {
  const cents = (value: bigint) => centsToMoney(value, currency);
  return (
    <SectionCard title={t("salLiveTotals")} padded={false} testID="live-totals">
      <ListGroup>
        <ListRow title={t("salSubtotal")} value={cents(figures.subtotal)} testID="live-subtotal" />
        <ListRow
          title={t("salDiscount")}
          value={cents(figures.discountTotal)}
          testID="live-discount"
        />
        <ListRow title={t("salTax")} value={cents(figures.taxTotal)} testID="live-tax" />
        <ListRow title={t("salTotal")} value={cents(figures.total)} testID="live-total" />
      </ListGroup>
    </SectionCard>
  );
}

export const centsToMoney = (cents: bigint, currency: string): string =>
  money(centsText(cents), currency);

export function HistoryCard({ rows, label }: { rows: HistoryRow[]; label: (s: string) => string }) {
  if (rows.length === 0) return null;
  return (
    <SectionCard title={t("salHistory")} padded={false} testID="doc-history">
      <ListGroup>
        {rows.map((h) => (
          <ListRow
            key={`${h.at}-${h.to_status}`}
            title={label(h.to_status)}
            subtitle={[h.by?.name, relativeTime(h.at), h.note].filter(Boolean).join(" · ")}
            chevron={false}
          />
        ))}
      </ListGroup>
    </SectionCard>
  );
}

// --- attached documents -----------------------------------------------------------------------

export type DocumentKind = "party" | "quotation" | "invoice";
const PURPOSE: Record<DocumentKind, string> = {
  party: "sales.party_document",
  quotation: "sales.quotation_document",
  invoice: "sales.invoice_document",
};

const attach = (kind: DocumentKind, id: string, fileId: string) =>
  kind === "party"
    ? salesPartyDocumentsAttach({ path: { party_id: id }, body: { file_id: fileId } })
    : kind === "quotation"
      ? salesQuotationDocumentsAttach({ path: { quotation_id: id }, body: { file_id: fileId } })
      : salesInvoiceDocumentsAttach({ path: { invoice_id: id }, body: { file_id: fileId } });

const detach = (kind: DocumentKind, id: string, fileId: string) =>
  kind === "party"
    ? salesPartyDocumentsRemove({ path: { party_id: id, file_id: fileId } })
    : kind === "quotation"
      ? salesQuotationDocumentsRemove({ path: { quotation_id: id, file_id: fileId } })
      : salesInvoiceDocumentsRemove({ path: { invoice_id: id, file_id: fileId } });

/** The documents attached to a record: open (download and share), attach a new one, remove. */
export function FilesSection({
  kind,
  recordId,
  files,
  canManage,
  onChanged,
}: {
  kind: DocumentKind;
  recordId: string;
  files: DocumentFile[];
  canManage: boolean;
  onChanged: (message: string) => void;
}) {
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<DocumentFile | null>(null);
  const [busy, setBusy] = useState(false);

  async function add(file: { id: string } | null) {
    if (!file) return;
    setError("");
    const result = await scall<unknown>(attach(kind, recordId, file.id));
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    onChanged(t("salDone.document"));
  }

  async function remove() {
    if (!removing) return;
    setBusy(true);
    const result = await scall<unknown>(detach(kind, recordId, removing.id));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setRemoving(null);
    onChanged(t("salDone.documentRemoved"));
  }

  return (
    <SectionCard title={t("salDocuments")} padded={false} testID={`${kind}-documents`}>
      {files.length === 0 ? (
        <View style={styles.pad}>
          <EmptyState
            icon={FileText}
            title={t("salDocumentsNone")}
            testID={`${kind}-documents-none`}
          />
        </View>
      ) : (
        <ListGroup>
          {files.map((f) => (
            <View key={f.id}>
              <AttachmentRow file={f} />
              {canManage ? (
                <View style={styles.rowAction}>
                  <Button
                    label={t("salDocumentRemove")}
                    kind="text"
                    fullWidth={false}
                    onPress={() => {
                      setError("");
                      setRemoving(f);
                    }}
                    testID={`document-remove-${f.id}`}
                  />
                </View>
              ) : null}
            </View>
          ))}
        </ListGroup>
      )}
      {canManage ? (
        <View style={styles.pad}>
          <FileInput
            label={t("salDocumentAdd")}
            purpose={PURPOSE[kind]}
            value={null}
            onChange={(file) => void add(file)}
            testID={`${kind}-document-input`}
          />
        </View>
      ) : null}
      {error && !removing ? (
        <View style={styles.pad}>
          <ErrorText testID={`${kind}-documents-error`}>{error}</ErrorText>
        </View>
      ) : null}
      <ConfirmDialog
        visible={removing !== null}
        title={t("salDocumentRemoveTitle")}
        body={t("salDocumentRemoveBody", { name: removing?.name ?? "" })}
        confirmLabel={t("salDocumentRemove")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(null)}
        testID="document-remove-confirm"
      />
    </SectionCard>
  );
}

// --- PDF ----------------------------------------------------------------------------------------

/** Downloads the PDF of a quotation or invoice and opens the share sheet. */
export function PdfButton({
  kind,
  id,
  number,
}: {
  kind: "quotation" | "invoice";
  id: string;
  number: string;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function open() {
    setBusy(true);
    setProblem("");
    const result = await call(
      kind === "quotation"
        ? salesQuotationsPdf({ path: { quotation_id: id }, parseAs: "arrayBuffer" })
        : salesInvoicesPdf({ path: { invoice_id: id }, parseAs: "arrayBuffer" }),
    );
    if (!result.ok) {
      setBusy(false);
      setProblem(t("salPdfFailed"));
      return;
    }
    const opened = await shareDownloaded(
      { id, name: `${number || t("salDraftNumber")}.pdf` },
      result.data as unknown as ArrayBuffer,
    );
    setBusy(false);
    if (opened === "failed") setProblem(t("salPdfFailed"));
    if (opened === "unavailable") setProblem(t("salPdfUnavailable"));
  }

  return (
    <>
      <Button
        label={t("salSharePdf")}
        kind="outlined"
        icon={FileText}
        busy={busy}
        onPress={() => void open()}
        testID={`${kind}-pdf`}
      />
      {problem ? <ErrorText testID={`${kind}-pdf-error`}>{problem}</ErrorText> : null}
    </>
  );
}

// --- call and email -----------------------------------------------------------------------------

/** A row that dials a phone number. */
export function PhoneRow({
  label,
  value,
  testID,
}: {
  label: string;
  value: string;
  testID: string;
}) {
  if (!value) return null;
  return (
    <ListRow
      icon={Phone}
      title={label}
      value={value}
      onPress={() => void Linking.openURL(`tel:${value.replace(/\s+/g, "")}`)}
      chevron={false}
      testID={testID}
    />
  );
}

/** A row that opens a new email. */
export function EmailRow({
  label,
  value,
  testID,
}: {
  label: string;
  value: string;
  testID: string;
}) {
  if (!value) return null;
  return (
    <ListRow
      icon={Mail}
      title={label}
      value={value}
      onPress={() => void Linking.openURL(`mailto:${value}`)}
      chevron={false}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  rowAction: { paddingHorizontal: space.lg, paddingBottom: space.sm, alignItems: "flex-start" },
});
