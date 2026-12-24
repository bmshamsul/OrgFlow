import { useQueryPage, useQueryState } from "../queryState";
import {
  financeBudgetLinesAdd,
  financeBudgetLinesRemove,
  financeBudgetLinesRevise,
  financeBudgetsCreate,
  financeBudgetsGet,
  financeBudgetsList,
  financeBudgetsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, PiggyBank, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog } from "../components/Dialog";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { BudgetLineRow, BudgetState, Figure, UsageBar } from "../components/FinanceBits";
import { TextArea } from "../components/LeaveBits";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  Loading,
  Page,
  Pager,
  SectionCard,
  SelectField,
  StatusPill,
  TextField,
} from "../components/ui";
import { useDepartments } from "../data";
import { formatDate, formatDateTime } from "../format";
import {
  BUDGET_STATUSES,
  as,
  useCategories,
  useFinanceOn,
  useMoney,
  useToday,
  type Budget,
  type Page as PageOf,
} from "../financeData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 12;

function Legend() {
  return (
    <ul className="fin-legend" aria-label={t("finBudgets")}>
      <li>
        <i className="key-spent" aria-hidden="true" />
        {t("finLegendSpent")}
      </li>
      <li>
        <i className="key-waiting" aria-hidden="true" />
        {t("finLegendCommitted")}
      </li>
      <li>
        <i className="key-free" aria-hidden="true" />
        {t("finLegendFree")}
      </li>
    </ul>
  );
}

function BudgetCard({ budget }: { budget: Budget }) {
  const money = useMoney();
  return (
    <SectionCard className="fin-budget-card">
      <div className="fin-line-head">
        <h2 className="card-title">
          <Link to={`/finance/budgets/${budget.id}`}>{budget.name}</Link>
        </h2>
        <BudgetState state={budget.state} />
      </div>
      <p className="muted">
        {budget.department.name} · {formatDate(budget.start_date)} – {formatDate(budget.end_date)}
        {budget.status !== "active" ? (
          <> · {t(`finBudget.${budget.status}` as MessageKey)}</>
        ) : null}
      </p>
      <UsageBar
        name={budget.name}
        allocated={budget.allocated}
        spent={budget.spent}
        committed={budget.committed}
        state={budget.state}
        currency={budget.currency}
      />
      <p className="fin-figures">
        <span>
          {t("finBudgetSpent")}: <b>{money(budget.spent, budget.currency)}</b>
        </span>
        <span>
          {t("finBudgetCommitted")}: <b>{money(budget.committed, budget.currency)}</b>
        </span>
        <span>
          {t("finBudgetAllocated")}: <b>{money(budget.allocated, budget.currency)}</b>
        </span>
      </p>
    </SectionCard>
  );
}

type NewBudget = {
  name: string;
  departmentId: string;
  from: string;
  to: string;
  overall: string;
  owner: PersonRef | null;
};

