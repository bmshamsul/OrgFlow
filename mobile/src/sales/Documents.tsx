/** Quotations and invoices on the phone: the lists and the detail screens with the actions the
 * server allows (it sends a ``can_*`` flag for each). An issued invoice is fixed; a mistake is
 * corrected by voiding it and issuing a new one. */
import {
  salesInvoicePaymentsRecord,
  salesInvoicePaymentsReverse,
  salesInvoicesCopy,
  salesInvoicesDelete,
  salesInvoicesIssue,
  salesInvoicesVoid,
  salesQuotationsAccept,
  salesQuotationsCancel,
  salesQuotationsConvert,
  salesQuotationsDecline,
  salesQuotationsRevise,
  salesQuotationsSend,
} from "@orgflow/api-client";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { FileText, Plus, Receipt } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useParamSearch, useParamState } from "../paramState";
import { FormSheet } from "../admin/QuickCreate";
import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { longDay } from "../format";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  DateField,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  Notice,
  PageHeader,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  Skeleton,
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import { salesAccess } from "./access";
import { PAGE_SIZE, loadInvoice, loadInvoices, loadQuotation, loadQuotations, scall } from "./api";
import {
  FeedList,
  FilesSection,
  HistoryCard,
  InvoiceStatus,
  LinesCard,
  PdfButton,
  QuotationStatus,
  StatusFilter,
  TotalsCard,
  invoiceStatus,
  quotationStatus,
  usePageFeed,
} from "./Bits";
import {
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  QUOTATION_STATUSES,
  isAmount,
  money,
  num,
  type Invoice,
  type Payment,
  type Quotation,
  todayInZone,
} from "./model";

/** Reloads a list when the screen comes back into focus (after an edit or an action). */
function useRefreshOnFocus(reload: () => void) {
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
}

// --- quotations: the list -----------------------------------------------------------------------

