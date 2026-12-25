/** Final settlements: the list, one settlement (calculate, adjust, submit, approve, pay, print) and
 * the employee's own statement (delivery B). The server decides who may do what; the buttons
 * follow what it says (``can_approve``) and the permissions the user holds. */
import {
  payrollSettlementsApprove,
  payrollSettlementsCalculate,
  payrollSettlementsCancel,
  payrollSettlementsCreate,
  payrollSettlementsManualAdd,
  payrollSettlementsManualRemove,
  payrollSettlementsNoticeWaiver,
  payrollSettlementsPay,
  payrollSettlementsReject,
  payrollSettlementsSubmit,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Calculator, FilePlus2, Plus, Send, Trash2, WalletCards } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { EmployeePicker, type PersonRef } from "../components/EmployeePicker";
import { FormProblem, useFormGuard } from "../components/formFocus";
import { TextArea } from "../components/LeaveBits";
import { PaymentFilesSection } from "../components/PaymentFilesSection";
import { PrintButton } from "../components/PrintPdf";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  Page,
  SectionCard,
  Segmented,
  SelectField,
  StatusPill,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate } from "../format";
import {
  methodLabel,
  settlementsOn,
  statusLabel,
  useMySettlement,
  useSettlement,
  useSettlements,
  type ManualLine,
  type Settlement,
} from "../offboardingData";
import { formatMoney, useCurrency } from "../payrollData";
import { can } from "../permissions";
import { useSession } from "../session";
import { hasMessage, t, type MessageKey } from "../strings";
import { NotFound } from "./Status";

const TONE: Record<string, "neutral" | "success" | "warning" | "danger"> = {
  draft: "neutral",
  submitted: "warning",
  approved: "success",
  paid: "success",
  cancelled: "neutral",
};

