import { useQueryPage, useQueryState } from "../queryState";
import {
  financeExpensesGet,
  financeExpensesMyCancel,
  financeExpensesMyCreate,
  financeExpensesMyDelete,
  financeExpensesMyGet,
  financeExpensesMyList,
  financeExpensesMyResubmit,
  financeExpensesMySubmit,
  financeExpensesMyUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Receipt, Send, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { PrintButton } from "../components/PrintPdf";
import { FileChooser } from "../components/DynamicField";
import {
  ClaimStatus,
  Figure,
  HistoryList,
  BudgetWarnings,
  OverBudgetPill,
  PayClaimsDialog,
} from "../components/FinanceBits";
import { TextArea } from "../components/LeaveBits";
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
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
} from "../components/ui";
import { AttachmentList } from "../components/WorkBits";
import { formatDate } from "../format";
import {
  CLAIM_STATUSES,
  as,
  useCategories,
  useFinanceOn,
  useMoney,
  useToday,
  type Category,
  type Claim,
  type Page as PageOf,
  type StoredFile,
} from "../financeData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

/** A table of claims; the employee column is for lists of other people's claims. */
export function ClaimTable({
  rows,
  label,
  showEmployee = false,
}: {
  rows: Claim[];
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
            <th scope="col">{t("finTitle")}</th>
            {showEmployee ? <th scope="col">{t("finEmployee")}</th> : null}
            <th scope="col" className="cell-num">
              {t("finTotal")}
            </th>
            <th scope="col">{t("status")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.number || t("finDraftNumber")}</td>
              <th scope="row">
                <Link to={`/finance/expenses/${row.id}`}>{row.title}</Link>
              </th>
              {showEmployee ? (
                <td>
                  {row.employee.full_name}
                  {row.department ? <span className="fin-sub">{row.department.name}</span> : null}
                </td>
              ) : null}
              <td className="cell-num">{money(row.total, row.currency)}</td>
              <td>
                <ClaimStatus status={row.status} />
                {row.over_budget ? (
                  <>
                    {" "}
                    <OverBudgetPill />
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

/** The screens of the person's own claims. */
export function MyExpenses() {
  const on = useFinanceOn("expenses");
  const { me } = useSession();
  const [status, setStatus] = useQueryState("status", "");
  const [page, setPage] = useQueryPage();
  const list = useQuery({
    enabled: on,
    queryKey: ["finance", "expenses", "mine", { status, page }],
    queryFn: () =>
      call(
        financeExpensesMyList({
          query: { page, page_size: PAGE_SIZE, status: status || undefined },
        }),
      ).then((r) => as<PageOf<Claim>>(r)),
    retry: false,
  });
  if (!on || !can(me, "finance.expense.create")) return <NotFound />;
  const rows = list.data?.results ?? [];
  return (
    <Page
      title={t("finMine")}
      description={t("finMineDescription")}
      actions={
        <ButtonLink kind="primary" icon={Plus} to="/finance/expenses/new">
          {t("finNewClaim")}
        </ButtonLink>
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
              ...CLAIM_STATUSES.map((s) => ({
                value: s,
                label: t(`finStatus.${s}` as MessageKey),
              })),
            ]}
          />
        </div>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={Receipt} title={t("finNone")} body={t("finNoneBody")} />
        ) : (
          <>
            <ClaimTable rows={rows} label={t("finMine")} />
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

// --- the form -----------------------------------------------------------------------------------

type ItemDraft = {
  key: number;
  id?: string;
  date: string;
  categoryId: string;
  description: string;
  amount: string;
  receipt: StoredFile | null;
  touched: boolean;
};
type Form = { title: string; notes: string; items: ItemDraft[] };

let nextKey = 1;
const blankItem = (date: string): ItemDraft => ({
  key: nextKey++,
  date,
  categoryId: "",
  description: "",
  amount: "",
  receipt: null,
  touched: false,
});

function formFrom(claim: Claim): Form {
  return {
    title: claim.title,
    notes: claim.notes,
    items: claim.items.map((item) => ({
      key: nextKey++,
      id: item.id,
      date: item.date,
      categoryId: item.category.id,
      description: item.description,
      amount: item.amount,
      receipt: item.receipts[0] ?? null,
      touched: false,
    })),
  };
}

function payloadOf(form: Form) {
  return {
    title: form.title,
    notes: form.notes,
    items: form.items.map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      date: item.date,
      category_id: item.categoryId,
      description: item.description,
      amount: item.amount,
      ...(item.touched ? { receipt_file_id: item.receipt?.id ?? null } : {}),
    })),
  };
}

function receiptHint(category: Category | undefined, amount: string, money: (v: string) => string) {
  const lines: string[] = [];
  if (category?.requires_receipt_above)
    lines.push(t("finReceiptNeeded", { amount: money(category.requires_receipt_above) }));
  if (category?.daily_limit)
    lines.push(t("finLimitDaily", { amount: money(category.daily_limit) }));
  if (category?.monthly_limit)
    lines.push(t("finLimitMonthly", { amount: money(category.monthly_limit) }));
  void amount;
  return lines.join(" ");
}

/** A new claim, or a draft being edited (``/finance/expenses/new``, ``.../:id/edit``). */
export function ExpenseEdit() {
  const { id } = useParams();
  const on = useFinanceOn("expenses");
  const { me } = useSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const money = useMoney();
  const today = useToday();
  const categories = useCategories(on);
  const existing = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["finance", "expenses", "mine", id],
    queryFn: () =>
      call(financeExpensesMyGet({ path: { claim_id: id ?? "" } })).then((r) => as<Claim>(r)),
  });
  const [form, setForm] = useState<Form | null>(null);
  const madeRef = useRef<string | null>(null);
  const loaded = existing.data;
  const current: Form =
    form ?? (loaded ? formFrom(loaded) : { title: "", notes: "", items: [blankItem(today)] });
  const set = (patch: Partial<Form>) => setForm({ ...current, ...patch });
  const setItem = (key: number, patch: Partial<ItemDraft>) =>
    set({ items: current.items.map((i) => (i.key === key ? { ...i, ...patch } : i)) });
  const total = current.items.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
  const kinds = categories.data ?? [];

  const save = useMutation({
    mutationFn: async (send: boolean) => {
      const body = payloadOf(current);
      // A draft made by an earlier press (sending failed) is updated, never made again.
      const draftId = id ?? madeRef.current;
      let saved: Claim;
      if (draftId) {
        saved = as<Claim>(
          await call(financeExpensesMyUpdate({ path: { claim_id: draftId }, body })),
        );
      } else {
        saved = as<Claim>(await call(financeExpensesMyCreate({ body })));
        madeRef.current = saved.id;
      }
      // The saved draft is the new starting point: its items now have ids and their receipts are
      // linked, so a second press (after a refused send) never sends those receipts again.
      setForm(formFrom(saved));
      if (send)
        saved = as<Claim>(await call(financeExpensesMySubmit({ path: { claim_id: saved.id } })));
      return saved;
    },
    onSuccess: (saved, send) => {
      toast(send ? t("finClaimSent") : t("finDraftSaved"));
      void queryClient.invalidateQueries({ queryKey: ["finance"] });
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
      navigate(`/finance/expenses/${saved.id}`);
    },
  });
  if (!on || !can(me, "finance.expense.create")) return <NotFound />;
  if (id && existing.isPending) return <Loading />;
  if (id && loaded && !loaded.can_edit) return <NotFound />;
  const errors = save.error instanceof ApiError ? save.error.fieldErrors() : {};
  const submitNow = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(true);
  };
  return (
    <Page
      title={id ? t("finEditDraft") : t("finNewClaim")}
      back={{ to: id ? `/finance/expenses/${id}` : "/finance/expenses", label: t("finBack") }}
    >
      <form className="stack" onSubmit={submitNow} noValidate>
        <SectionCard>
          <div className="stack">
            <TextField
              label={t("finClaimTitle")}
              value={current.title}
              maxLength={200}
              onChange={(e) => set({ title: e.target.value })}
              error={errors["title"]}
            />
            <TextArea
              label={t("finClaimNotes")}
              value={current.notes}
              maxLength={2000}
              onChange={(e) => set({ notes: e.target.value })}
              error={errors["notes"]}
            />
          </div>
        </SectionCard>
        <SectionCard title={t("finItems")}>
          <div className="fin-items">
            {current.items.map((item, index) => {
              const n = index + 1;
              const category = kinds.find((c) => c.id === item.categoryId);
              const problem = (name: string) => errors[`items.${index}.${name}`];
              return (
                <div
                  key={item.key}
                  className="fin-item"
                  role="group"
                  aria-label={t("finItem", { n })}
                >
                  <div className="fin-item-head">
                    <h3>{t("finItem", { n })}</h3>
                    {current.items.length > 1 ? (
                      <Button
                        kind="ghost"
                        icon={Trash2}
                        onClick={() =>
                          set({ items: current.items.filter((i) => i.key !== item.key) })
                        }
                      >
                        {t("finRemoveItem", { n })}
                      </Button>
                    ) : null}
                  </div>
                  <div className="fin-item-grid">
                    <TextField
                      label={t("finItemDate")}
                      type="date"
                      value={item.date}
                      max={today}
                      onChange={(e) => setItem(item.key, { date: e.target.value })}
                      error={problem("date")}
                    />
                    <SelectField
                      label={t("finItemCategory")}
                      value={item.categoryId}
                      onChange={(e) => setItem(item.key, { categoryId: e.target.value })}
                      options={[
                        { value: "", label: t("choose") },
                        ...kinds.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                      error={problem("category_id")}
                    />
                    <TextField
                      label={t("finItemAmount")}
                      inputMode="decimal"
                      value={item.amount}
                      onChange={(e) => setItem(item.key, { amount: e.target.value })}
                      error={problem("amount")}
                    />
                  </div>
                  <TextField
                    label={t("finItemDescription")}
                    value={item.description}
                    maxLength={300}
                    onChange={(e) => setItem(item.key, { description: e.target.value })}
                    error={problem("description")}
                  />
                  <FileChooser
                    label={t("finItemReceipt")}
                    purpose="finance.receipt"
                    hint={receiptHint(category, item.amount, (v) => money(v))}
                    value={item.receipt}
                    onChange={(file) => setItem(item.key, { receipt: file, touched: true })}
                    error={problem("receipt_file_id")}
                  />
                </div>
              );
            })}
            {errors["items"] ? <small className="field-error">{errors["items"]}</small> : null}
            <div>
              <Button
                icon={Plus}
                onClick={() => set({ items: [...current.items, blankItem(today)] })}
              >
                {t("finAddItem")}
              </Button>
            </div>
            <p className="fin-total" aria-live="polite">
              <span>{t("finClaimTotal")}</span>
              <strong>{money(total)}</strong>
            </p>
          </div>
        </SectionCard>
        <ErrorBanner error={save.error} />
        <div className="form-actions">
          <Button kind="primary" icon={Send} type="submit" busy={save.isPending}>
            {t("finSend")}
          </Button>
          <Button busy={save.isPending} onClick={() => save.mutate(false)}>
            {t("finSaveDraft")}
          </Button>
        </div>
      </form>
    </Page>
  );
}

// --- one claim -----------------------------------------------------------------------------------

/** One claim: for its claimant, or for someone who may see it or pay it. */
export function ExpensePage() {
  const { id = "" } = useParams();
  const on = useFinanceOn("expenses");
  const payOn = useFinanceOn("reimbursements");
  const { me } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const money = useMoney();
  const mine = can(me, "finance.expense.create");
  const detail = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["finance", "expenses", "one", id],
    queryFn: async () => {
      try {
        if (mine) return as<Claim>(await call(financeExpensesMyGet({ path: { claim_id: id } })));
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
      return as<Claim>(await call(financeExpensesGet({ path: { claim_id: id } })));
    },
    retry: false,
  });
  const [confirm, setConfirm] = useState<"cancel" | "delete" | null>(null);
  const [paying, setPaying] = useState(false);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["finance"] });
    void queryClient.invalidateQueries({ queryKey: ["approvals"] });
  };
  const act = useMutation({
    mutationFn: async (what: "submit" | "cancel" | "resubmit" | "delete") => {
      const path = { claim_id: id };
      if (what === "submit") return call(financeExpensesMySubmit({ path }));
      if (what === "cancel") return call(financeExpensesMyCancel({ path }));
      if (what === "delete") return call(financeExpensesMyDelete({ path }));
      return call(financeExpensesMyResubmit({ path, body: {} }));
    },
    onSuccess: (result, what) => {
      setConfirm(null);
      refresh();
      if (what === "delete") {
        toast(t("finDeleted"));
        navigate("/finance/expenses");
        return;
      }
      if (what === "resubmit") {
        toast(t("finDone.resubmit"));
        navigate(`/finance/expenses/${(result as { id: string }).id}/edit`);
        return;
      }
      toast(t(`finDone.${what}` as MessageKey));
    },
  });
  if (!on) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.error || !detail.data) return <NotFound />;
  const c = detail.data;
  const owns = c.employee.id === me?.employee?.id;
  const canSee = owns || can(me, "finance.expense.view");
  return (
    <Page
      title={c.title}
      description={c.number || t("finDraftNumber")}
      back={{ to: owns ? "/finance/expenses" : "/finance/expenses/team", label: t("finBack") }}
      actions={
        <>
          {c.can_edit ? (
            <ButtonLink to={`/finance/expenses/${c.id}/edit`}>{t("finEdit")}</ButtonLink>
          ) : null}
          {c.can_edit ? (
            <Button
              kind="primary"
              icon={Send}
              busy={act.isPending}
              onClick={() => act.mutate("submit")}
            >
              {t("finSend")}
            </Button>
          ) : null}
          {c.can_edit ? (
            <Button kind="danger" onClick={() => setConfirm("delete")}>
              {t("finDeleteDraft")}
            </Button>
          ) : null}
          {c.can_resubmit ? (
            <Button kind="primary" onClick={() => act.mutate("resubmit")}>
              {t("finApplyAgain")}
            </Button>
          ) : null}
          {c.can_cancel && c.status !== "draft" ? (
            <Button kind="danger" onClick={() => setConfirm("cancel")}>
              {t("finWithdraw")}
            </Button>
          ) : null}
          {c.can_pay && payOn ? (
            <Button kind="primary" onClick={() => setPaying(true)}>
              {t("finPay")}
            </Button>
          ) : null}
          <PrintButton
            path={`/api/v1/finance/expenses/${owns && mine ? "me/" : ""}${c.id}/pdf`}
            name={`expense-claim-${c.number || "draft"}.pdf`}
          />
        </>
      }
    >
      <ErrorBanner error={act.error} />
      {c.over_budget || (c.budget_warnings ?? []).length > 0 ? (
        <BudgetWarnings warnings={c.budget_warnings ?? []} currency={c.currency} />
      ) : null}
      <div className="fin-stat-row">
        <Figure label={t("finTotal")}>{money(c.total, c.currency)}</Figure>
        {Number(c.netted_amount) > 0 ? (
          <Figure label={t("finNettedAmount")}>{money(c.netted_amount, c.currency)}</Figure>
        ) : null}
        {["approved", "reimbursed"].includes(c.status) ? (
          <Figure label={t("finDue")}>{money(c.due, c.currency)}</Figure>
        ) : null}
      </div>
      <SectionCard title={t("finDetails")}>
        <DetailList
          rows={[
            {
              label: t("status"),
              value: (
                <>
                  <ClaimStatus status={c.status} />
                  {c.over_budget ? (
                    <>
                      {" "}
                      <OverBudgetPill />
                    </>
                  ) : null}
                </>
              ),
            },
            { label: t("finClaimedBy"), value: c.employee.full_name },
            { label: t("finDepartment"), value: c.department?.name ?? "" },
            { label: t("finClaimNotes"), value: c.notes },
            { label: t("finSubmitted"), value: c.submitted_at ? formatDate(c.submitted_at) : "" },
          ]}
        />
        {c.resubmission_of ? (
          <p className="muted">
            <Link to={`/finance/expenses/${c.resubmission_of}`}>{t("finReopenedFrom")}</Link>
          </p>
        ) : null}
        {c.approval_request_id && canSee ? (
          <p>
            <Link to={`/approvals/${c.approval_request_id}`}>{t("finSeeApproval")}</Link>
          </p>
        ) : null}
      </SectionCard>
      <SectionCard title={t("finItems")} flush>
        <TableWrap label={t("finItems")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("finItemDate")}</th>
                <th scope="col">{t("finItemCategory")}</th>
                <th scope="col">{t("finItemDescription")}</th>
                <th scope="col" className="cell-num">
                  {t("finItemAmount")}
                </th>
                <th scope="col">{t("finItemReceipt")}</th>
              </tr>
            </thead>
            <tbody>
              {c.items.map((item) => (
                <tr key={item.id}>
                  <td>{formatDate(item.date)}</td>
                  <td>{item.category.name}</td>
                  <th scope="row">{item.description}</th>
                  <td className="cell-num">{money(item.amount, c.currency)}</td>
                  <td>
                    {item.receipts.length ? (
                      <AttachmentList files={item.receipts} />
                    ) : item.receipt_required ? (
                      <span className="field-error">{t("finReceiptRequired")}</span>
                    ) : (
                      <span className="muted">{t("finNoReceipt")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {c.can_resubmit ? <p className="pay-hint card-pad">{t("finApplyAgainNote")}</p> : null}
      </SectionCard>
      {(c.limit_warnings ?? []).length > 0 ? (
        <SectionCard title={t("finLimitsTitle")}>
          <p className="muted">{t("finLimitsBody")}</p>
          <ul className="fin-rows">
            {(c.limit_warnings ?? []).map((w) => (
              <li key={`${w.kind}-${w.category_id}-${w.period}`}>
                {t(w.kind === "daily" ? "finLimitLineDaily" : "finLimitLineMonthly", {
                  category: w.category_name,
                  period: w.period,
                  total: money(w.total, c.currency),
                  limit: money(w.limit, c.currency),
                })}
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}
      {c.payment ? (
        <SectionCard title={t("finPayment")}>
          <DetailList
            rows={[
              { label: t("finPaidOn"), value: formatDate(c.payment.paid_on) },
              { label: t("finMethod"), value: t(`finMethod.${c.payment.method}` as MessageKey) },
              { label: t("finReference"), value: c.payment.reference },
              { label: t("finPaidBy"), value: c.payment.paid_by.name },
              { label: t("finTotal"), value: money(c.due, c.currency) },
            ]}
          />
        </SectionCard>
      ) : null}
      <SectionCard title={t("finHistory")}>
        <HistoryList rows={c.history ?? []} />
      </SectionCard>
      <ConfirmDialog
        open={confirm === "cancel"}
        title={t("finWithdrawTitle")}
        body={t("finWithdrawBody")}
        confirmLabel={t("finWithdraw")}
        danger
        busy={act.isPending}
        onConfirm={() => act.mutate("cancel")}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title={t("finDeleteTitle")}
        body={t("finDeleteBody")}
        confirmLabel={t("finDeleteDraft")}
        danger
        busy={act.isPending}
        onConfirm={() => act.mutate("delete")}
        onCancel={() => setConfirm(null)}
      />
      <PayClaimsDialog
        claims={[c]}
        open={paying}
        onClose={() => setPaying(false)}
        onPaid={() => {
          setPaying(false);
          toast(t("finPaid"));
        }}
      />
    </Page>
  );
}
