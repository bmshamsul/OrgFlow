import { useQueryPage, useQueryState } from "../queryState";
import {
  payrollRunAdjustmentsAdd,
  payrollRunAdjustmentsList,
  payrollRunAdjustmentsRemove,
  payrollRunLines,
  payrollRunsCalculate,
  payrollRunsCreate,
  payrollRunsDiscard,
  payrollRunsFinalize,
  payrollRunsGet,
  payrollRunsList,
  payrollRunsPublish,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator, FilePlus2, Lock, Plus, Send, Trash2, WalletCards } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ApiError, call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { Figure, InputSources, RunStatus, Warnings } from "../components/PayrollBits";
import { InfoLines, RunBonusNote, RunBonuses } from "../components/PayStatutory";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  Button,
  ButtonLink,
  Checkbox,
  EmptyState,
  ErrorBanner,
  IconButton,
  Loading,
  Notice,
  Page,
  Pager,
  SearchField,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import {
  as,
  currentMonth,
  formatMoney,
  formatQuantity,
  kindLabel,
  inputFieldLabel,
  monthName,
  mayViewRuns,
  recentMonths,
  skipReasonText,
  splitMonth,
  usePayComponents,
  usePayrollOn,
  type PayAdjustment,
  type PayLine,
  type PayRun,
  useBonusTypes,
} from "../payrollData";
import { formatDateTime } from "../format";
import { useOrgZone } from "../attendanceData";
import { can } from "../permissions";
import { PaymentFilesSection } from "../components/PaymentFilesSection";
import { useSession } from "../session";
import { t } from "../strings";
import { NotFound } from "./Status";

const PAGE_SIZE = 20;

type Paged<T> = { count: number; results: T[] };

// --- list --------------------------------------------------------------------------------------