function StatusChip({ status }: { status: string }) {
  return <StatusPill tone={TONE[status] ?? "neutral"}>{statusLabel(status)}</StatusPill>;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

// --- list ------------------------------------------------------------------------------------

function PrepareDialog({ onClose }: { onClose: () => void }) {
  const formGuard = useFormGuard();
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [person, setPerson] = useState<PersonRef | null>(null);
  const create = useMutation({
    mutationFn: (id: string) => call(payrollSettlementsCreate({ body: { employee_id: id } })),
    onSuccess: (made) => {
      toast(t("stlPrepared"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
      void navigate(`/payroll/settlements/${(made as unknown as Settlement).id}`);
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!formGuard.check([[!!person, t("stlPrepareFor")]])) return;
    if (person) create.mutate(person.id);
  };
  return (
    <Modal open title={t("stlPrepare")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner error={create.error} />
        <EmployeePicker
          label={t("stlPrepareFor")}
          value={person}
          onChange={setPerson}
          includeInactive
          clearable={false}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" busy={create.isPending}>
            {t("stlPrepare")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PayrollSettlements() {
  const { me } = useSession();
  const on = settlementsOn(me);
  const mayManage = can(me, "payroll.settlement.manage");
  const mayApprove = can(me, "payroll.salary.approve");
  const [status, setStatus] = useState("");
  const [preparing, setPreparing] = useState(false);
  const list = useSettlements(status, on && (mayManage || mayApprove));
  if (!on || !(mayManage || mayApprove)) return <NotFound />;
  const rows = list.data ?? [];
  return (
    <Page
      title={t("stlTitle")}
      description={t("stlDescription")}
      actions={
        mayManage ? (
          <Button kind="primary" icon={FilePlus2} onClick={() => setPreparing(true)}>
            {t("stlPrepare")}
          </Button>
        ) : undefined
      }
    >
      <Segmented
        label={t("status")}
        name="settlement-status"
        value={status}
        onChange={setStatus}
        options={[
          { value: "", label: t("stlFilterAll") },
          { value: "draft", label: statusLabel("draft") },
          { value: "submitted", label: statusLabel("submitted") },
          { value: "approved", label: statusLabel("approved") },
          { value: "paid", label: statusLabel("paid") },
        ]}
      />
      <SectionCard flush>
        <ErrorBanner error={list.error} />
        {list.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={WalletCards} title={t("stlEmpty")} body={t("stlEmptyBody")} />
        ) : (
          <TableWrap label={t("stlTitle")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("stlColEmployee")}</th>
                  <th scope="col">{t("stlColExit")}</th>
                  <th scope="col">{t("stlColLastDay")}</th>
                  <th scope="col" className="cell-num">
                    {t("stlColNet")}
                  </th>
                  <th scope="col">{t("stlColStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link to={`/payroll/settlements/${row.id}`}>
                        {row.employee.full_name}
                        <span className="muted"> ({row.employee.employee_code})</span>
                      </Link>
                    </td>
                    <td>{row.exit_type.name}</td>
                    <td>{formatDate(row.last_working_day)}</td>
                    <td className="cell-num">{formatMoney(row.net, row.currency)}</td>
                    <td>
                      <StatusChip status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
      {preparing ? <PrepareDialog onClose={() => setPreparing(false)} /> : null}
    </Page>
  );
}

// --- one settlement --------------------------------------------------------------------------

function Lines({ data }: { data: Settlement }) {
  const lines = data.lines ?? [];
  const pay = lines.filter((l) => l.kind !== "info");
  const info = lines.filter((l) => l.kind === "info");
  const cell = (kind: string, amount: string) =>
    `${kind === "deduction" ? "−" : ""}${formatMoney(amount, data.currency)}`;
  return (
    <SectionCard flush title={t("stlLines")}>
      <TableWrap label={t("stlLines")}>
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">{t("stlColItem")}</th>
              <th scope="col">{t("stlColBasis")}</th>
              <th scope="col" className="cell-num">
                {t("stlColAmount")}
              </th>
            </tr>
          </thead>
          <tbody>
            {pay.map((line, index) => (
              <tr key={`${line.code}-${index}`}>
                <th scope="row">{line.name}</th>
                <td className="muted">{line.basis}</td>
                <td className="cell-num">{cell(line.kind, line.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t("stlGross")}</th>
              <td />
              <td className="cell-num">{formatMoney(data.gross, data.currency)}</td>
            </tr>
            <tr>
              <th scope="row">{t("stlDeductions")}</th>
              <td />
              <td className="cell-num">−{formatMoney(data.deductions, data.currency)}</td>
            </tr>
            <tr>
              <th scope="row">{t("stlNet")}</th>
              <td />
              <td className="cell-num" data-testid="settlement-net">
                <strong>{formatMoney(data.net, data.currency)}</strong>
              </td>
            </tr>
          </tfoot>
        </table>
      </TableWrap>
      {info.length > 0 ? (
        <>
          <h4 className="subsection-title">{t("stlKindInfo")}</h4>
          <ul className="pay-info-list">
            {info.map((line, index) => (
              <li key={`${line.code}-${index}`}>
                <strong>{line.name}</strong>
                {line.amount !== "0.00" ? `: ${formatMoney(line.amount, data.currency)}` : ""}{" "}
                <span className="muted">{line.basis}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </SectionCard>
  );
}

function ManualDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const formGuard = useFormGuard();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState("earning");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [taxable, setTaxable] = useState(true);
  const add = useMutation({
    mutationFn: () =>
      call(
        payrollSettlementsManualAdd({
          path: { settlement_id: id },
          body: {
            kind,
            label: label.trim(),
            amount: amount.trim(),
            reason: reason.trim(),
            taxable,
          },
        }),
      ),
    onSuccess: () => {
      toast(t("stlManualAdded"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (
      !formGuard.check([
        [!!label.trim(), t("stlManualLabel")],
        [!!amount.trim(), t("stlManualAmount")],
        [!!reason.trim(), t("stlManualReason")],
      ])
    )
      return;
    add.mutate();
  };
  return (
    <Modal open title={t("stlManualAdd")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner error={add.error} />
        <SelectField
          label={t("stlManualKind")}
          value={kind}
          onChange={(event) => setKind(event.target.value)}
          options={[
            { value: "earning", label: t("stlManualEarning") },
            { value: "deduction", label: t("stlManualDeduction") },
          ]}
        />
        <TextField
          label={t("stlManualLabel")}
          value={label}
          maxLength={100}
          required
          onChange={(event) => setLabel(event.target.value)}
          error={fieldError(add.error, "label")}
        />
        <TextField
          label={t("stlManualAmount")}
          inputMode="decimal"
          value={amount}
          required
          onChange={(event) => setAmount(event.target.value)}
          error={fieldError(add.error, "amount")}
        />
        <TextArea
          label={t("stlManualReason")}
          value={reason}
          maxLength={300}
          required
          onChange={(event) => setReason(event.target.value)}
          error={fieldError(add.error, "reason")}
        />
        {kind === "earning" ? (
          <Checkbox
            label={t("stlManualTaxable")}
            checked={taxable}
            onChange={(event) => setTaxable(event.target.checked)}
          />
        ) : null}
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" busy={add.isPending}>
            {t("stlManualAdd")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function PayDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const formGuard = useFormGuard();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [method, setMethod] = useState("bank");
  const [paidOn, setPaidOn] = useState(todayIso());
  const [reference, setReference] = useState("");
  const pay = useMutation({
    mutationFn: () =>
      call(
        payrollSettlementsPay({
          path: { settlement_id: id },
          body: { method, paid_on: paidOn, reference: reference.trim() },
        }),
      ),
    onSuccess: () => {
      toast(t("stlPaid"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      void queryClient.invalidateQueries({ queryKey: ["hr"] });
      onClose();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!formGuard.check([[!!paidOn, t("stlPayDate")]])) return;
    pay.mutate();
  };
  return (
    <Modal open title={t("stlPayTitle")} onClose={onClose}>
      <form noValidate className="form-stack" onSubmit={submit}>
        <ErrorBanner error={pay.error} />
        <SelectField
          label={t("stlPayMethod")}
          value={method}
          onChange={(event) => setMethod(event.target.value)}
          options={["bank", "mobile", "cash", "cheque"].map((m) => ({
            value: m,
            label: methodLabel(m),
          }))}
        />
        <TextField
          label={t("stlPayDate")}
          type="date"
          required
          value={paidOn}
          onChange={(event) => setPaidOn(event.target.value)}
          error={fieldError(pay.error, "paid_on")}
        />
        <TextField
          label={t("stlPayReference")}
          value={reference}
          maxLength={100}
          onChange={(event) => setReference(event.target.value)}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" busy={pay.isPending}>
            {t("stlPay")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NoteDialog({
  title,
  label,
  confirm,
  required,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  label: string;
  confirm: string;
  required: boolean;
  busy: boolean;
  error: unknown;
  onConfirm: (note: string) => void;
  onClose: () => void;
}) {
  const formGuard = useFormGuard();
  const [note, setNote] = useState("");
  return (
    <Modal open title={title} onClose={onClose}>
      <form
        noValidate
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!formGuard.check(required ? [[!!note.trim(), label]] : [])) return;
          onConfirm(note.trim());
        }}
      >
        <ErrorBanner error={error} />
        <TextArea
          label={label}
          value={note}
          maxLength={500}
          required={required}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="dialog-actions">
          <Button onClick={onClose}>{t("cancel")}</Button>
          <FormProblem problem={formGuard.problem} />
          <Button kind="primary" type="submit" busy={busy}>
            {confirm}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ManualList({
  data,
  canEdit,
  onRemove,
}: {
  data: Settlement;
  canEdit: boolean;
  onRemove: (line: ManualLine) => void;
}) {
  const rows = data.manual ?? [];
  if (rows.length === 0) return null;
  return (
    <SectionCard title={t("stlManual")}>
      <ul className="pay-info-list">
        {rows.map((line) => (
          <li key={line.id}>
            <strong>{line.label}</strong>: {line.kind === "deduction" ? "−" : ""}
            {formatMoney(line.amount, data.currency)} <span className="muted">{line.reason}</span>
            {canEdit ? (
              <Button
                kind="ghost"
                icon={Trash2}
                aria-label={t("stlManualRemove", { name: line.label })}
                onClick={() => onRemove(line)}
              >
                {t("delete")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

export function PayrollSettlementPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const on = settlementsOn(me);
  const mayManage = can(me, "payroll.settlement.manage");
  const mayApprove = can(me, "payroll.salary.approve");
  const mayExport = can(me, "payroll.payment_file.export");
  const currency = useCurrency();
  const found = useSettlement(id, on);
  const [dialog, setDialog] = useState<"" | "manual" | "pay" | "reject" | "waive" | "cancel">("");
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["payroll"] });
    void queryClient.invalidateQueries({ queryKey: ["hr"] });
  };
  const act = useMutation({
    mutationFn: async (action: string) => {
      const path = { settlement_id: id };
      if (action === "calculate") return call(payrollSettlementsCalculate({ path }));
      if (action === "submit") return call(payrollSettlementsSubmit({ path }));
      if (action === "approve") return call(payrollSettlementsApprove({ path, body: {} }));
      throw new Error(action);
    },
    onSuccess: (_, action) => {
      toast(
        action === "submit"
          ? t("stlSubmitted")
          : action === "approve"
            ? t("stlApproved")
            : t("stlPrepared"),
      );
      refresh();
    },
  });
  const reject = useMutation({
    mutationFn: (note: string) =>
      call(payrollSettlementsReject({ path: { settlement_id: id }, body: { note } })),
    onSuccess: () => {
      toast(t("stlRejected"));
      setDialog("");
      refresh();
    },
  });
  const cancel = useMutation({
    mutationFn: () => call(payrollSettlementsCancel({ path: { settlement_id: id } })),
    onSuccess: () => {
      toast(t("stlCancelled"));
      setDialog("");
      refresh();
      void navigate("/payroll/settlements");
    },
  });
  const remove = useMutation({
    mutationFn: (line: string) =>
      call(payrollSettlementsManualRemove({ path: { settlement_id: id, line_id: line } })),
    onSuccess: () => {
      toast(t("stlManualRemoved"));
      refresh();
    },
  });
  const waive = useMutation({
    mutationFn: (body: { waived: boolean; reason?: string }) =>
      call(payrollSettlementsNoticeWaiver({ path: { settlement_id: id }, body })),
    onSuccess: (_, body) => {
      toast(body.waived ? t("stlWaived") : t("stlUnwaived"));
      setDialog("");
      refresh();
    },
  });
  if (!on) return <NotFound />;
  const back = { to: "/payroll/settlements", label: t("stlBack") };
  if (found.isPending)
    return (
      <Page title={t("stlTitle")} back={back}>
        <Loading />
      </Page>
    );
  const data = found.data;
  if (found.error || !data)
    return (
      <Page title={t("stlTitle")} back={back}>
        <ErrorBanner error={found.error} />
      </Page>
    );
  const draft = data.status === "draft";
  const own = !mayManage && !mayApprove;
  const warnings = (data.warnings ?? []).filter((w) => hasMessage(`stlWarn_${w}`));
  const hasNoticeLine = (data.lines ?? []).some((l) => l.code === "NOTICE");
  return (
    <Page
      title={t("stlDetailTitle", { name: data.employee.full_name })}
      description={`${data.exit_type.name} · ${formatDate(data.last_working_day)}`}
      back={own ? undefined : back}
      actions={
        <div className="pay-actions">
          <StatusChip status={data.status} />
          {mayManage && draft ? (
            <>
              <Button
                icon={Calculator}
                busy={act.isPending && act.variables === "calculate"}
                onClick={() => act.mutate("calculate")}
              >
                {t("stlCalculate")}
              </Button>
              <Button
                kind="primary"
                icon={Send}
                busy={act.isPending && act.variables === "submit"}
                onClick={() => act.mutate("submit")}
              >
                {t("stlSubmit")}
              </Button>
            </>
          ) : null}
          {data.can_approve ? (
            <>
              <Button
                kind="primary"
                busy={act.isPending && act.variables === "approve"}
                onClick={() => act.mutate("approve")}
              >
                {t("stlApprove")}
              </Button>
              <Button onClick={() => setDialog("reject")}>{t("stlReject")}</Button>
            </>
          ) : null}
          {mayManage && data.status === "approved" ? (
            <Button kind="primary" onClick={() => setDialog("pay")}>
              {t("stlPay")}
            </Button>
          ) : null}
          {mayManage && (draft || data.status === "submitted") ? (
            <Button onClick={() => setDialog("cancel")}>{t("stlCancel")}</Button>
          ) : null}
          <PrintButton
            path={
              own
                ? "/api/v1/payroll/me/settlement/pdf"
                : `/api/v1/payroll/settlements/${data.id}/pdf`
            }
            name={`final-settlement-${data.employee.employee_code}.pdf`}
          />
        </div>
      }
    >
      <ErrorBanner error={act.error ?? remove.error ?? waive.error} />
      {warnings.length > 0 ? (
        <Notice>
          <strong>{t("stlWarnings")}</strong>
          <ul>
            {warnings.map((w) => (
              <li key={w}>{t(`stlWarn_${w}` as MessageKey)}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {data.parties ? (
        <p className="muted">
          {t("stlParties", {
            prepared: data.parties.prepared_by || "—",
            submitted: data.parties.submitted_by || "—",
            approved: data.parties.approved_by || "—",
          })}
        </p>
      ) : null}
      {data.frozen ? <p className="muted">{t("stlFrozen")}</p> : null}
      {data.decision_note ? (
        <p className="muted">{t("stlDecisionNote", { note: data.decision_note })}</p>
      ) : null}
      {data.status === "paid" ? (
        <p>
          {t("stlPaidLine", {
            date: formatDate(data.paid_on),
            method: methodLabel(data.paid_method),
            reference: data.paid_reference ? `, ${data.paid_reference}` : "",
          })}
        </p>
      ) : null}
      <Lines data={{ ...data, currency: data.currency || currency }} />
      {mayManage && draft ? (
        <div className="pay-actions">
          <Button icon={Plus} onClick={() => setDialog("manual")}>
            {t("stlManualAdd")}
          </Button>
          {hasNoticeLine || data.notice_waived ? (
            data.notice_waived ? (
              <Button onClick={() => waive.mutate({ waived: false })}>{t("stlUnwaive")}</Button>
            ) : (
              <Button onClick={() => setDialog("waive")}>{t("stlWaive")}</Button>
            )
          ) : null}
        </div>
      ) : null}
      <ManualList
        data={data}
        canEdit={mayManage && draft}
        onRemove={(line) => remove.mutate(line.id)}
      />
      {mayExport && (data.status === "approved" || data.status === "paid") ? (
        <PaymentFilesSection settlementId={data.id} />
      ) : null}
      {dialog === "manual" ? <ManualDialog id={data.id} onClose={() => setDialog("")} /> : null}
      {dialog === "pay" ? <PayDialog id={data.id} onClose={() => setDialog("")} /> : null}
      {dialog === "reject" ? (
        <NoteDialog
          title={t("stlRejectTitle")}
          label={t("stlRejectNote")}
          confirm={t("stlReject")}
          required
          busy={reject.isPending}
          error={reject.error}
          onConfirm={(note) => reject.mutate(note)}
          onClose={() => setDialog("")}
        />
      ) : null}
      {dialog === "waive" ? (
        <NoteDialog
          title={t("stlWaive")}
          label={t("stlWaiveReason")}
          confirm={t("stlWaive")}
          required
          busy={waive.isPending}
          error={waive.error}
          onConfirm={(reason) => waive.mutate({ waived: true, reason })}
          onClose={() => setDialog("")}
        />
      ) : null}
      <ConfirmDialog
        open={dialog === "cancel"}
        danger
        title={t("stlCancelTitle")}
        body={t("stlCancelBody")}
        confirmLabel={t("stlCancel")}
        busy={cancel.isPending}
        error={<ErrorBanner error={cancel.error} />}
        onCancel={() => setDialog("")}
        onConfirm={() => cancel.mutate()}
      />
    </Page>
  );
}

/** The employee's own approved statement. */
export function MySettlementPage() {
  const { me } = useSession();
  const on = settlementsOn(me);
  const mine = useMySettlement(on);
  if (!on) return <NotFound />;
  if (mine.isPending)
    return (
      <Page title={t("stlOwn")}>
        <Loading />
      </Page>
    );
  if (!mine.data) return <NotFound />;
  return <OwnStatement id={mine.data.id} />;
}

function OwnStatement({ id }: { id: string }) {
  const found = useSettlement(id, true);
  const data = found.data;
  return (
    <Page title={t("stlOwn")}>
      <ErrorBanner error={found.error} />
      {data ? (
        <>
          <div className="pay-actions">
            <StatusChip status={data.status} />
            <PrintButton path="/api/v1/payroll/me/settlement/pdf" name="final-settlement.pdf" />
          </div>
          <Lines data={data} />
        </>
      ) : (
        <Loading />
      )}
    </Page>
  );
}