/** Budgets of the departments the viewer may see; managers can start a new one. */
export function BudgetsPage() {
  const on = useFinanceOn("budgets");
  const { me } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const today = useToday();
  const manage = can(me, "finance.budget.manage");
  const [status, setStatus] = useQueryState("status", "");
  const [page, setPage] = useQueryPage();
  const [creating, setCreating] = useState(false);
  const year = Number(today.slice(0, 4));
  const blank: NewBudget = {
    name: "",
    departmentId: "",
    from: `${year}-01-01`,
    to: `${year}-12-31`,
    overall: "",
    owner: null,
  };
  const [draft, setDraft] = useState<NewBudget>(blank);
  const departments = useDepartments(false, on && manage);
  const list = useQuery({
    enabled: on && can(me, "finance.budget.view"),
    queryKey: ["finance", "budgets", { status, page }],
    queryFn: () =>
      call(
        financeBudgetsList({ query: { page, page_size: PAGE_SIZE, status: status || undefined } }),
      ).then((r) => as<PageOf<Budget>>(r)),
    retry: false,
  });
  const create = useMutation({
    mutationFn: () =>
      call(
        financeBudgetsCreate({
          body: {
            name: draft.name,
            department_id: draft.departmentId,
            start_date: draft.from,
            end_date: draft.to,
            ...(draft.owner ? { owner_id: draft.owner.id } : {}),
            ...(draft.overall ? { lines: [{ category_id: null, allocated: draft.overall }] } : {}),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("finBudgetSaved"));
      setCreating(false);
      setDraft(blank);
      void queryClient.invalidateQueries({ queryKey: ["finance", "budgets"] });
    },
  });
  if (!on || !can(me, "finance.budget.view")) return <NotFound />;
  const rows = list.data?.results ?? [];
  const errors = create.error instanceof ApiError ? create.error.fieldErrors() : {};
  return (
    <Page
      title={t("finBudgets")}
      description={t("finBudgetsDescription")}
      actions={
        manage ? (
          <Button
            kind="primary"
            icon={Plus}
            onClick={() => {
              create.reset();
              setCreating(true);
            }}
          >
            {t("finNewBudget")}
          </Button>
        ) : null
      }
    >
      <div className="toolbar toolbar-plain">
        <FilterSelect
          label={t("finBudgetFilterStatus")}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          options={[
            { value: "", label: t("finAllStatuses") },
            ...BUDGET_STATUSES.map((s) => ({
              value: s,
              label: t(`finBudget.${s}` as MessageKey),
            })),
          ]}
        />
      </div>
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <SectionCard>
          <EmptyState icon={PiggyBank} title={t("finBudgetNone")} body={t("finBudgetNoneBody")} />
        </SectionCard>
      ) : (
        <>
          <Legend />
          <ul className="fin-budget-list">
            {rows.map((b) => (
              <li key={b.id}>
                <BudgetCard budget={b} />
              </li>
            ))}
          </ul>
          <Pager page={page} pageSize={PAGE_SIZE} count={list.data?.count ?? 0} onPage={setPage} />
        </>
      )}
      <ConfirmDialog
        open={creating}
        title={t("finNewBudget")}
        confirmLabel={t("save")}
        busy={create.isPending}
        onConfirm={() => create.mutate()}
        onCancel={() => setCreating(false)}
        error={<ErrorBanner error={create.error} />}
      >
        <div className="stack">
          <TextField
            label={t("finBudgetName")}
            value={draft.name}
            maxLength={150}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            error={errors["name"]}
          />
          <SelectField
            label={t("finBudgetDepartment")}
            value={draft.departmentId}
            onChange={(e) => setDraft({ ...draft, departmentId: e.target.value })}
            options={[
              { value: "", label: t("finChooseDepartment") },
              ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
            ]}
            error={errors["department_id"]}
          />
          <EmployeePicker
            label={t("finBudgetOwner")}
            hint={t("finBudgetOwnerNone")}
            value={draft.owner}
            onChange={(owner) => setDraft({ ...draft, owner })}
            error={errors["owner_id"]}
          />
          <TextField
            label={t("finBudgetFrom")}
            type="date"
            value={draft.from}
            onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            error={errors["start_date"]}
          />
          <TextField
            label={t("finBudgetTo")}
            type="date"
            value={draft.to}
            onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            error={errors["end_date"]}
          />
          <TextField
            label={t("finBudgetLinesInitial")}
            hint={t("finBudgetInitialHelp")}
            inputMode="decimal"
            value={draft.overall}
            onChange={(e) => setDraft({ ...draft, overall: e.target.value })}
            error={errors["lines.0.allocated"] ?? errors["lines"]}
          />
        </div>
      </ConfirmDialog>
    </Page>
  );
}

type LineDialog =
  | { kind: "add" }
  | { kind: "edit"; lineId: string; name: string; allocated: string }
  | { kind: "remove"; lineId: string; name: string }
  | null;

