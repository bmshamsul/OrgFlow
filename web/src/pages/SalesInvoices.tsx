import { useQueryPage, useQuerySearch, useQueryState } from "../queryState";
import {
  salesInvoicePaymentsRecord,
  salesInvoicePaymentsReverse,
  salesInvoicesCopy,
  salesInvoicesDelete,
  salesInvoicesGet,
  salesInvoicesIssue,
  salesInvoicesList,
  salesInvoicesVoid,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Receipt } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { TextArea, downloadFrom } from "../components/LeaveBits";
import {
  DocumentsPanel,
  Figure,
  HistoryList,
  InvoiceStatus,
  LinesTable,
  Totals,
  dateText,
} from "../components/SalesBits";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SearchField,
  SectionCard,
  SelectField,
  StatusPill,
  TableWrap,
  TextField,
} from "../components/ui";
import { can } from "../permissions";
import {
  INVOICE_STATUSES,
  PAYMENT_METHODS,
  as,
  mayInvoices,
  mayParties,
  mayQuotations,
  useDebounced,
  useMoney,
  useToday,
  type Invoice,
  type Page as PageOf,
  type Payment,
} from "../salesData";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

export function InvoicesPage() {
  const { me } = useSession();
  const money = useMoney();
  const [status, setStatus] = useQueryState("status", "");
  const [q, setQ] = useQuerySearch("q");
  const [page, setPage] = useQueryPage();
  const search = useDebounced(q);
  const allowed = mayInvoices(me);
  const list = useQuery({
    enabled: allowed,
    queryKey: ["sales", "invoices", "list", { status, search, page }],
    queryFn: () =>
      call(
        salesInvoicesList({
          query: {
            page,
            page_size: PAGE_SIZE,
            status: status || undefined,
            q: search || undefined,
          },
        }),
      ).then((r) => as<PageOf<Invoice>>(r)),
    retry: false,
  });
  if (!allowed) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("salInvoices")}
      description={t("salInvoicesDescription")}
      actions={
        can(me, "sales.invoice.manage") ? (
          <ButtonLink kind="primary" icon={Plus} to="/sales/invoices/new">
            {t("salNewInvoice")}
          </ButtonLink>
        ) : undefined
      }
    >
      <SectionCard flush>
        <div className="toolbar" role="search">
          <SearchField
            label={t("search")}
            placeholder={t("salSearchDocuments")}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <FilterSelect
            label={t("salFilterStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("salAllStatuses") },
              ...INVOICE_STATUSES.map((s) => ({
                value: s,
                label: t(`salIStatus.${s}` as MessageKey),
              })),
            ]}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Receipt} title={t("salInvoicesNone")} body={t("salInvoicesNoneBody")} />
        ) : (
          <>
            <TableWrap label={t("salInvoices")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("salNumber")}</th>
                    <th scope="col">{t("salCustomer")}</th>
                    <th scope="col">{t("salDueDate")}</th>
                    <th scope="col" className="cell-num">
                      {t("salTotal")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("salBalance")}
                    </th>
                    <th scope="col">{t("status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">
                        <Link to={`/sales/invoices/${row.id}`}>
                          {row.number || t("salDraftNumber")}
                        </Link>
                      </th>
                      <td>{row.party.name}</td>
                      <td>{dateText(row.due_date)}</td>
                      <td className="cell-num">{money(row.total, row.currency)}</td>
                      <td className="cell-num">
                        {row.balance === null ? "" : money(row.balance, row.currency)}
                      </td>
                      <td>
                        <InvoiceStatus status={row.status} daysOverdue={row.days_overdue} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
    </Page>
  );
}

type Asking = "void" | "delete" | "issue" | "payment" | { reverse: Payment } | null;

export function InvoicePage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const money = useMoney();
  const today = useToday();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const allowed = mayInvoices(me);
  const detail = useQuery({
    enabled: allowed && Boolean(id),
    queryKey: ["sales", "invoice", "one", id],
    queryFn: () => call(salesInvoicesGet({ path: { invoice_id: id } })).then((r) => as<Invoice>(r)),
    retry: false,
  });
  const [asking, setAsking] = useState<Asking>(null);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("bank");
  const [paidOn, setPaidOn] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [pdfError, setPdfError] = useState<unknown>(null);
  const finish = (message: MessageKey) => {
    setAsking(null);
    setReason("");
    setAmount("");
    setReference("");
    setNote("");
    void queryClient.invalidateQueries({ queryKey: ["sales"] });
    toast(t(message));
  };
  const path = { invoice_id: id };
  const issue = useMutation({
    mutationFn: () => call(salesInvoicesIssue({ path })),
    onSuccess: () => finish("salDone.issue"),
  });
  const copy = useMutation({
    mutationFn: async () => as<Invoice>(await call(salesInvoicesCopy({ path }))),
    onSuccess: (made) => {
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      toast(t("salDone.copy"));
      navigate(`/sales/invoices/${made.id}/edit`);
    },
  });
  const remove = useMutation({
    mutationFn: () => call(salesInvoicesDelete({ path })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      toast(t("salDone.delete"));
      navigate("/sales/invoices");
    },
  });
  const voidIt = useMutation({
    mutationFn: () => call(salesInvoicesVoid({ path, body: { reason } })),
    onSuccess: () => finish("salDone.void"),
  });
  const pay = useMutation({
    mutationFn: () =>
      call(
        salesInvoicePaymentsRecord({
          path,
          body: {
            amount,
            method,
            paid_on: paidOn || today,
            reference,
            note,
          },
        }),
      ),
    onSuccess: () => finish("salDone.payment"),
  });
  const reverse = useMutation({
    mutationFn: (payment: Payment) =>
      call(
        salesInvoicePaymentsReverse({
          path: { invoice_id: id, payment_id: payment.id },
          body: { reason },
        }),
      ),
    onSuccess: () => finish("salDone.reverse"),
  });
  if (!allowed) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.isError || !detail.data) return <NotFound />;
  const inv = detail.data;
  const manage = can(me, "sales.invoice.manage");
  const close = () => {
    setAsking(null);
    issue.reset();
    voidIt.reset();
    pay.reset();
    reverse.reset();
    remove.reset();
  };
  const payErrors = pay.error instanceof ApiError ? pay.error.fieldErrors() : {};
  const reverseTarget = typeof asking === "object" && asking ? asking.reverse : null;
  const customer = mayParties(me) ? (
    <Link to={`/sales/customers/${inv.party.id}`}>{inv.party.name}</Link>
  ) : (
    inv.party.name
  );
  const payments = inv.payments ?? [];
  return (
    <Page
      title={inv.number || t("salDraftInvoice")}
      description={t("salInvoice")}
      back={{ to: "/sales/invoices", label: t("salNavInvoices") }}
      actions={
        <>
          {inv.can_edit ? (
            <ButtonLink to={`/sales/invoices/${inv.id}/edit`}>{t("salEdit")}</ButtonLink>
          ) : null}
          {inv.can_issue ? (
            <Button kind="primary" onClick={() => setAsking("issue")}>
              {t("salIssue")}
            </Button>
          ) : null}
          {inv.can_record_payment ? (
            <Button
              kind="primary"
              onClick={() => {
                setAmount(inv.balance ?? "");
                setPaidOn("");
                setAsking("payment");
              }}
            >
              {t("salRecordPayment")}
            </Button>
          ) : null}
          {inv.status !== "draft" ? (
            <Button
              onClick={() => {
                setPdfError(null);
                downloadFrom(
                  `/api/v1/sales/invoices/${inv.id}/pdf`,
                  `${inv.number || "invoice"}.pdf`,
                ).catch((error: unknown) => setPdfError(error ?? new ApiError(0, "NETWORK", "")));
              }}
            >
              {t("salDownloadPdf")}
            </Button>
          ) : null}
          {inv.can_copy ? (
            <Button busy={copy.isPending} onClick={() => copy.mutate()}>
              {t("salCopy")}
            </Button>
          ) : null}
          {inv.can_void ? (
            <Button kind="danger" onClick={() => setAsking("void")}>
              {t("salVoid")}
            </Button>
          ) : null}
          {inv.can_delete ? (
            <Button kind="danger" onClick={() => setAsking("delete")}>
              {t("salDeleteDraft")}
            </Button>
          ) : null}
        </>
      }
    >
      <ErrorBanner error={pdfError} />
      <ErrorBanner error={copy.error} />
      {inv.status === "void" ? (
        <div className="banner banner-warning" role="status">
          <p>
            {t("salVoidBanner")}
            {inv.void_reason ? ` ${inv.void_reason}` : ""}
          </p>
        </div>
      ) : null}
      <SectionCard>
        <div className="fin-stat-row">
          <Figure label={t("status")}>
            <InvoiceStatus status={inv.status} daysOverdue={inv.days_overdue} />
          </Figure>
          <Figure label={t("salTotal")}>{money(inv.total, inv.currency)}</Figure>
          {inv.balance !== null ? (
            <Figure label={t("salBalance")}>{money(inv.balance, inv.currency)}</Figure>
          ) : null}
          <Figure label={t("salDueDate")}>{dateText(inv.due_date)}</Figure>
        </div>
        <DetailList
          rows={[
            { label: t("salCustomer"), value: customer },
            { label: t("salContact"), value: inv.contact?.name },
            { label: t("salSalesperson"), value: inv.owner?.name },
            { label: t("department"), value: inv.department?.name },
            { label: t("branch"), value: inv.branch?.name },
            { label: t("salIssueDate"), value: dateText(inv.issue_date) },
            { label: t("salPaymentTerms"), value: t("salDays", { count: inv.payment_terms_days }) },
            { label: t("salCurrency"), value: inv.currency },
            {
              label: t("salFromQuotation"),
              value: inv.source_quotation ? (
                mayQuotations(me) ? (
                  <Link to={`/sales/quotations/${inv.source_quotation.id}`}>
                    {inv.source_quotation.number}
                  </Link>
                ) : (
                  inv.source_quotation.number
                )
              ) : null,
            },
          ]}
        />
      </SectionCard>
      <SectionCard title={t("salLines")} flush>
        <LinesTable lines={inv.lines ?? []} currency={inv.currency} />
        <div className="sales-footer sales-footer-read">
          <Totals
            data={inv}
            currency={inv.currency}
            label={t("salSavedTotals")}
            extra={
              inv.status === "draft"
                ? undefined
                : [
                    { label: t("salPaid"), value: money(inv.paid_total, inv.currency) },
                    ...(inv.balance !== null
                      ? [
                          {
                            label: t("salBalance"),
                            value: money(inv.balance, inv.currency),
                            strong: true,
                          },
                        ]
                      : []),
                  ]
            }
          />
        </div>
      </SectionCard>
      {inv.status !== "draft" ? (
        <SectionCard title={t("salPayments")} flush>
          {payments.length === 0 ? (
            <p className="muted sales-pad">{t("salPaymentsNone")}</p>
          ) : (
            <TableWrap label={t("salPayments")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("salPaidOn")}</th>
                    <th scope="col" className="cell-num">
                      {t("salAmount")}
                    </th>
                    <th scope="col">{t("salMethod")}</th>
                    <th scope="col">{t("salReference")}</th>
                    <th scope="col">{t("salRecordedBy")}</th>
                    <th scope="col">
                      <span className="sr-only">{t("actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <th scope="row">{dateText(p.paid_on)}</th>
                      <td className="cell-num">{money(p.amount, inv.currency)}</td>
                      <td>
                        {t(`salMethod.${p.method}` as MessageKey)}
                        {p.is_reversal ? (
                          <>
                            {" "}
                            <StatusPill tone="neutral">{t("salReversal")}</StatusPill>
                          </>
                        ) : null}
                        {p.is_reversed ? (
                          <>
                            {" "}
                            <StatusPill tone="neutral">{t("salReversed")}</StatusPill>
                          </>
                        ) : null}
                      </td>
                      <td>{p.reference || p.note}</td>
                      <td>{p.recorded_by.name}</td>
                      <td>
                        {inv.can_reverse_payment && !p.is_reversal && !p.is_reversed ? (
                          <Button
                            kind="ghost"
                            onClick={() => {
                              setReason("");
                              setAsking({ reverse: p });
                            }}
                          >
                            {t("salReversePayment")}
                            <span className="sr-only">
                              {" "}
                              {dateText(p.paid_on)} {money(p.amount, inv.currency)}
                            </span>
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </SectionCard>
      ) : null}
      {inv.notes || inv.terms ? (
        <SectionCard title={t("salNotesTerms")}>
          <DetailList
            rows={[
              {
                label: t("salNotes"),
                value: inv.notes ? <span className="sales-text">{inv.notes}</span> : null,
              },
              {
                label: t("salTerms"),
                value: inv.terms ? <span className="sales-text">{inv.terms}</span> : null,
              },
            ]}
          />
        </SectionCard>
      ) : null}
      <SectionCard title={t("salDocuments")}>
        <DocumentsPanel
          kind="invoice"
          recordId={inv.id}
          files={inv.documents ?? []}
          canManage={manage}
          invalidate={["sales", "invoice", "one", inv.id]}
        />
      </SectionCard>
      <SectionCard title={t("salHistory")}>
        <HistoryList rows={inv.history ?? []} kind="i" />
      </SectionCard>

      <ConfirmDialog
        open={asking === "issue"}
        title={t("salIssueTitle")}
        body={t("salIssueBody")}
        confirmLabel={t("salIssue")}
        busy={issue.isPending}
        onConfirm={() => issue.mutate()}
        onCancel={close}
        error={<ErrorBanner error={issue.error} />}
      />
      <ConfirmDialog
        open={asking === "delete"}
        title={t("salDeleteTitle")}
        body={t("salDeleteBody")}
        confirmLabel={t("salDeleteDraft")}
        danger
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
        onCancel={close}
        error={<ErrorBanner error={remove.error} />}
      />
      <ConfirmDialog
        open={asking === "void"}
        title={t("salVoidTitle")}
        body={t("salVoidBody")}
        confirmLabel={t("salVoid")}
        danger
        busy={voidIt.isPending}
        onConfirm={() => voidIt.mutate()}
        onCancel={close}
        error={<ErrorBanner error={voidIt.error} />}
      >
        <TextArea
          label={t("salReason")}
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
          error={
            voidIt.error instanceof ApiError ? voidIt.error.fieldErrors()["reason"] : undefined
          }
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === "payment"}
        title={t("salRecordPayment")}
        confirmLabel={t("salRecordPaymentConfirm")}
        busy={pay.isPending}
        onConfirm={() => pay.mutate()}
        onCancel={close}
        error={<ErrorBanner error={Object.keys(payErrors).length ? null : pay.error} />}
      >
        <p className="dialog-text">
          {t("salPaymentBody", { balance: money(inv.balance, inv.currency) })}
        </p>
        <div className="stack">
          <TextField
            label={t("salAmount")}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={payErrors["amount"]}
          />
          <TextField
            label={t("salPaidOn")}
            type="date"
            value={paidOn || today}
            max={today}
            onChange={(e) => setPaidOn(e.target.value)}
            error={payErrors["paid_on"]}
          />
          <SelectField
            label={t("salMethod")}
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            options={PAYMENT_METHODS.map((m) => ({
              value: m,
              label: t(`salMethod.${m}` as MessageKey),
            }))}
            error={payErrors["method"]}
          />
          <TextField
            label={t("salReference")}
            value={reference}
            maxLength={100}
            onChange={(e) => setReference(e.target.value)}
            error={payErrors["reference"]}
          />
          <TextArea
            label={t("salNote")}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            error={payErrors["note"]}
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={reverseTarget !== null}
        title={t("salReverseTitle")}
        body={
          reverseTarget
            ? t("salReverseBody", {
                amount: money(reverseTarget.amount, inv.currency),
                date: dateText(reverseTarget.paid_on),
              })
            : undefined
        }
        confirmLabel={t("salReversePayment")}
        danger
        busy={reverse.isPending}
        onConfirm={() => reverseTarget && reverse.mutate(reverseTarget)}
        onCancel={close}
        error={<ErrorBanner error={reverse.error} />}
      >
        <TextArea
          label={t("salReason")}
          value={reason}
          maxLength={500}
          onChange={(e) => setReason(e.target.value)}
        />
      </ConfirmDialog>
    </Page>
  );
}
