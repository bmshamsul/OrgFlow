import { useQueryPage, useQuerySearch, useQueryState } from "../queryState";
import {
  salesQuotationsAccept,
  salesQuotationsCancel,
  salesQuotationsConvert,
  salesQuotationsDecline,
  salesQuotationsGet,
  salesQuotationsList,
  salesQuotationsRevise,
  salesQuotationsSend,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { TextArea, downloadFrom } from "../components/LeaveBits";
import {
  DocumentsPanel,
  Figure,
  HistoryList,
  LinesTable,
  QuotationStatus,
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
  TableWrap,
} from "../components/ui";
import { can } from "../permissions";
import {
  QUOTATION_STATUSES,
  as,
  mayInvoices,
  mayParties,
  mayQuotations,
  useDebounced,
  useMoney,
  type Page as PageOf,
  type Quotation,
} from "../salesData";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

export function QuotationsPage() {
  const { me } = useSession();
  const money = useMoney();
  const [status, setStatus] = useQueryState("status", "");
  const [q, setQ] = useQuerySearch("q");
  const [page, setPage] = useQueryPage();
  const search = useDebounced(q);
  const allowed = mayQuotations(me);
  const list = useQuery({
    enabled: allowed,
    queryKey: ["sales", "quotations", "list", { status, search, page }],
    queryFn: () =>
      call(
        salesQuotationsList({
          query: {
            page,
            page_size: PAGE_SIZE,
            status: status || undefined,
            q: search || undefined,
          },
        }),
      ).then((r) => as<PageOf<Quotation>>(r)),
    retry: false,
  });
  if (!allowed) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("salQuotations")}
      description={t("salQuotationsDescription")}
      actions={
        can(me, "sales.quotation.manage") ? (
          <ButtonLink kind="primary" icon={Plus} to="/sales/quotations/new">
            {t("salNewQuotation")}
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
              ...QUOTATION_STATUSES.map((s) => ({
                value: s,
                label: t(`salQStatus.${s}` as MessageKey),
              })),
            ]}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={t("salQuotationsNone")}
            body={t("salQuotationsNoneBody")}
          />
        ) : (
          <>
            <TableWrap label={t("salQuotations")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("salNumber")}</th>
                    <th scope="col">{t("salCustomer")}</th>
                    <th scope="col">{t("salSalesperson")}</th>
                    <th scope="col">{t("salValidUntil")}</th>
                    <th scope="col" className="cell-num">
                      {t("salTotal")}
                    </th>
                    <th scope="col">{t("status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <th scope="row">
                        <Link to={`/sales/quotations/${row.id}`}>{row.number}</Link>
                      </th>
                      <td>{row.party.name}</td>
                      <td>{row.owner?.name}</td>
                      <td>{dateText(row.valid_until)}</td>
                      <td className="cell-num">{money(row.total, row.currency)}</td>
                      <td>
                        <QuotationStatus status={row.status} />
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

type Action = "send" | "accept" | "decline" | "cancel" | "revise" | "convert";
type Asking = "accept" | "decline" | "cancel" | null;

export function QuotationPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const money = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const allowed = mayQuotations(me);
  const detail = useQuery({
    enabled: allowed && Boolean(id),
    queryKey: ["sales", "quotation", "one", id],
    queryFn: () =>
      call(salesQuotationsGet({ path: { quotation_id: id } })).then((r) => as<Quotation>(r)),
    retry: false,
  });
  const [asking, setAsking] = useState<Asking>(null);
  const [note, setNote] = useState("");
  const [pdfError, setPdfError] = useState<unknown>(null);
  const act = useMutation({
    mutationFn: async (what: Action) => {
      const path = { quotation_id: id };
      if (what === "send") return as<Quotation>(await call(salesQuotationsSend({ path })));
      if (what === "revise") return as<Quotation>(await call(salesQuotationsRevise({ path })));
      if (what === "convert") return as<Quotation>(await call(salesQuotationsConvert({ path })));
      const body = { note };
      if (what === "accept")
        return as<Quotation>(await call(salesQuotationsAccept({ path, body })));
      if (what === "decline")
        return as<Quotation>(await call(salesQuotationsDecline({ path, body })));
      return as<Quotation>(await call(salesQuotationsCancel({ path, body })));
    },
    onSuccess: (result, what) => {
      setAsking(null);
      setNote("");
      void queryClient.invalidateQueries({ queryKey: ["sales"] });
      toast(t(`salDone.${what}` as MessageKey));
      if (what === "revise") navigate(`/sales/quotations/${result.id}/edit`);
      // Converting answers with the new draft invoice, which opens next.
      if (what === "convert") navigate(`/sales/invoices/${result.id}`);
    },
  });
  if (!allowed) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.isError || !detail.data) return <NotFound />;
  const q = detail.data;
  const manage = can(me, "sales.quotation.manage");
  const customerLink = mayParties(me) ? (
    <Link to={`/sales/customers/${q.party.id}`}>{q.party.name}</Link>
  ) : (
    q.party.name
  );
  return (
    <Page
      title={q.number}
      description={t("salQuotation")}
      back={{ to: "/sales/quotations", label: t("salNavQuotations") }}
      actions={
        <>
          {q.can_edit ? (
            <ButtonLink to={`/sales/quotations/${q.id}/edit`}>{t("salEdit")}</ButtonLink>
          ) : null}
          {q.can_send ? (
            <Button
              kind="primary"
              busy={act.isPending && act.variables === "send"}
              onClick={() => act.mutate("send")}
            >
              {t("salSend")}
            </Button>
          ) : null}
          {q.can_accept ? (
            <Button kind="primary" onClick={() => setAsking("accept")}>
              {t("salAccept")}
            </Button>
          ) : null}
          {q.can_decline ? (
            <Button onClick={() => setAsking("decline")}>{t("salDecline")}</Button>
          ) : null}
          {q.can_convert ? (
            <Button
              kind="primary"
              busy={act.isPending && act.variables === "convert"}
              onClick={() => act.mutate("convert")}
            >
              {t("salConvert")}
            </Button>
          ) : null}
          {q.can_revise ? (
            <Button
              busy={act.isPending && act.variables === "revise"}
              onClick={() => act.mutate("revise")}
            >
              {t("salRevise")}
            </Button>
          ) : null}
          <Button
            onClick={() => {
              setPdfError(null);
              downloadFrom(
                `/api/v1/sales/quotations/${q.id}/pdf`,
                `${q.number || "quotation"}.pdf`,
              ).catch((error: unknown) => setPdfError(error ?? new ApiError(0, "NETWORK", "")));
            }}
          >
            {t("salDownloadPdf")}
          </Button>
          {q.can_cancel ? (
            <Button kind="danger" onClick={() => setAsking("cancel")}>
              {t("salCancelQuotation")}
            </Button>
          ) : null}
        </>
      }
    >
      <ErrorBanner error={pdfError} />
      {!asking ? <ErrorBanner error={act.error} /> : null}
      <SectionCard>
        <div className="fin-stat-row">
          <Figure label={t("status")}>
            <QuotationStatus status={q.status} />
          </Figure>
          <Figure label={t("salTotal")}>{money(q.total, q.currency)}</Figure>
          <Figure label={t("salValidUntil")}>{dateText(q.valid_until)}</Figure>
        </div>
        <DetailList
          rows={[
            { label: t("salCustomer"), value: customerLink },
            { label: t("salContact"), value: q.contact?.name },
            { label: t("salSalesperson"), value: q.owner?.name },
            { label: t("department"), value: q.department?.name },
            { label: t("branch"), value: q.branch?.name },
            { label: t("salIssueDate"), value: dateText(q.issue_date) },
            { label: t("salCurrency"), value: q.currency },
            {
              label: t("salReplaces"),
              value: q.revision_of ? (
                <Link to={`/sales/quotations/${q.revision_of.id}`}>{q.revision_of.number}</Link>
              ) : null,
            },
            {
              label: t("salInvoice"),
              value:
                q.invoice && mayInvoices(me) ? (
                  <Link to={`/sales/invoices/${q.invoice.id}`}>
                    {q.invoice.number || t("salDraftNumber")}
                  </Link>
                ) : (
                  q.invoice?.number
                ),
            },
          ]}
        />
      </SectionCard>
      <SectionCard title={t("salLines")} flush>
        <LinesTable lines={q.lines ?? []} currency={q.currency} />
        <div className="sales-footer sales-footer-read">
          <Totals data={q} currency={q.currency} label={t("salSavedTotals")} />
        </div>
      </SectionCard>
      {q.notes || q.terms ? (
        <SectionCard title={t("salNotesTerms")}>
          <DetailList
            rows={[
              {
                label: t("salNotes"),
                value: q.notes ? <span className="sales-text">{q.notes}</span> : null,
              },
              {
                label: t("salTerms"),
                value: q.terms ? <span className="sales-text">{q.terms}</span> : null,
              },
            ]}
          />
        </SectionCard>
      ) : null}
      <SectionCard title={t("salDocuments")}>
        <DocumentsPanel
          kind="quotation"
          recordId={q.id}
          files={q.documents ?? []}
          canManage={manage && q.status !== "converted"}
          invalidate={["sales", "quotation", "one", q.id]}
        />
      </SectionCard>
      <SectionCard title={t("salHistory")}>
        <HistoryList rows={q.history ?? []} kind="q" />
      </SectionCard>
      <ConfirmDialog
        open={asking !== null}
        title={asking ? t(`salAsk.${asking}.title` as MessageKey) : ""}
        body={asking ? t(`salAsk.${asking}.body` as MessageKey) : undefined}
        confirmLabel={asking ? t(`salAsk.${asking}.confirm` as MessageKey) : ""}
        danger={asking === "cancel"}
        busy={act.isPending}
        onConfirm={() => asking && act.mutate(asking)}
        onCancel={() => {
          setAsking(null);
          act.reset();
        }}
        error={<ErrorBanner error={act.error} />}
      >
        <TextArea
          label={t("salNoteOptional")}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
      </ConfirmDialog>
    </Page>
  );
}
