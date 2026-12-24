import { useQueryPage, useQueryState } from "../queryState";
import {
  financeAdvancesGet,
  financeAdvancesList,
  financeAdvancesMyCancel,
  financeAdvancesMyCreate,
  financeAdvancesMyGet,
  financeAdvancesMyList,
  financeAdvancesMyResubmit,
  financeAdvancesPay,
  financeAdvancesRepay,
  financeAdvancesSettle,
  financeExpensesList,
  financeReimbursementsPayable,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HandCoins, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { PrintButton } from "../components/PrintPdf";
import {
  AdvanceStatus,
  Figure,
  HistoryList,
  PaymentFields,
  StatusPill,
} from "../components/FinanceBits";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  DetailList,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
} from "../components/ui";
import { formatDate } from "../format";
import {
  ADVANCE_STATUSES,
  as,
  useFinanceOn,
  useMoney,
  useToday,
  type Advance,
  type Claim,
  type Page as PageOf,
} from "../financeData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

function AdvanceTable({
  rows,
  label,
  showEmployee = false,
}: {
  rows: Advance[];
  label: string;
  showEmployee?: boolean;
}) {
  const money = useMoney();
  return (
    <TableWrap label={label}>
      <table className="data-table">
        <thead>
          <tr>
            <th scope="col">{t("finNumber")}</th>
            <th scope="col">{t("finAdvPurpose")}</th>
            {showEmployee ? <th scope="col">{t("finEmployee")}</th> : null}
            <th scope="col" className="cell-num">
              {t("finAdvAmount")}
            </th>
            <th scope="col" className="cell-num">
              {t("finAdvOutstanding")}
            </th>
            <th scope="col">{t("finAdvSettleBy")}</th>
            <th scope="col">{t("status")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td>{a.number || t("finDraftNumber")}</td>
              <th scope="row">
                <Link to={`/finance/advances/${a.id}`}>{a.purpose}</Link>
              </th>
              {showEmployee ? (
                <td>
                  {a.employee.full_name}
                  {a.employee.department ? (
                    <span className="fin-sub">{a.employee.department.name}</span>
                  ) : null}
                </td>
              ) : null}
              <td className="cell-num">{money(a.amount, a.currency)}</td>
              <td className="cell-num">
                {["paid", "partly_repaid"].includes(a.status)
                  ? money(a.outstanding, a.currency)
                  : ""}
              </td>
              <td>{formatDate(a.expected_settlement_on)}</td>
              <td>
                <AdvanceStatus status={a.status} />
                {a.overdue ? (
                  <>
                    {" "}
                    <StatusPill tone="danger">{t("finOverdue")}</StatusPill>
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}

/** Own advances, and the dialog that asks for a new one. */
export function MyAdvances() {
  const on = useFinanceOn("advances");
  const { me } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const today = useToday();
  const [status, setStatus] = useQueryState("status", "");
  const [page, setPage] = useQueryPage();
  const [asking, setAsking] = useState(false);
  const [purpose, setPurpose] = useState("");
  const [amount, setAmount] = useState("");
  const [settleBy, setSettleBy] = useState("");
  const list = useQuery({
    enabled: on,
    queryKey: ["finance", "advances", "mine", { status, page }],
    queryFn: () =>
      call(
        financeAdvancesMyList({
          query: { page, page_size: PAGE_SIZE, status: status || undefined },
        }),
      ).then((r) => as<PageOf<Advance>>(r)),
    retry: false,
  });
  const ask = useMutation({
    mutationFn: () =>
      call(
        financeAdvancesMyCreate({
          body: { purpose, amount, expected_settlement_on: settleBy },
        }),
      ),
    onSuccess: () => {
      toast(t("finAdvSent"));
      setAsking(false);
      setPurpose("");
      setAmount("");
      setSettleBy("");
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
  });
  if (!on || !can(me, "finance.advance.create")) return <NotFound />;
  const rows = list.data?.results ?? [];
  const errors = ask.error instanceof ApiError ? ask.error.fieldErrors() : {};
  return (
    <Page
      title={t("finAdvances")}
      description={t("finAdvancesDescription")}
      actions={
        <Button
          kind="primary"
          icon={Plus}
          onClick={() => {
            ask.reset();
            setAsking(true);
          }}
        >
          {t("finNewAdvance")}
        </Button>
      }
    >
      <SectionCard flush>
        <div className="toolbar">
          <FilterSelect
            label={t("finFilterStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("finAllStatuses") },
              ...ADVANCE_STATUSES.map((s) => ({
                value: s,
                label: t(`finAdv.${s}` as MessageKey),
              })),
            ]}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={HandCoins} title={t("finAdvNone")} body={t("finAdvNoneBody")} />
        ) : (
          <>
            <AdvanceTable rows={rows} label={t("finAdvances")} />
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={list.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
      <ConfirmDialog
        open={asking}
        title={t("finNewAdvance")}
        confirmLabel={t("finSend")}
        busy={ask.isPending}
        onConfirm={() => ask.mutate()}
        onCancel={() => setAsking(false)}
        error={<ErrorBanner error={ask.error} />}
      >
        <div className="stack">
          <TextField
            label={t("finAdvPurpose")}
            value={purpose}
            maxLength={300}
            onChange={(e) => setPurpose(e.target.value)}
            error={errors["purpose"]}
          />
          <TextField
            label={t("finAdvAmount")}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={errors["amount"]}
          />
          <TextField
            label={t("finAdvSettleBy")}
            type="date"
            value={settleBy}
            min={today}
            onChange={(e) => setSettleBy(e.target.value)}
            error={errors["expected_settlement_on"]}
          />
        </div>
      </ConfirmDialog>
    </Page>
  );
}

/** Advances of the people the viewer may see. */
export function TeamAdvances() {
  const on = useFinanceOn("advances");
  const { me } = useSession();
  const [status, setStatus] = useState("");
  const [overdue, setOverdue] = useState(false);
  const [page, setPage] = useQueryPage("team.");
  const allowed = on && can(me, "finance.advance.view");
  const list = useQuery({
    enabled: allowed,
    queryKey: ["finance", "advances", "team", { status, overdue, page }],
    queryFn: () =>
      call(
        financeAdvancesList({
          query: {
            page,
            page_size: PAGE_SIZE,
            status: status || undefined,
            overdue: overdue || undefined,
          },
        }),
      ).then((r) => as<PageOf<Advance>>(r)),
    retry: false,
  });
  if (!allowed) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page title={t("finAdvTeam")} description={t("finAdvTeamDescription")}>
      <SectionCard flush>
        <div className="toolbar">
          <FilterSelect
            label={t("finFilterStatus")}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            options={[
              { value: "", label: t("finAllStatuses") },
              ...ADVANCE_STATUSES.map((s) => ({
                value: s,
                label: t(`finAdv.${s}` as MessageKey),
              })),
            ]}
          />
          <Checkbox
            label={t("finOnlyOverdue")}
            checked={overdue}
            onChange={(e) => {
              setOverdue(e.target.checked);
              setPage(1);
            }}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={HandCoins} title={t("finAdvTeamNone")} body={t("finAdvTeamNoneBody")} />
        ) : (
          <>
            <AdvanceTable rows={rows} label={t("finAdvTeam")} showEmployee />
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

type Dialog = "cancel" | "pay" | "repay" | "settle" | null;

/** Approved claims of the advance's person that can be netted against it. */
function useSettleCandidates(advance: Advance | undefined, enabled: boolean) {
  const { me } = useSession();
  const viaView = can(me, "finance.expense.view");
  return useQuery({
    enabled: enabled && Boolean(advance),
    queryKey: ["finance", "settle-candidates", advance?.employee.id],
    queryFn: () =>
      (viaView
        ? call(
            financeExpensesList({
              query: { status: "approved", employee: advance?.employee.id, page_size: 50 },
            }),
          )
        : call(
            financeReimbursementsPayable({
              query: { employee: advance?.employee.id, page_size: 50 },
            }),
          )
      ).then((r) => as<PageOf<Claim>>(r).results),
  });
}

/** One advance: for its owner, or for someone who may see or manage it. */
export function AdvancePage() {
  const { id = "" } = useParams();
  const on = useFinanceOn("advances");
  const { me } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const money = useMoney();
  const today = useToday();
  const mine = can(me, "finance.advance.create");
  const detail = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["finance", "advances", "one", id],
    queryFn: async () => {
      try {
        if (mine)
          return as<Advance>(await call(financeAdvancesMyGet({ path: { advance_id: id } })));
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
      return as<Advance>(await call(financeAdvancesGet({ path: { advance_id: id } })));
    },
    retry: false,
  });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [method, setMethod] = useState("cash");
  const [date, setDate] = useState("");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [claimId, setClaimId] = useState("");
  const candidates = useSettleCandidates(detail.data, dialog === "settle");
  const done = (key: MessageKey) => {
    setDialog(null);
    setAmount("");
    setNote("");
    setReference("");
    toast(t(key));
    void queryClient.invalidateQueries({ queryKey: ["finance"] });
    void queryClient.invalidateQueries({ queryKey: ["approvals"] });
  };
  const path = { advance_id: id };
  const act = useMutation({
    mutationFn: async (what: "cancel" | "resubmit" | "pay" | "repay" | "settle") => {
      const paid_on = date || today;
      if (what === "cancel") return call(financeAdvancesMyCancel({ path }));
      if (what === "resubmit") return call(financeAdvancesMyResubmit({ path, body: {} }));
      if (what === "pay")
        return call(
          financeAdvancesPay({
            path,
            body: { method: method as "cash", paid_on, reference },
          }),
        );
      if (what === "repay")
        return call(
          financeAdvancesRepay({
            path,
            body: { amount, method: method as "cash", date: paid_on, note },
          }),
        );
      return call(financeAdvancesSettle({ path, body: { claim_id: claimId } }));
    },
    onSuccess: (result, what) => {
      if (what === "resubmit") {
        done("finAdvDone.resubmit");
        navigate(`/finance/advances/${(result as { id: string }).id}`);
        return;
      }
      done(`finAdvDone.${what}` as MessageKey);
    },
  });
  if (!on) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.error || !detail.data) return <NotFound />;
  const a = detail.data;
  const owns = a.employee.id === me?.employee?.id;
  const errors = act.error instanceof ApiError ? act.error.fieldErrors() : {};
  const open = (which: Exclude<Dialog, null>) => {
    act.reset();
    setDate("");
    setMethod(which === "pay" ? "bank" : "cash");
    setAmount(which === "repay" ? a.outstanding : "");
    setClaimId("");
    setDialog(which);
  };
  const pickable = (candidates.data ?? []).filter((c) => c.status === "approved");
  return (
    <Page
      title={a.purpose}
      description={a.number || t("finDraftNumber")}
      back={{ to: owns ? "/finance/advances" : "/finance/advances/team", label: t("finAdvBack") }}
      actions={
        <>
          {a.can_pay ? (
            <Button kind="primary" onClick={() => open("pay")}>
              {t("finAdvPay")}
            </Button>
          ) : null}
          {a.can_repay ? <Button onClick={() => open("repay")}>{t("finAdvRepay")}</Button> : null}
          {a.can_repay ? <Button onClick={() => open("settle")}>{t("finAdvSettle")}</Button> : null}
          <PrintButton
            path={`/api/v1/finance/advances/${owns && mine ? "me/" : ""}${a.id}/pdf`}
            name={`cash-advance-${a.number || "draft"}.pdf`}
          />
          {a.can_resubmit ? (
            <Button kind="primary" onClick={() => act.mutate("resubmit")}>
              {t("finApplyAgain")}
            </Button>
          ) : null}
          {a.can_cancel ? (
            <Button kind="danger" onClick={() => open("cancel")}>
              {t("finAdvCancel")}
            </Button>
          ) : null}
        </>
      }
    >
      <ErrorBanner error={dialog ? null : act.error} />
      <div className="fin-stat-row">
        <Figure label={t("finAdvAmount")}>{money(a.amount, a.currency)}</Figure>
        {["paid", "partly_repaid", "settled"].includes(a.status) ? (
          <>
            <Figure label={t("finAdvRepaid")}>{money(a.repaid, a.currency)}</Figure>
            <Figure label={t("finAdvOutstanding")}>{money(a.outstanding, a.currency)}</Figure>
          </>
        ) : null}
      </div>
      <SectionCard title={t("finDetails")}>
        <DetailList
          rows={[
            {
              label: t("status"),
              value: (
                <>
                  <AdvanceStatus status={a.status} />
                  {a.overdue ? (
                    <>
                      {" "}
                      <StatusPill tone="danger">{t("finOverdue")}</StatusPill>
                    </>
                  ) : null}
                </>
              ),
            },
            { label: t("finClaimedBy"), value: a.employee.full_name },
            { label: t("finDepartment"), value: a.employee.department?.name ?? "" },
            { label: t("finAdvRequestedOn"), value: formatDate(a.requested_on) },
            { label: t("finAdvSettleBy"), value: formatDate(a.expected_settlement_on) },
            { label: t("finAdvPaidOn"), value: a.paid_on ? formatDate(a.paid_on) : "" },
            {
              label: t("finMethod"),
              value: a.method ? t(`finMethod.${a.method}` as MessageKey) : "",
            },
            { label: t("finReference"), value: a.reference },
            { label: t("finPaidBy"), value: a.paid_by?.name ?? "" },
          ]}
        />
        {a.resubmission_of ? (
          <p className="muted">
            <Link to={`/finance/advances/${a.resubmission_of}`}>{t("finReopenedFrom")}</Link>
          </p>
        ) : null}
        {a.approval_request_id && (owns || can(me, "finance.advance.view")) ? (
          <p>
            <Link to={`/approvals/${a.approval_request_id}`}>{t("finSeeApproval")}</Link>
          </p>
        ) : null}
      </SectionCard>
      <SectionCard title={t("finRepayments")} flush>
        {(a.repayments ?? []).length === 0 ? (
          <p className="muted card-pad">{t("finRepaymentNone")}</p>
        ) : (
          <TableWrap label={t("finRepayments")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("date")}</th>
                  <th scope="col" className="cell-num">
                    {t("finAdvAmount")}
                  </th>
                  <th scope="col">{t("finMethod")}</th>
                  <th scope="col">{t("finRepaidBy")}</th>
                  <th scope="col">{t("finRepayNote")}</th>
                </tr>
              </thead>
              <tbody>
                {(a.repayments ?? []).map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{formatDate(r.date)}</th>
                    <td className="cell-num">{money(r.amount, a.currency)}</td>
                    <td>
                      {r.claim_id ? (
                        <Link to={`/finance/expenses/${r.claim_id}`}>{r.claim_number}</Link>
                      ) : (
                        t(`finMethod.${r.method}` as MessageKey)
                      )}
                    </td>
                    <td>{r.recorded_by_name}</td>
                    <td>{r.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
      <SectionCard title={t("finHistory")}>
        <HistoryList rows={a.history ?? []} claim={false} />
      </SectionCard>
      <ConfirmDialog
        open={dialog === "cancel"}
        title={t("finAdvCancelTitle")}
        body={t("finAdvCancelBody")}
        confirmLabel={t("finAdvCancel")}
        danger
        busy={act.isPending}
        onConfirm={() => act.mutate("cancel")}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "pay"}
        title={t("finAdvPayTitle")}
        confirmLabel={t("finPayConfirm")}
        busy={act.isPending}
        onConfirm={() => act.mutate("pay")}
        onCancel={() => setDialog(null)}
        error={<ErrorBanner error={act.error} />}
      >
        <div className="stack">
          <PaymentFields
            method={method}
            onMethod={setMethod}
            reference={reference}
            onReference={setReference}
            date={date || today}
            onDate={setDate}
            errors={errors}
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "repay"}
        title={t("finAdvRepayTitle")}
        confirmLabel={t("finAdvRepay")}
        busy={act.isPending}
        onConfirm={() => act.mutate("repay")}
        onCancel={() => setDialog(null)}
        error={<ErrorBanner error={act.error} />}
      >
        <div className="stack">
          <TextField
            label={t("finRepayAmount")}
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            error={errors["amount"]}
          />
          <PaymentFields
            method={method}
            onMethod={setMethod}
            date={date || today}
            onDate={setDate}
            note={note}
            onNote={setNote}
            errors={errors}
            dateLabel={t("finRepayDate")}
            methodLabel={t("finRepayMethod")}
            noteLabel={t("finRepayNote")}
            withReference={false}
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === "settle"}
        title={t("finAdvSettleTitle")}
        body={t("finAdvSettleBody")}
        confirmLabel={t("finAdvSettle")}
        busy={act.isPending}
        onConfirm={() => act.mutate("settle")}
        onCancel={() => setDialog(null)}
        error={<ErrorBanner error={act.error} />}
      >
        {candidates.isPending ? (
          <Loading />
        ) : pickable.length === 0 ? (
          <p className="muted">{t("finAdvSettleNone")}</p>
        ) : (
          <SelectField
            label={t("finAdvSettleClaim")}
            value={claimId}
            onChange={(e) => setClaimId(e.target.value)}
            options={[
              { value: "", label: t("choose") },
              ...pickable.map((c) => ({
                value: c.id,
                label: `${c.number} · ${c.title} · ${money(c.due, c.currency)}`,
              })),
            ]}
            error={errors["claim_id"]}
          />
        )}
      </ConfirmDialog>
    </Page>
  );
}