export function PayrollRuns() {
  const { me } = useSession();
  const on = usePayrollOn("runs");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useQueryPage();
  const [starting, setStarting] = useState(false);
  const zone = useOrgZone();
  const [month, setMonth] = useQueryState("month", currentMonth(zone));
  const maySee = mayViewRuns(me);
  const mayProcess = can(me, "payroll.run.process");
  const runs = useQuery({
    enabled: on && maySee,
    queryKey: ["payroll", "runs", page],
    queryFn: () =>
      call(payrollRunsList({ query: { page, page_size: PAGE_SIZE } })).then((r) =>
        as<Paged<PayRun>>(r),
      ),
    retry: false,
  });
  const create = useMutation({
    mutationFn: () => {
      const { year, month: mon } = splitMonth(month);
      return call(payrollRunsCreate({ body: { year, month: mon } })).then((r) => as<PayRun>(r));
    },
    onSuccess: (run) => {
      toast(t("payRunStarted"));
      setStarting(false);
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      void navigate(`/payroll/runs/${run.id}`);
    },
  });
  if (!on || !maySee) return <NotFound />;
  const rows = runs.data?.results ?? [];
  return (
    <Page
      title={t("payRunsTitle")}
      description={t("payRunsDescription")}
      actions={
        mayProcess ? (
          <Button
            kind="primary"
            icon={FilePlus2}
            onClick={() => {
              create.reset();
              setStarting(true);
            }}
          >
            {t("payStartRun")}
          </Button>
        ) : undefined
      }
    >
      <SectionCard flush>
        <ErrorBanner error={runs.error} />
        {runs.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={WalletCards}
            title={t("payNoRuns")}
            body={mayProcess ? t("payNoRunsBody") : t("payNoRunsBodyView")}
          />
        ) : (
          <>
            <TableWrap label={t("payRunsTitle")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("payMonth")}</th>
                    <th scope="col">{t("status")}</th>
                    <th scope="col" className="cell-num">
                      {t("payPeople")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payGross")}
                    </th>
                    <th scope="col" className="cell-num">
                      {t("payNet")}
                    </th>
                    <th scope="col">{t("payPayslips")}</th>
                    <th scope="col">
                      <span className="sr-only">{t("actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((run) => (
                    <tr key={run.id}>
                      <td>
                        <Link to={`/payroll/runs/${run.id}`}>{monthName(run.month)}</Link>
                      </td>
                      <td>
                        <RunStatus status={run.status} stale={run.stale} />
                      </td>
                      <td className="cell-num">{run.employee_count}</td>
                      <td className="cell-num">{formatMoney(run.totals.gross, run.currency)}</td>
                      <td className="cell-num">{formatMoney(run.totals.net, run.currency)}</td>
                      <td>
                        {run.status === "finalized"
                          ? t("payPublishedOf", {
                              published: run.payslips.published,
                              total: run.payslips.total,
                            })
                          : "—"}
                      </td>
                      <td className="cell-end">
                        <ButtonLink
                          to={`/payroll/runs/${run.id}`}
                          aria-label={t("payOpenRun", { month: monthName(run.month) })}
                        >
                          {t("payOpen")}
                        </ButtonLink>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <Pager
              page={page}
              pageSize={PAGE_SIZE}
              count={runs.data?.count ?? 0}
              onPage={setPage}
            />
          </>
        )}
      </SectionCard>
      <Modal open={starting} title={t("payStartRun")} onClose={() => setStarting(false)}>
        <form
          noValidate
          className="form-stack"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <ErrorBanner error={create.error} />
          <SelectField
            label={t("payMonth")}
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            options={recentMonths(18, zone)}
            error={fieldError(create.error, "month")}
          />
          <p className="pay-hint">{t("payStartRunHint")}</p>
          <div className="dialog-actions">
            <Button onClick={() => setStarting(false)}>{t("cancel")}</Button>
            <Button kind="primary" type="submit" busy={create.isPending}>
              {t("payStartRun")}
            </Button>
          </div>
        </form>
      </Modal>
    </Page>
  );
}

// --- run: pay lines ----------------------------------------------------------------------------

function LineDetail({ line, currency }: { line: PayLine; currency: string }) {
  const inputs = Object.entries(line.inputs.values ?? {});
  return (
    <div className="form-stack">
      <Warnings codes={line.warnings} />
      <TableWrap label={t("payItems")}>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t("payItem")}</th>
              <th scope="col">{t("payKind")}</th>
              <th scope="col">{t("payHow")}</th>
              <th scope="col" className="cell-num">
                {t("payAmount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {line.items.map((item, index) => (
              <tr key={`${item.code}-${index}`}>
                <td>{item.name}</td>
                <td>{kindLabel(item.kind)}</td>
                <td className="muted">{item.basis}</td>
                <td className="cell-num">{formatMoney(item.amount, currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>
                {t("payGross")}
              </th>
              <td className="cell-num">{formatMoney(line.gross, currency)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={3}>
                {t("payDeductions")}
              </th>
              <td className="cell-num">{formatMoney(line.deductions, currency)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={3}>
                {t("payNet")}
              </th>
              <td className="cell-num">
                <strong>{formatMoney(line.net, currency)}</strong>
              </td>
            </tr>
          </tfoot>
        </table>
      </TableWrap>
      <InfoLines info={line.info} currency={currency} />
      <dl className="detail-list">
        <div className="detail-row">
          <dt>{t("payDays")}</dt>
          <dd>
            {t("payDaysDetail", {
              payable: formatQuantity(line.days.payable),
              working: formatQuantity(line.days.working),
              unpaid: formatQuantity(line.days.unpaid),
              absent: formatQuantity(line.days.absent),
            })}
          </dd>
        </div>
        {inputs.map(([field, value]) => (
          <div key={field} className="detail-row">
            <dt>{inputFieldLabel(field)}</dt>
            <dd>
              {formatQuantity(value)}{" "}
              <InputSources sources={{ [field]: line.inputs.sources?.[field] ?? "manual" }} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function LinesPanel({ run }: { run: PayRun }) {
  const [page, setPage] = useQueryPage("lines.");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [onlyWarnings, setOnlyWarnings] = useState(false);
  const [open, setOpen] = useState<PayLine | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      // Only a changed search goes back to page 1; the page of a shared link stays (M10).
      if (text.trim() !== q) {
        setQ(text.trim());
        setPage(1);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [text, q, setPage]);
  const lines = useQuery({
    enabled: run.status === "calculated" || run.status === "finalized",
    queryKey: ["payroll", "run-lines", run.id, page, q, onlyWarnings, run.calculated_at],
    queryFn: () =>
      call(
        payrollRunLines({
          path: { run_id: run.id },
          query: {
            page,
            page_size: PAGE_SIZE,
            q: q || undefined,
            warnings: onlyWarnings || undefined,
          },
        }),
      ).then((r) => as<Paged<PayLine>>(r)),
    retry: false,
  });
  const rows = lines.data?.results ?? [];
  if (run.status === "draft" || run.status === "calculating")
    return (
      <SectionCard>
        <EmptyState
          icon={Calculator}
          title={t("payNotCalculated")}
          body={t("payNotCalculatedBody")}
        />
      </SectionCard>
    );
  return (
    <SectionCard flush>
      <div className="toolbar toolbar-fields">
        <SearchField
          label={t("paySearchPeople")}
          placeholder={t("paySearchPeople")}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Checkbox
          label={t("payOnlyWarnings")}
          checked={onlyWarnings}
          onChange={(event) => {
            setOnlyWarnings(event.target.checked);
            setPage(1);
          }}
        />
      </div>
      <ErrorBanner error={lines.error} />
      {lines.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={WalletCards} title={t("payNoRunLines")} />
      ) : (
        <>
          <TableWrap label={t("payLines")}>
            <table className="data-table pay-run-table">
              <thead>
                <tr>
                  <th scope="col">{t("payEmployee")}</th>
                  <th scope="col" className="cell-num">
                    {t("payGross")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("payDeductions")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("payNet")}
                  </th>
                  <th scope="col" className="cell-num">
                    {t("payDaysPaid")}
                  </th>
                  <th scope="col">{t("paySources")}</th>
                  <th scope="col" className="sticky-end">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((line) => (
                  <tr key={line.id}>
                    <td>
                      <strong>{line.employee.full_name}</strong>
                      <div className="muted">
                        {line.employee.employee_code}
                        {line.warnings.length > 0 ? ` · ${t("payHasWarnings")}` : ""}
                      </div>
                    </td>
                    <td className="cell-num">{formatMoney(line.gross, run.currency)}</td>
                    <td className="cell-num">{formatMoney(line.deductions, run.currency)}</td>
                    <td className="cell-num">{formatMoney(line.net, run.currency)}</td>
                    <td className="cell-num">
                      {formatQuantity(line.days.payable)} / {formatQuantity(line.days.working)}
                    </td>
                    <td>
                      <InputSources sources={line.inputs.sources} />
                    </td>
                    <td className="cell-end sticky-end">
                      <Button
                        aria-label={t("payDetailsOf", { name: line.employee.full_name })}
                        onClick={() => setOpen(line)}
                      >
                        {t("payDetails")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pager page={page} pageSize={PAGE_SIZE} count={lines.data?.count ?? 0} onPage={setPage} />
        </>
      )}
      <Modal
        open={open !== null}
        wide
        title={t("payLineOf", {
          name: open?.employee.full_name ?? "",
          month: monthName(run.month),
        })}
        onClose={() => setOpen(null)}
      >
        {open ? (
          <>
            <LineDetail line={open} currency={run.currency} />
            <div className="dialog-actions">
              <Button onClick={() => setOpen(null)}>{t("close")}</Button>
            </div>
          </>
        ) : null}
      </Modal>
    </SectionCard>
  );
}

// --- run: adjustments --------------------------------------------------------------------------

function AdjustmentForm({ run, onClose }: { run: PayRun; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const components = usePayComponents(false);
  const [person, setPerson] = useState<PersonRef | null>(null);
  const [component, setComponent] = useState("");
  const [kind, setKind] = useState("earning");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () =>
      call(
        payrollRunAdjustmentsAdd({
          path: { run_id: run.id },
          body: {
            employee_id: person?.id ?? "",
            ...(component ? { component_id: component } : { kind }),
            label: label.trim() || undefined,
            amount: amount.trim(),
            note: note.trim() || undefined,
          },
        }),
      ),
    onSuccess: () => {
      toast(t("payAdjustmentAdded"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
    },
  });
  return (
    <form
      noValidate
      className="form-stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <ErrorBanner error={save.error} />
      <EmployeePicker
        label={t("payEmployee")}
        value={person}
        onChange={setPerson}
        clearable={false}
        error={fieldError(save.error, "employee_id")}
      />
      <div className="form-grid">
        <SelectField
          label={t("payComponent")}
          value={component}
          onChange={(event) => setComponent(event.target.value)}
          options={[
            { value: "", label: t("payOneOff") },
            ...(components.data ?? []).map((c) => ({ value: c.id, label: c.name })),
          ]}
          error={fieldError(save.error, "component_id")}
        />
        {component ? null : (
          <SelectField
            label={t("payKind")}
            value={kind}
            onChange={(event) => setKind(event.target.value)}
            options={[
              { value: "earning", label: t("payBonusOrEarning") },
              { value: "deduction", label: kindLabel("deduction") },
            ]}
            error={fieldError(save.error, "kind")}
          />
        )}
        <TextField
          label={t("payLabel")}
          value={label}
          maxLength={100}
          hint={t("payLabelHint")}
          onChange={(event) => setLabel(event.target.value)}
          error={fieldError(save.error, "label")}
        />
        <TextField
          label={t("payAmount")}
          type="number"
          min="0"
          step="0.01"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          error={fieldError(save.error, "amount")}
        />
      </div>
      <TextField
        label={t("payNote")}
        hint={t("payNoteHint")}
        value={note}
        maxLength={300}
        onChange={(event) => setNote(event.target.value)}
        error={fieldError(save.error, "note")}
      />
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("payAddAdjustment")}
        </Button>
      </div>
    </form>
  );
}

function AdjustmentsPanel({ run, canEdit }: { run: PayRun; canEdit: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<PayAdjustment | null>(null);
  const list = useQuery({
    queryKey: ["payroll", "adjustments", run.id],
    queryFn: () =>
      call(payrollRunAdjustmentsList({ path: { run_id: run.id } })).then((r) =>
        as<PayAdjustment[]>(r),
      ),
    retry: false,
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      call(payrollRunAdjustmentsRemove({ path: { run_id: run.id, adjustment_id: id } })),
    onSuccess: () => {
      toast(t("payAdjustmentRemoved"));
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
    },
  });
  const rows = list.data ?? [];
  return (
    <SectionCard
      title={t("payAdjustments")}
      description={t("payAdjustmentsDescription")}
      flush
      actions={
        canEdit ? (
          <Button icon={Plus} onClick={() => setAdding(true)}>
            {t("payAddAdjustment")}
          </Button>
        ) : undefined
      }
    >
      <ErrorBanner error={list.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={Plus} title={t("payNoAdjustments")} body={t("payNoAdjustmentsBody")} />
      ) : (
        <TableWrap label={t("payAdjustments")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("payEmployee")}</th>
                <th scope="col">{t("payItem")}</th>
                <th scope="col">{t("payKind")}</th>
                <th scope="col" className="cell-num">
                  {t("payAmount")}
                </th>
                <th scope="col">{t("payNote")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td>{a.employee.full_name}</td>
                  <td>{a.label}</td>
                  <td>{kindLabel(a.kind)}</td>
                  <td className="cell-num">{formatMoney(a.amount, run.currency)}</td>
                  <td className="muted">{a.note}</td>
                  <td className="cell-end">
                    {canEdit ? (
                      <IconButton
                        icon={Trash2}
                        label={t("payRemoveAdjustment", { name: a.label })}
                        onClick={() => {
                          remove.reset();
                          setRemoving(a);
                        }}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal open={adding} wide title={t("payAddAdjustment")} onClose={() => setAdding(false)}>
        {adding ? <AdjustmentForm run={run} onClose={() => setAdding(false)} /> : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("payRemoveAdjustmentTitle", { name: removing?.label ?? "" })}
        body={t("payRemoveAdjustmentBody")}
        confirmLabel={t("payRemove")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}

// --- run: page ---------------------------------------------------------------------------------

function FinalizeDialog({
  run,
  open,
  onClose,
}: {
  run: PayRun;
  open: boolean;
  onClose: () => void;
}) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [own, setOwn] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const code = me?.employee?.employee_code;
  const mine = useQuery({
    enabled: open && Boolean(code),
    queryKey: ["payroll", "own-line", run.id, code],
    queryFn: () =>
      call(payrollRunLines({ path: { run_id: run.id }, query: { q: code, page_size: 5 } })).then(
        (r) => as<Paged<PayLine>>(r),
      ),
    retry: false,
  });
  const ownLine =
    own || Boolean(mine.data?.results.some((line) => line.employee.id === me?.employee?.id));
  const finalize = useMutation({
    mutationFn: () =>
      call(
        payrollRunsFinalize({
          path: { run_id: run.id },
          body: ownLine ? { confirm_own_line: confirmed } : {},
        }),
      ),
    onSuccess: () => {
      toast(t("payRunFinalized"));
      setConfirmed(false);
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "SELF_PAYROLL") setOwn(true);
    },
  });
  return (
    <Modal
      open={open}
      title={t("payFinalizeTitle", { month: monthName(run.month) })}
      onClose={onClose}
    >
      <div className="form-stack">
        <p className="dialog-text">{t("payFinalizeBody")}</p>
        <dl className="detail-list">
          <div className="detail-row">
            <dt>{t("payPeople")}</dt>
            <dd>{run.employee_count}</dd>
          </div>
          <div className="detail-row">
            <dt>{t("payNet")}</dt>
            <dd>{formatMoney(run.totals.net, run.currency)}</dd>
          </div>
        </dl>
        {ownLine ? (
          <>
            <Notice>{t("payOwnLineNotice")}</Notice>
            <Checkbox
              label={t("payOwnLineConfirm")}
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
          </>
        ) : null}
        {own ? null : <ErrorBanner error={finalize.error} />}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button
            kind="primary"
            icon={Lock}
            busy={finalize.isPending}
            disabled={ownLine && !confirmed}
            onClick={() => finalize.mutate()}
          >
            {t("payFinalizeRun")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function PayrollRunPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const on = usePayrollOn("runs");
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("lines");
  const [finalizing, setFinalizing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [publishRequested, setPublishing] = useState(false);
  const maySee = mayViewRuns(me);
  const mayProcess = can(me, "payroll.run.process");
  const mayFinalize = can(me, "payroll.run.finalize");
  const run = useQuery({
    enabled: on && maySee,
    queryKey: ["payroll", "run", id],
    queryFn: () => call(payrollRunsGet({ path: { run_id: id } })).then((r) => as<PayRun>(r)),
    retry: false,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return false;
      return data.status === "calculating" || (publishRequested && data.payslips.pending > 0)
        ? 2000
        : false;
    },
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const [bonusIds, setBonusIds] = useState<string[] | null>(null);
  const bonusTypes = useBonusTypes(true, on && mayProcess);
  const calculate = useMutation({
    mutationFn: (ids: string[] | null) =>
      call(
        payrollRunsCalculate({
          path: { run_id: id },
          ...(ids ? { body: { bonus_type_ids: ids } } : {}),
        }),
      ).then((r) => as<PayRun>(r)),
    onSuccess: (next) => {
      toast(next.status === "calculating" ? t("payCalculationQueued") : t("payCalculated"));
      setBonusIds(null);
      void refresh();
    },
  });
  const publish = useMutation({
    mutationFn: () => call(payrollRunsPublish({ path: { run_id: id } })),
    onSuccess: () => {
      toast(t("payPublishQueued"));
      setPublishing(true);
      void refresh();
    },
  });
  const discard = useMutation({
    mutationFn: () => call(payrollRunsDiscard({ path: { run_id: id } })),
    onSuccess: () => {
      toast(t("payRunDiscarded"));
      void refresh();
      void navigate("/payroll/runs");
    },
  });
  const data = run.data;
  const doneNow = data && data.payslips.total > 0 && data.payslips.pending === 0;
  const publishing = publishRequested && !doneNow;
  if (!on || !maySee) return <NotFound />;
  if (run.isPending)
    return (
      <Page title={t("payRunsTitle")} back={{ to: "/payroll/runs", label: t("payRunsTitle") }}>
        <Loading />
      </Page>
    );
  if (run.error || !data)
    return (
      <Page title={t("payRunsTitle")} back={{ to: "/payroll/runs", label: t("payRunsTitle") }}>
        <ErrorBanner error={run.error} />
      </Page>
    );
  const needsCurrency =
    calculate.error instanceof ApiError &&
    calculate.error.details.some((detail) => detail.code === "NO_CURRENCY");
  const busy = data.status === "calculating";
  const open = data.status === "draft" || data.status === "calculated";
  const published = data.payslips.published;
  return (
    <Page
      title={t("payRunOf", { month: monthName(data.month) })}
      description={t("payRunDescription")}
      back={{ to: "/payroll/runs", label: t("payRunsTitle") }}
      actions={
        <div className="pay-actions">
          <RunStatus status={data.status} stale={data.stale} />
          {mayProcess && data.can.calculate ? (
            <Button
              icon={Calculator}
              busy={calculate.isPending || busy}
              disabled={busy}
              onClick={() =>
                calculate.mutate(
                  (bonusTypes.data ?? []).some((b) => b.is_active)
                    ? (bonusIds ?? data.bonus_type_ids ?? [])
                    : null,
                )
              }
            >
              {data.status === "draft" ? t("payCalculate") : t("payRecalculate")}
            </Button>
          ) : null}
          {mayFinalize && data.can.finalize ? (
            <Button kind="primary" icon={Lock} onClick={() => setFinalizing(true)}>
              {t("payFinalizeRun")}
            </Button>
          ) : null}
          {mayFinalize && data.can.publish && published < data.payslips.total ? (
            <Button
              kind="primary"
              icon={Send}
              busy={publish.isPending || publishing}
              onClick={() => publish.mutate()}
            >
              {published === 0 ? t("payPublish") : t("payPublishRest")}
            </Button>
          ) : null}
          {mayProcess && data.can.discard ? (
            <Button kind="danger" icon={Trash2} onClick={() => setDiscarding(true)}>
              {t("payDiscardRun")}
            </Button>
          ) : null}
        </div>
      }
    >
      {needsCurrency ? (
        <Notice>
          {t("payNoCurrency")} <Link to="/organization">{t("payOpenOrganization")}</Link>
        </Notice>
      ) : (
        <ErrorBanner error={calculate.error ?? publish.error ?? run.error} />
      )}
      {busy ? (
        <div role="status" className="banner banner-info">
          <span className="spinner" aria-hidden="true" />
          <span>{t("payCalculating")}</span>
        </div>
      ) : null}
      {data.calculation_error ? (
        <div role="alert" className="banner banner-error">
          <span>{t("payCalculationFailed", { error: data.calculation_error })}</span>
        </div>
      ) : null}
      {data.stale && data.status === "calculated" ? <Notice>{t("payStaleNotice")}</Notice> : null}
      {data.status === "finalized" ? (
        <Notice>
          {t("payFinalizedNotice", { when: formatDateTime(data.finalized_at) })}{" "}
          {data.payslips.total > 0 && data.payslips.pending === 0
            ? t("payAllPublished", { n: data.payslips.total })
            : published > 0
              ? t("payPublishedPartly", { published, total: data.payslips.total })
              : t("payNotPublished")}
        </Notice>
      ) : null}
      {mayProcess && open ? (
        <RunBonuses
          chosen={bonusIds ?? data.bonus_type_ids ?? []}
          onChange={setBonusIds}
          disabled={busy || calculate.isPending}
        />
      ) : (
        <RunBonusNote
          names={(bonusTypes.data ?? [])
            .filter((b) => (data.bonus_type_ids ?? []).includes(b.id))
            .map((b) => b.name)}
        />
      )}
      {data.status === "calculated" || data.status === "finalized" ? (
        <div className="stat-row pay-stat-row">
          <Figure label={t("payPeople")} value={data.employee_count} />
          <Figure label={t("payGross")} value={formatMoney(data.totals.gross, data.currency)} />
          <Figure
            label={t("payDeductions")}
            value={formatMoney(data.totals.deductions, data.currency)}
          />
          <Figure label={t("payNet")} value={formatMoney(data.totals.net, data.currency)} />
        </div>
      ) : null}
      <Warnings codes={data.warnings} />
      {data.skipped.length > 0 ? (
        <Notice>
          {t("paySkippedNotice", {
            people: data.skipped.map((s) => `${s.code} (${skipReasonText(s.reason)})`).join(", "),
          })}
        </Notice>
      ) : null}
      {data.modules_used.length > 0 ? (
        <p className="pay-hint">{t("payModulesUsed", { modules: data.modules_used.join(", ") })}</p>
      ) : null}
      <Tabs
        label={t("payRunSections")}
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "lines", label: t("payLines"), panel: <LinesPanel run={data} /> },
          {
            key: "adjustments",
            label: t("payAdjustments"),
            panel: <AdjustmentsPanel run={data} canEdit={mayProcess && open} />,
          },
        ]}
      />
      {data.status === "finalized" && can(me, "payroll.payment_file.export") ? (
        <PaymentFilesSection runId={data.id} />
      ) : null}
      <FinalizeDialog run={data} open={finalizing} onClose={() => setFinalizing(false)} />
      <ConfirmDialog
        open={discarding}
        danger
        title={t("payDiscardTitle", { month: monthName(data.month) })}
        body={t("payDiscardBody")}
        confirmLabel={t("payDiscardRun")}
        busy={discard.isPending}
        error={<ErrorBanner error={discard.error} />}
        onCancel={() => setDiscarding(false)}
        onConfirm={() => discard.mutate()}
      />
    </Page>
  );
}