export function QuotationList() {
  const { me } = useSession();
  const access = salesAccess(me);
  const [status, setStatus] = useParamState("status");
  const [text, setText] = useParamSearch("q");
  const feed = usePageFeed<Quotation>(
    (page) => loadQuotations(page, status, text.trim()),
    `${status}|${text.trim()}`,
    PAGE_SIZE,
  );
  useRefreshOnFocus(feed.reload);
  return (
    <Screen
      testID="quotations"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        access.quotationsManage ? (
          <Fab
            label={t("salNewQuotation")}
            icon={Plus}
            onPress={() => router.push("/sales/quotations/new")}
            testID="quotation-new"
          />
        ) : undefined
      }
    >
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("salSearchDocuments")}
        testID="quotations-search"
      />
      <View style={styles.row}>
        <StatusFilter
          value={status}
          onChange={setStatus}
          statuses={QUOTATION_STATUSES}
          label={quotationStatus}
          testID="filter-quotation-status"
        />
      </View>
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("salQuotationsNone")} testID="quotations-list">
          {(rows) => (
            <ListGroup>
              {rows.map((q) => (
                <ListRow
                  key={q.id}
                  icon={FileText}
                  title={`${q.number || t("salDraftNumber")} · ${q.party.name}`}
                  subtitle={[
                    money(q.total, q.currency),
                    q.valid_until ? longDay(q.valid_until) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={<QuotationStatus status={q.status} />}
                  onPress={() =>
                    router.push({ pathname: "/sales/quotation/[id]", params: { id: q.id } })
                  }
                  testID={`quotation-${q.id}`}
                />
              ))}
            </ListGroup>
          )}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

// --- shared pieces of the two detail screens ----------------------------------------------------

/** A confirmation that may ask for a note or a reason. The typed text starts empty each time. */
function AskDialog(props: AskProps) {
  return <AskBody key={props.visible ? "open" : "closed"} {...props} />;
}

type AskProps = {
  visible: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  danger?: boolean;
  field?: string;
  required?: boolean;
  busy: boolean;
  error: string;
  onConfirm: (text: string) => void;
  onCancel: () => void;
  testID: string;
};

function AskBody({
  visible,
  title,
  body,
  confirmLabel,
  danger,
  field,
  required,
  busy,
  error,
  onConfirm,
  onCancel,
  testID,
}: AskProps) {
  const [text, setText] = useState("");
  return (
    <ConfirmDialog
      visible={visible}
      title={title}
      body={body}
      confirmLabel={confirmLabel}
      danger={danger}
      busy={busy}
      error={error}
      confirmDisabled={Boolean(required) && !text.trim()}
      onConfirm={() => onConfirm(text.trim())}
      onCancel={() => {
        setText("");
        onCancel();
      }}
      testID={testID}
    >
      {field ? (
        <TextField
          label={field}
          value={text}
          maxLength={500}
          onChangeText={setText}
          testID={`${testID}-text`}
        />
      ) : null}
    </ConfirmDialog>
  );
}

function Missing({ failed, reload }: { failed: boolean; reload: () => void }) {
  return failed ? (
    <>
      <ErrorText>{t("loadFailed")}</ErrorText>
      <Button label={t("retry")} kind="outlined" onPress={reload} />
    </>
  ) : (
    <Skeleton height={200} />
  );
}

// --- one quotation ------------------------------------------------------------------------------

type QuotationAction = "send" | "accept" | "decline" | "cancel" | "revise" | "convert";

export function QuotationDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = salesAccess(me);
  const loaded = useLoad(() => loadQuotation(id), id);
  useRefreshOnFocus(loaded.reload);
  const [asking, setAsking] = useState<"accept" | "decline" | "cancel" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const q = loaded.data;

  async function run(what: QuotationAction, note = "") {
    setBusy(true);
    setError("");
    const path = { quotation_id: id };
    const body = { note } as never;
    const result: Outcome<Quotation | Invoice> =
      what === "send"
        ? await scall<Quotation>(salesQuotationsSend({ path }))
        : what === "accept"
          ? await scall<Quotation>(salesQuotationsAccept({ path, body }))
          : what === "decline"
            ? await scall<Quotation>(salesQuotationsDecline({ path, body }))
            : what === "cancel"
              ? await scall<Quotation>(salesQuotationsCancel({ path, body }))
              : what === "revise"
                ? await scall<Quotation>(salesQuotationsRevise({ path }))
                : await scall<Invoice>(salesQuotationsConvert({ path }));
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setAsking(null);
    if (what === "convert") {
      router.replace({ pathname: "/sales/invoice/[id]", params: { id: result.data.id } });
      return;
    }
    if (what === "revise") {
      router.replace({ pathname: "/sales/quotation/[id]", params: { id: result.data.id } });
      return;
    }
    setMessage(t(`salDone.${what}` as MessageKey));
    loaded.reload();
  }

  if (!q)
    return (
      <Screen testID="quotation">
        <Missing failed={loaded.failed} reload={loaded.reload} />
      </Screen>
    );
  return (
    <Screen
      testID="quotation"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="quotation-flash" />
      }
    >
      <PageHeader
        icon={FileText}
        title={q.number || t("salDraftNumber")}
        subtitle={q.party.name}
        testID="quotation-header"
      >
        <QuotationStatus status={q.status} />
      </PageHeader>
      {q.can_edit ? (
        <Button
          label={t("salEdit")}
          kind="outlined"
          onPress={() => router.push({ pathname: "/sales/quotations/edit", params: { id: q.id } })}
          testID="quotation-edit"
        />
      ) : null}
      {q.can_send ? (
        <Button
          label={t("salSend")}
          busy={busy}
          onPress={() => void run("send")}
          testID="quotation-send"
        />
      ) : null}
      {q.can_accept ? (
        <Button
          label={t("salAccept")}
          onPress={() => {
            setError("");
            setAsking("accept");
          }}
          testID="quotation-accept"
        />
      ) : null}
      {q.can_decline ? (
        <Button
          label={t("salDecline")}
          kind="outlined"
          onPress={() => {
            setError("");
            setAsking("decline");
          }}
          testID="quotation-decline"
        />
      ) : null}
      {q.can_convert ? (
        <Button
          label={t("salConvert")}
          busy={busy}
          onPress={() => void run("convert")}
          testID="quotation-convert"
        />
      ) : null}
      {q.can_revise ? (
        <Button
          label={t("salRevise")}
          kind="outlined"
          busy={busy}
          onPress={() => void run("revise")}
          testID="quotation-revise"
        />
      ) : null}
      {q.can_cancel ? (
        <Button
          label={t("salCancelQuotation")}
          kind="danger"
          onPress={() => {
            setError("");
            setAsking("cancel");
          }}
          testID="quotation-cancel"
        />
      ) : null}
      <PdfButton kind="quotation" id={q.id} number={q.number} />
      {error && !asking ? <ErrorText testID="quotation-action-error">{error}</ErrorText> : null}
      <SectionCard title={t("salDetails")} padded={false}>
        <ListGroup>
          <ListRow
            title={t("salCustomer")}
            value={q.party.name}
            onPress={
              access.parties
                ? () =>
                    router.push({ pathname: "/sales/customer/[id]", params: { id: q.party.id } })
                : undefined
            }
            chevron={access.parties}
            testID="quotation-customer"
          />
          {q.contact ? <ListRow title={t("salContact")} value={q.contact.name} /> : null}
          {q.owner ? <ListRow title={t("salSalesperson")} value={q.owner.name} /> : null}
          <ListRow title={t("salIssueDate")} value={longDay(q.issue_date)} />
          <ListRow title={t("salValidUntil")} value={longDay(q.valid_until)} />
          {q.revision_of ? (
            <ListRow
              title={t("salReplaces")}
              value={q.revision_of.number}
              onPress={() =>
                router.push({
                  pathname: "/sales/quotation/[id]",
                  params: { id: q.revision_of?.id ?? "" },
                })
              }
              testID="quotation-revision-of"
            />
          ) : null}
          {q.invoice ? (
            <ListRow
              title={t("salInvoiceOf")}
              value={`${q.invoice.number || t("salDraftNumber")} · ${invoiceStatus(q.invoice.status)}`}
              onPress={
                access.invoices
                  ? () =>
                      router.push({
                        pathname: "/sales/invoice/[id]",
                        params: { id: q.invoice?.id ?? "" },
                      })
                  : undefined
              }
              chevron={access.invoices}
              testID="quotation-invoice"
            />
          ) : null}
        </ListGroup>
      </SectionCard>
      <LinesCard lines={q.lines ?? []} currency={q.currency} />
      <TotalsCard doc={q} />
      {q.notes || q.terms ? (
        <SectionCard padded={false}>
          <ListGroup>
            {q.notes ? <ListRow title={t("salNotes")} value={q.notes} /> : null}
            {q.terms ? <ListRow title={t("salTerms")} value={q.terms} /> : null}
          </ListGroup>
        </SectionCard>
      ) : null}
      <HistoryCard rows={q.history ?? []} label={quotationStatus} />
      <FilesSection
        kind="quotation"
        recordId={q.id}
        files={q.documents ?? []}
        canManage={access.quotationsManage}
        onChanged={(m) => {
          setMessage(m);
          loaded.reload();
        }}
      />
      {(["accept", "decline", "cancel"] as const).map((what) => (
        <AskDialog
          key={what}
          visible={asking === what}
          title={t(`salAsk.${what}.title` as MessageKey)}
          body={t(`salAsk.${what}.body` as MessageKey)}
          confirmLabel={
            what === "accept"
              ? t("salAccept")
              : what === "decline"
                ? t("salDecline")
                : t("salCancelQuotation")
          }
          danger={what === "cancel"}
          field={t("salNoteOptional")}
          busy={busy}
          error={error}
          onConfirm={(note) => void run(what, note)}
          onCancel={() => setAsking(null)}
          testID={`quotation-ask-${what}`}
        />
      ))}
    </Screen>
  );
}