/** One budget with its allocations, how much is used, and every revision. */
export function BudgetPage() {
  const { id = "" } = useParams();
  const on = useFinanceOn("budgets");
  const { me } = useSession();
  const queryClient = useQueryClient();
  const toast = useToast();
  const money = useMoney();
  const manage = can(me, "finance.budget.manage");
  const detail = useQuery({
    enabled: on && Boolean(id),
    queryKey: ["finance", "budgets", "one", id],
    queryFn: () => call(financeBudgetsGet({ path: { budget_id: id } })).then((r) => as<Budget>(r)),
    retry: false,
  });
  const categories = useCategories(on && manage);
  const [dialog, setDialog] = useState<LineDialog>(null);
  const [editing, setEditing] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [allocated, setAllocated] = useState("");
  const [reason, setReason] = useState("");
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["finance", "budgets"] });
  const path = { budget_id: id };
  const change = useMutation({
    mutationFn: async (what: "add" | "revise" | "remove") => {
      if (what === "add")
        return call(
          financeBudgetLinesAdd({
            path,
            body: { category_id: categoryId || null, allocated, reason },
          }),
        );
      const line = dialog && "lineId" in dialog ? dialog.lineId : "";
      if (what === "revise")
        return call(
          financeBudgetLinesRevise({
            path: { ...path, line_id: line },
            body: { allocated, reason },
          }),
        );
      return call(
        financeBudgetLinesRemove({
          path: { ...path, line_id: line },
          // The generated client types a DELETE without a body; the server reads this reason.
          body: { reason } as never,
        }),
      );
    },
    onSuccess: (_data, what) => {
      toast(what === "remove" ? t("finLineRemoved") : t("finLineSaved"));
      setDialog(null);
      void refresh();
    },
  });
  const update = useMutation({
    mutationFn: (body: {
      status?: string;
      name?: string;
      start_date?: string;
      end_date?: string;
    }) => call(financeBudgetsUpdate({ path, body })),
    onSuccess: () => {
      toast(t("finBudgetSaved"));
      setEditing(false);
      void refresh();
    },
  });
  if (!on || !can(me, "finance.budget.view")) return <NotFound />;
  if (detail.isPending) return <Loading />;
  if (detail.error || !detail.data) return <NotFound />;
  const b = detail.data;
  const open = b.status !== "closed";
  const needsReason = b.status !== "draft";
  const errors = change.error instanceof ApiError ? change.error.fieldErrors() : {};
  const updateErrors = update.error instanceof ApiError ? update.error.fieldErrors() : {};
  const used = new Set(b.lines.map((l) => l.category_id ?? ""));
  const free = (categories.data ?? []).filter((c) => c.is_active && !used.has(c.id));
  const startAdd = () => {
    change.reset();
    setCategoryId("");
    setAllocated("");
    setReason("");
    setDialog({ kind: "add" });
  };
  const categoryName = (value: string | null) => value ?? t("finLineOverall");
  return (
    <Page
      title={b.name}
      description={`${b.department.name} · ${formatDate(b.start_date)} – ${formatDate(b.end_date)}`}
      back={{ to: "/finance/budgets", label: t("finBudgetBack") }}
      actions={
        manage ? (
          <>
            <Button
              icon={Pencil}
              onClick={() => {
                update.reset();
                setName(b.name);
                setFrom(b.start_date);
                setTo(b.end_date);
                setEditing(true);
              }}
            >
              {t("finEdit")}
            </Button>
            {b.status === "draft" ? (
              <Button
                kind="primary"
                busy={update.isPending}
                onClick={() => update.mutate({ status: "active" })}
              >
                {t("finActivate")}
              </Button>
            ) : null}
            {b.status === "active" ? (
              <Button busy={update.isPending} onClick={() => update.mutate({ status: "closed" })}>
                {t("finClose")}
              </Button>
            ) : null}
            {b.status === "closed" ? (
              <Button busy={update.isPending} onClick={() => update.mutate({ status: "active" })}>
                {t("finReopen")}
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      <ErrorBanner error={editing ? null : update.error} />
      <div className="fin-stat-row">
        <Figure label={t("finBudgetAllocated")}>{money(b.allocated, b.currency)}</Figure>
        <Figure label={t("finBudgetSpent")}>{money(b.spent, b.currency)}</Figure>
        <Figure label={t("finBudgetCommitted")}>{money(b.committed, b.currency)}</Figure>
        <Figure label={t("finBudgetRemaining")}>{money(b.remaining, b.currency)}</Figure>
      </div>
      <SectionCard
        className="fin-card-wrap"
        title={t("finBudgetUsed", { percent: b.percent ?? "0" })}
        actions={
          <>
            <StatusPill tone={b.status === "active" ? "success" : "neutral"}>
              {t(`finBudget.${b.status}` as MessageKey)}
            </StatusPill>
            <BudgetState state={b.state} />
          </>
        }
      >
        <UsageBar
          name={b.name}
          allocated={b.allocated}
          spent={b.spent}
          committed={b.committed}
          state={b.state}
          currency={b.currency}
        />
        <Legend />
      </SectionCard>
      <SectionCard
        className="fin-card-wrap"
        title={t("finBudgetLines")}
        actions={
          manage && open ? (
            <Button icon={Plus} onClick={startAdd}>
              {t("finAddLine")}
            </Button>
          ) : null
        }
      >
        {b.lines.map((line) => (
          <div key={line.id}>
            <BudgetLineRow line={line} currency={b.currency} />
            {manage && open ? (
              <div className="fin-line-actions">
                <Button
                  icon={Pencil}
                  onClick={() => {
                    change.reset();
                    setAllocated(line.allocated);
                    setReason("");
                    setDialog({
                      kind: "edit",
                      lineId: line.id,
                      name: categoryName(line.category_name),
                      allocated: line.allocated,
                    });
                  }}
                >
                  {t("finEditLine")}
                  <span className="sr-only"> {categoryName(line.category_name)}</span>
                </Button>
                <Button
                  kind="ghost"
                  icon={Trash2}
                  onClick={() => {
                    change.reset();
                    setReason("");
                    setDialog({
                      kind: "remove",
                      lineId: line.id,
                      name: categoryName(line.category_name),
                    });
                  }}
                >
                  {t("finRemoveLine")}
                  <span className="sr-only"> {categoryName(line.category_name)}</span>
                </Button>
              </div>
            ) : null}
          </div>
        ))}
      </SectionCard>
      <SectionCard title={t("finRevisions")}>
        {(b.revisions ?? []).length === 0 ? (
          <p className="muted">{t("finRevisionNone")}</p>
        ) : (
          <ul className="fin-rows">
            {(b.revisions ?? []).map((r) => {
              const key: MessageKey =
                r.previous_amount === null
                  ? "finRevisionAdded"
                  : r.new_amount === null
                    ? "finRevisionRemoved"
                    : "finRevisionLine";
              return (
                <li key={r.id}>
                  <span>
                    {t(key, {
                      category: categoryName(r.category_name),
                      before: money(r.previous_amount, b.currency),
                      after: money(r.new_amount, b.currency),
                    })}
                    {r.reason ? <span className="muted"> · {r.reason}</span> : null}
                  </span>
                  <span className="muted">
                    {r.by_name} · <time dateTime={r.at}>{formatDateTime(r.at)}</time>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
      <ConfirmDialog
        open={dialog?.kind === "add"}
        title={t("finAddLine")}
        confirmLabel={t("save")}
        busy={change.isPending}
        onConfirm={() => change.mutate("add")}
        onCancel={() => setDialog(null)}
        error={<ErrorBanner error={change.error} />}
      >
        <div className="stack">
          <SelectField
            label={t("finLineCategory")}
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            options={[
              ...(used.has("") ? [] : [{ value: "", label: t("finLineOverall") }]),
              ...free.map((c) => ({ value: c.id, label: c.name })),
            ]}
            error={errors["category_id"]}
          />
          <TextField
            label={t("finLineAllocated")}
            inputMode="decimal"
            value={allocated}
            onChange={(e) => setAllocated(e.target.value)}
            error={errors["allocated"]}
          />
          <TextArea
            label={t("finLineReason")}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            error={errors["reason"]}
            aria-required={needsReason || undefined}
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog?.kind === "edit"}
        title={dialog?.kind === "edit" ? `${t("finEditLine")}: ${dialog.name}` : ""}
        confirmLabel={t("save")}
        busy={change.isPending}
        onConfirm={() => change.mutate("revise")}
        onCancel={() => setDialog(null)}
        error={<ErrorBanner error={change.error} />}
      >
        <div className="stack">
          <TextField
            label={t("finLineAllocated")}
            inputMode="decimal"
            value={allocated}
            onChange={(e) => setAllocated(e.target.value)}
            error={errors["allocated"]}
          />
          <TextArea
            label={t("finLineReason")}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
            error={errors["reason"]}
            aria-required={needsReason || undefined}
          />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog?.kind === "remove"}
        title={t("finRemoveLineTitle")}
        body={t("finRemoveLineBody")}
        confirmLabel={t("finRemoveLine")}
        danger
        busy={change.isPending}
        onConfirm={() => change.mutate("remove")}
        onCancel={() => setDialog(null)}
        error={<ErrorBanner error={change.error} />}
      >
        <TextArea
          label={t("finLineReason")}
          value={reason}
          maxLength={300}
          onChange={(e) => setReason(e.target.value)}
          error={errors["reason"]}
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={editing}
        title={t("finEdit")}
        confirmLabel={t("save")}
        busy={update.isPending}
        onConfirm={() =>
          update.mutate({
            name,
            ...(b.status === "draft" ? { start_date: from, end_date: to } : {}),
          })
        }
        onCancel={() => setEditing(false)}
        error={<ErrorBanner error={update.error} />}
      >
        <div className="stack">
          <TextField
            label={t("finBudgetName")}
            value={name}
            maxLength={150}
            onChange={(e) => setName(e.target.value)}
            error={updateErrors["name"]}
          />
          {b.status === "draft" ? (
            <>
              <TextField
                label={t("finBudgetFrom")}
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                error={updateErrors["start_date"]}
              />
              <TextField
                label={t("finBudgetTo")}
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                error={updateErrors["end_date"]}
              />
            </>
          ) : null}
        </div>
      </ConfirmDialog>
    </Page>
  );
}