// --- invoices: the list -------------------------------------------------------------------------

export function InvoiceList() {
  const { me } = useSession();
  const access = salesAccess(me);
  const [status, setStatus] = useParamState("status");
  const [text, setText] = useParamSearch("q");
  const feed = usePageFeed<Invoice>(
    (page) => loadInvoices(page, status, text.trim()),
    `${status}|${text.trim()}`,
    PAGE_SIZE,
  );
  useRefreshOnFocus(feed.reload);
  return (
    <Screen
      testID="invoices"
      refreshing={false}
      onRefresh={feed.reload}
      overlay={
        access.invoicesManage ? (
          <Fab
            label={t("salNewInvoice")}
            icon={Plus}
            onPress={() => router.push("/sales/invoices/new")}
            testID="invoice-new"
          />
        ) : undefined
      }
    >
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("salSearchDocuments")}
        testID="invoices-search"
      />
      <View style={styles.row}>
        <StatusFilter
          value={status}
          onChange={setStatus}
          statuses={INVOICE_STATUSES}
          label={invoiceStatus}
          testID="filter-invoice-status"
        />
      </View>
      <SectionCard padded={false}>
        <FeedList feed={feed} empty={t("salInvoicesNone")} testID="invoices-list">
          {(rows) => (
            <ListGroup>
              {rows.map((i) => (
                <ListRow
                  key={i.id}
                  icon={Receipt}
                  title={`${i.number || t("salDraftNumber")} · ${i.party.name}`}
                  subtitle={[
                    money(i.total, i.currency),
                    i.balance !== null && num(i.balance) > 0 && i.status !== "draft"
                      ? t("salRowBalance", { balance: money(i.balance, i.currency) })
                      : null,
                    i.due_date ? longDay(i.due_date) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  trailing={<InvoiceStatus status={i.status} daysOverdue={i.days_overdue} />}
                  onPress={() =>
                    router.push({ pathname: "/sales/invoice/[id]", params: { id: i.id } })
                  }
                  testID={`invoice-${i.id}`}
                />
              ))}
            </ListGroup>
          )}
        </FeedList>
      </SectionCard>
    </Screen>
  );
}

// --- payment sheet ------------------------------------------------------------------------------

function PaymentBody({ invoice, onDone }: { invoice: Invoice; onDone: () => void }) {
  const [amount, setAmount] = useState(invoice.balance ?? "");
  const [method, setMethod] = useState<string>("bank");
  const { me } = useSession();
  const [paidOn, setPaidOn] = useState(() => todayInZone(me?.organization?.timezone));
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [local, setLocal] = useState("");
  const errors = fieldErrors(failure);

  async function save() {
    if (!isAmount(amount) || num(amount) <= 0) {
      setLocal(t("salAmountInvalid"));
      return;
    }
    setLocal("");
    setBusy(true);
    setFailure(null);
    const result = await scall<unknown>(
      salesInvoicePaymentsRecord({
        path: { invoice_id: invoice.id },
        body: {
          amount: amount.trim(),
          method,
          paid_on: paidOn,
          reference: reference.trim(),
          note: note.trim(),
        } as never,
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    onDone();
  }

  return (
    <>
      <Txt variant="body" testID="payment-balance">
        {t("salPaymentBody", { balance: money(invoice.balance, invoice.currency) })}
      </Txt>
      <TextField
        label={t("salAmount")}
        value={amount}
        keyboardType="decimal-pad"
        onChangeText={setAmount}
        error={local || errors.amount}
        testID="payment-amount"
      />
      <SegmentedControl
        segments={PAYMENT_METHODS.slice(0, 3).map((m) => ({
          key: m,
          label: t(`salMethod.${m}` as MessageKey),
          testID: `payment-method-${m}`,
        }))}
        value={method}
        onChange={setMethod}
      />
      <SegmentedControl
        segments={PAYMENT_METHODS.slice(3).map((m) => ({
          key: m,
          label: t(`salMethod.${m}` as MessageKey),
          testID: `payment-method-${m}`,
        }))}
        value={method}
        onChange={setMethod}
      />
      <DateField
        label={t("salPaidOn")}
        value={paidOn}
        onChange={setPaidOn}
        error={errors.paid_on}
        testID="payment-date"
      />
      <TextField
        label={t("salReference")}
        value={reference}
        maxLength={100}
        onChangeText={setReference}
        error={errors.reference}
        testID="payment-reference"
      />
      <TextField
        label={t("salNote")}
        value={note}
        maxLength={500}
        onChangeText={setNote}
        error={errors.note}
        testID="payment-note"
      />
      {failure && !failure.ok && Object.keys(errors).length === 0 ? (
        <ErrorText testID="payment-error">{errorText(failure)}</ErrorText>
      ) : null}
      <Button
        label={t("salRecordPayment")}
        busy={busy}
        onPress={() => void save()}
        testID="payment-confirm"
      />
    </>
  );
}

// --- one invoice --------------------------------------------------------------------------------

type InvoiceAsk = "issue" | "delete" | "void" | { reverse: Payment } | null;

export function InvoiceDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const access = salesAccess(me);
  const loaded = useLoad(() => loadInvoice(id), id);
  useRefreshOnFocus(loaded.reload);
  const [asking, setAsking] = useState<InvoiceAsk>(null);
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const inv = loaded.data;

  async function run(what: "issue" | "delete" | "void" | "reverse" | "copy", text = "") {
    setBusy(true);
    setError("");
    const path = { invoice_id: id };
    const target = typeof asking === "object" && asking ? asking.reverse : null;
    const result: Outcome<unknown> =
      what === "issue"
        ? await scall<Invoice>(salesInvoicesIssue({ path }))
        : what === "delete"
          ? await scall<unknown>(salesInvoicesDelete({ path }))
          : what === "void"
            ? await scall<Invoice>(salesInvoicesVoid({ path, body: { reason: text } }))
            : what === "copy"
              ? await scall<Invoice>(salesInvoicesCopy({ path }))
              : await scall<unknown>(
                  salesInvoicePaymentsReverse({
                    path: { invoice_id: id, payment_id: target?.id ?? "" },
                    body: { reason: text },
                  }),
                );
    setBusy(false);
    if (!result.ok) {
      setError(errorText(result));
      return;
    }
    setAsking(null);
    if (what === "delete") {
      router.back();
      return;
    }
    if (what === "copy") {
      const made = result.data as Invoice;
      router.replace({ pathname: "/sales/invoice/[id]", params: { id: made.id } });
      return;
    }
    setMessage(t(`salDone.${what}` as MessageKey));
    loaded.reload();
  }

  if (!inv)
    return (
      <Screen testID="invoice">
        <Missing failed={loaded.failed} reload={loaded.reload} />
      </Screen>
    );
  const payments = inv.payments ?? [];
  const reverseTarget = typeof asking === "object" && asking ? asking.reverse : null;
  return (
    <Screen
      testID="invoice"
      overlay={
        <Snackbar message={message} onDismiss={() => setMessage("")} testID="invoice-flash" />
      }
    >
      <PageHeader
        icon={Receipt}
        title={inv.number || t("salDraftInvoice")}
        subtitle={inv.party.name}
        testID="invoice-header"
      >
        <InvoiceStatus status={inv.status} daysOverdue={inv.days_overdue} />
      </PageHeader>
      {inv.status === "void" ? (
        <Notice tone="danger" testID="invoice-void-banner">
          {[t("salVoidBanner"), inv.void_reason].filter(Boolean).join(" ")}
        </Notice>
      ) : null}
      {inv.can_edit ? (
        <Button
          label={t("salEdit")}
          kind="outlined"
          onPress={() => router.push({ pathname: "/sales/invoices/edit", params: { id: inv.id } })}
          testID="invoice-edit"
        />
      ) : null}
      {inv.can_issue ? (
        <Button
          label={t("salIssue")}
          onPress={() => {
            setError("");
            setAsking("issue");
          }}
          testID="invoice-issue"
        />
      ) : null}
      {inv.can_record_payment ? (
        <Button
          label={t("salRecordPayment")}
          onPress={() => setPaying(true)}
          testID="invoice-pay"
        />
      ) : null}
      {inv.can_copy ? (
        <Button
          label={t("salCopy")}
          kind="outlined"
          busy={busy}
          onPress={() => void run("copy")}
          testID="invoice-copy"
        />
      ) : null}
      {inv.can_void ? (
        <Button
          label={t("salVoid")}
          kind="danger"
          onPress={() => {
            setError("");
            setAsking("void");
          }}
          testID="invoice-void"
        />
      ) : null}
      {inv.can_delete ? (
        <Button
          label={t("salDeleteDraft")}
          kind="danger"
          onPress={() => {
            setError("");
            setAsking("delete");
          }}
          testID="invoice-delete"
        />
      ) : null}
      {inv.status !== "draft" ? <PdfButton kind="invoice" id={inv.id} number={inv.number} /> : null}
      {error && !asking ? <ErrorText testID="invoice-action-error">{error}</ErrorText> : null}
      <SectionCard title={t("salDetails")} padded={false}>
        <ListGroup>
          <ListRow
            title={t("salCustomer")}
            value={inv.party.name}
            onPress={
              access.parties
                ? () =>
                    router.push({ pathname: "/sales/customer/[id]", params: { id: inv.party.id } })
                : undefined
            }
            chevron={access.parties}
            testID="invoice-customer"
          />
          {inv.contact ? <ListRow title={t("salContact")} value={inv.contact.name} /> : null}
          {inv.owner ? <ListRow title={t("salSalesperson")} value={inv.owner.name} /> : null}
          {inv.issue_date ? (
            <ListRow title={t("salIssueDate")} value={longDay(inv.issue_date)} />
          ) : null}
          {inv.due_date ? <ListRow title={t("salDueDate")} value={longDay(inv.due_date)} /> : null}
          <ListRow title={t("salPaymentTerms")} value={String(inv.payment_terms_days)} />
          {inv.source_quotation ? (
            <ListRow
              title={t("salFromQuotation")}
              value={inv.source_quotation.number}
              onPress={
                access.quotations
                  ? () =>
                      router.push({
                        pathname: "/sales/quotation/[id]",
                        params: { id: inv.source_quotation?.id ?? "" },
                      })
                  : undefined
              }
              chevron={access.quotations}
              testID="invoice-source"
            />
          ) : null}
        </ListGroup>
      </SectionCard>
      <LinesCard lines={inv.lines ?? []} currency={inv.currency} />
      <TotalsCard
        doc={inv}
        extra={
          inv.status !== "draft" ? (
            <>
              <ListRow
                title={t("salPaid")}
                value={money(inv.paid_total, inv.currency)}
                testID="invoice-paid"
              />
              <ListRow
                title={t("salBalance")}
                value={money(inv.balance, inv.currency)}
                testID="invoice-balance"
              />
            </>
          ) : null
        }
      />
      {inv.notes || inv.terms ? (
        <SectionCard padded={false}>
          <ListGroup>
            {inv.notes ? <ListRow title={t("salNotes")} value={inv.notes} /> : null}
            {inv.terms ? <ListRow title={t("salTerms")} value={inv.terms} /> : null}
          </ListGroup>
        </SectionCard>
      ) : null}
      {inv.status !== "draft" ? (
        <SectionCard title={t("salPayments")} padded={false} testID="invoice-payments">
          {payments.length === 0 ? (
            <View style={styles.pad}>
              <Txt variant="secondary" tone="muted" testID="payments-none">
                {t("salPaymentsNone")}
              </Txt>
            </View>
          ) : (
            <ListGroup>
              {payments.map((p) => (
                <View key={p.id}>
                  <ListRow
                    title={`${money(p.amount, inv.currency)} · ${t(`salMethod.${p.method}` as MessageKey)}`}
                    subtitle={[
                      longDay(p.paid_on),
                      p.recorded_by.name,
                      p.reference,
                      p.is_reversal ? t("salReversal") : null,
                      p.is_reversed ? t("salReversed") : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    chevron={false}
                    testID={`payment-${p.id}`}
                  />
                  {inv.can_reverse_payment && !p.is_reversal && !p.is_reversed ? (
                    <View style={styles.rowAction}>
                      <Button
                        label={t("salReversePayment")}
                        kind="text"
                        fullWidth={false}
                        onPress={() => {
                          setError("");
                          setAsking({ reverse: p });
                        }}
                        testID={`payment-reverse-${p.id}`}
                      />
                    </View>
                  ) : null}
                </View>
              ))}
            </ListGroup>
          )}
        </SectionCard>
      ) : null}
      <HistoryCard rows={inv.history ?? []} label={invoiceStatus} />
      <FilesSection
        kind="invoice"
        recordId={inv.id}
        files={inv.documents ?? []}
        canManage={access.invoicesManage}
        onChanged={(m) => {
          setMessage(m);
          loaded.reload();
        }}
      />
      <ConfirmDialog
        visible={asking === "issue"}
        title={t("salIssueTitle")}
        body={t("salIssueBody")}
        confirmLabel={t("salIssue")}
        busy={busy}
        error={error}
        onConfirm={() => void run("issue")}
        onCancel={() => setAsking(null)}
        testID="invoice-confirm-issue"
      />
      <ConfirmDialog
        visible={asking === "delete"}
        title={t("salDeleteTitle")}
        body={t("salDeleteBody")}
        confirmLabel={t("salDeleteDraft")}
        danger
        busy={busy}
        error={error}
        onConfirm={() => void run("delete")}
        onCancel={() => setAsking(null)}
        testID="invoice-confirm-delete"
      />
      <AskDialog
        visible={asking === "void"}
        title={t("salVoidTitle")}
        body={t("salVoidBody")}
        confirmLabel={t("salVoid")}
        danger
        field={t("salReason")}
        required
        busy={busy}
        error={error}
        onConfirm={(reason) => void run("void", reason)}
        onCancel={() => setAsking(null)}
        testID="invoice-confirm-void"
      />
      <AskDialog
        visible={reverseTarget !== null}
        title={t("salReverseTitle")}
        body={
          reverseTarget
            ? t("salReverseBody", {
                amount: money(reverseTarget.amount, inv.currency),
                date: longDay(reverseTarget.paid_on) ?? reverseTarget.paid_on,
              })
            : undefined
        }
        confirmLabel={t("salReversePayment")}
        danger
        field={t("salReason")}
        required
        busy={busy}
        error={error}
        onConfirm={(reason) => void run("reverse", reason)}
        onCancel={() => setAsking(null)}
        testID="invoice-confirm-reverse"
      />
      <FormSheet
        visible={paying}
        title={t("salRecordPayment")}
        onClose={() => setPaying(false)}
        testID="payment-sheet"
      >
        {paying ? (
          <PaymentBody
            invoice={inv}
            onDone={() => {
              setPaying(false);
              setMessage(t("salDone.payment"));
              loaded.reload();
            }}
          />
        ) : null}
      </FormSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  pad: { padding: space.lg, gap: space.md },
  rowAction: { paddingHorizontal: space.lg, paddingBottom: space.sm, alignItems: "flex-start" },
});
