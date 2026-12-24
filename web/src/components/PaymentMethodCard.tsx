import { orgToday } from "../orgDate";
import {
  payrollEmployeePaymentMethodRequest,
  payrollPaymentMethodChangesApprove,
  payrollPaymentMethodChangesCancel,
  payrollPaymentMethodChangesList,
  payrollPaymentMethodChangesReject,
  type Employee,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Landmark, Undo2, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { formatDate } from "../format";
import {
  methodKindLabel,
  useEmployeePaymentMethod,
  usePaymentInstitutions,
  type MethodChange,
  type PaymentMethod,
} from "../paymentData";
import { canFor } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { ConfirmDialog, Modal } from "./Dialog";
import { useToast } from "./Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  SectionCard,
  SelectField,
  StatusPill,
  TableWrap,
  TextField,
  fieldError,
} from "./ui";

function describe(m: {
  kind: string;
  institution: { name: string } | null;
  branch_name: string;
  account_name: string;
  account_number: string;
  wallet_number: string;
}): string {
  if (m.kind === "bank")
    return [m.institution?.name, m.branch_name, m.account_number].filter(Boolean).join(" · ");
  if (m.kind === "mobile_wallet")
    return [m.institution?.name, m.wallet_number].filter(Boolean).join(" · ");
  return methodKindLabel(m.kind);
}

function MethodForm({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const institutions = usePaymentInstitutions(true, false);
  const [kind, setKind] = useState<PaymentMethod["kind"]>("bank");
  const [institution, setInstitution] = useState("");
  const [branch, setBranch] = useState("");
  const [accountName, setAccountName] = useState(employee.full_name);
  const [accountNumber, setAccountNumber] = useState("");
  const [wallet, setWallet] = useState("");
  const [from, setFrom] = useState(orgToday(me));
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () =>
      call(
        payrollEmployeePaymentMethodRequest({
          path: { employee_id: employee.id },
          body: {
            kind,
            effective_from: from,
            reason: reason.trim(),
            ...(kind === "bank"
              ? {
                  institution_id: institution,
                  branch_name: branch.trim(),
                  account_name: accountName.trim(),
                  account_number: accountNumber.trim(),
                }
              : {}),
            ...(kind === "mobile_wallet"
              ? {
                  institution_id: institution,
                  wallet_number: wallet.trim(),
                  account_name: accountName.trim(),
                }
              : {}),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("pfMethodRequested"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
    },
  });
  const wanted = kind === "bank" ? "bank" : "wallet";
  const choices = (institutions.data ?? []).filter((i) => i.kind === wanted);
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
      <div className="form-grid">
        <SelectField
          label={t("pfMethodKind")}
          value={kind}
          onChange={(e) => {
            setKind(e.target.value as PaymentMethod["kind"]);
            setInstitution("");
          }}
          options={[
            { value: "bank", label: t("pfMethodBank") },
            { value: "mobile_wallet", label: t("pfMethodWallet") },
            { value: "cash", label: t("pfMethodCash") },
            { value: "cheque", label: t("pfMethodCheque") },
          ]}
          error={fieldError(save.error, "kind")}
        />
        {kind === "bank" || kind === "mobile_wallet" ? (
          <SelectField
            label={kind === "bank" ? t("pfBank") : t("pfProvider")}
            value={institution}
            onChange={(e) => setInstitution(e.target.value)}
            options={[
              { value: "", label: t("pfChooseInstitution") },
              ...choices.map((i) => ({ value: i.id, label: i.name })),
            ]}
            error={fieldError(save.error, "institution_id")}
          />
        ) : null}
        {kind === "bank" ? (
          <>
            <TextField
              label={t("pfBranchName")}
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              error={fieldError(save.error, "branch_name")}
            />
            <TextField
              label={t("pfAccountNumber")}
              value={accountNumber}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setAccountNumber(e.target.value)}
              error={fieldError(save.error, "account_number")}
            />
          </>
        ) : null}
        {kind === "mobile_wallet" ? (
          <TextField
            label={t("pfWalletNumber")}
            hint={t("pfWalletHint")}
            value={wallet}
            autoComplete="off"
            spellCheck={false}
            inputMode="tel"
            onChange={(e) => setWallet(e.target.value)}
            error={fieldError(save.error, "wallet_number")}
          />
        ) : null}
        {kind === "bank" || kind === "mobile_wallet" ? (
          <TextField
            label={t("pfAccountName")}
            value={accountName}
            onChange={(e) => setAccountName(e.target.value)}
            error={fieldError(save.error, "account_name")}
          />
        ) : null}
        <TextField
          label={t("pfEffectiveFrom")}
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          error={fieldError(save.error, "effective_from")}
        />
        <TextField
          label={t("pfReason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          error={fieldError(save.error, "reason")}
        />
      </div>
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("pfSendForApproval")}
        </Button>
      </div>
    </form>
  );
}

/** Pay tab: how this person is paid (numbers masked unless you manage salaries). */
export function PaymentMethodCard({ employee, active }: { employee: Employee; active: boolean }) {
  const { me } = useSession();
  const [asking, setAsking] = useState(false);
  const seesIt = canFor(me, "payroll.salary.view", employee.id);
  const mayManage =
    canFor(me, "payroll.salary.manage", employee.id) &&
    employee.status === "active" &&
    me?.employee?.id !== employee.id;
  const data = useEmployeePaymentMethod(employee.id, seesIt && active);
  if (!seesIt) return null;
  const method = data.data?.current ?? null;
  const waiting = data.data?.pending ?? null;
  const older = (data.data?.history ?? []).slice(1);
  return (
    <>
      <SectionCard
        title={t("pfMethodTitle")}
        description={t("pfMethodDescription")}
        actions={
          mayManage ? (
            <Button
              kind="primary"
              icon={Landmark}
              disabled={Boolean(waiting)}
              onClick={() => setAsking(true)}
            >
              {method ? t("pfChangeMethod") : t("pfSetMethod")}
            </Button>
          ) : undefined
        }
      >
        <ErrorBanner error={data.error} />
        {waiting ? (
          <Notice>
            <strong>{t("pfMethodPending")}.</strong>{" "}
            {t("pfMethodPendingBody", { name: waiting.requested_by.name })}{" "}
            {describe(waiting.proposed)}
          </Notice>
        ) : null}
        {data.isPending ? (
          <Loading />
        ) : method ? (
          <dl className="detail-list">
            <div className="detail-row">
              <dt>{t("pfMethodKind")}</dt>
              <dd>{methodKindLabel(method.kind)}</dd>
            </div>
            {method.institution ? (
              <div className="detail-row">
                <dt>{method.kind === "bank" ? t("pfBank") : t("pfProvider")}</dt>
                <dd>{method.institution.name}</dd>
              </div>
            ) : null}
            {method.branch_name ? (
              <div className="detail-row">
                <dt>{t("pfBranchName")}</dt>
                <dd>{method.branch_name}</dd>
              </div>
            ) : null}
            {method.account_name ? (
              <div className="detail-row">
                <dt>{t("pfAccountName")}</dt>
                <dd>{method.account_name}</dd>
              </div>
            ) : null}
            {method.account_number ? (
              <div className="detail-row">
                <dt>{t("pfAccountNumber")}</dt>
                <dd data-testid="pf-account-number">{method.account_number}</dd>
              </div>
            ) : null}
            {method.wallet_number ? (
              <div className="detail-row">
                <dt>{t("pfWalletNumber")}</dt>
                <dd data-testid="pf-wallet-number">{method.wallet_number}</dd>
              </div>
            ) : null}
            <div className="detail-row">
              <dt>{t("pfEffectiveFrom")}</dt>
              <dd>{formatDate(method.effective_from)}</dd>
            </div>
          </dl>
        ) : (
          <EmptyState icon={Landmark} title={t("pfNoMethod")} body={t("pfNoMethodBody")} />
        )}
        {data.data && !data.data.can_see_full && method?.masked ? (
          <p className="muted">{t("pfSeeLastFour")}</p>
        ) : null}
      </SectionCard>
      {older.length > 0 ? (
        <SectionCard title={t("pfMethodHistory")} flush>
          <TableWrap label={t("pfMethodHistory")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("pfEffectiveFrom")}</th>
                  <th scope="col">{t("pfUntil")}</th>
                  <th scope="col">{t("pfMethodKind")}</th>
                </tr>
              </thead>
              <tbody>
                {older.map((m) => (
                  <tr key={m.id}>
                    <td>{formatDate(m.effective_from)}</td>
                    <td>{m.effective_to ? formatDate(m.effective_to) : t("pfOngoing")}</td>
                    <td>{describe(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </SectionCard>
      ) : null}
      <Modal open={asking} wide title={t("pfSetMethod")} onClose={() => setAsking(false)}>
        {asking ? <MethodForm employee={employee} onClose={() => setAsking(false)} /> : null}
      </Modal>
    </>
  );
}

/** Pending payment method changes, on the page where salary changes are approved. */
export function PaymentChangesSection() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState<MethodChange | null>(null);
  const [withdrawing, setWithdrawing] = useState<MethodChange | null>(null);
  const [note, setNote] = useState("");
  const list = useQuery({
    queryKey: ["payroll", "payment-method-changes", "pending"],
    queryFn: () =>
      call(payrollPaymentMethodChangesList({ query: { status: "pending", page_size: 50 } })),
    retry: false,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const approve = useMutation({
    mutationFn: (id: string) =>
      call(payrollPaymentMethodChangesApprove({ path: { change_id: id }, body: {} })),
    onSuccess: () => {
      toast(t("pfChangeApproved"));
      refresh();
    },
  });
  const withdraw = useMutation({
    mutationFn: (id: string) =>
      call(payrollPaymentMethodChangesCancel({ path: { change_id: id } })),
    onSuccess: () => {
      toast(t("pfChangeWithdrawn"));
      refresh();
    },
  });
  const reject = useMutation({
    mutationFn: (id: string) =>
      call(
        payrollPaymentMethodChangesReject({ path: { change_id: id }, body: { note: note.trim() } }),
      ),
    onSuccess: () => {
      toast(t("pfChangeRejected"));
      setRejecting(null);
      setNote("");
      refresh();
    },
  });
  const rows = (list.data?.results ?? []) as unknown as MethodChange[];
  if (list.isPending || (rows.length === 0 && !list.error)) return null;
  return (
    <SectionCard title={t("pfChangesTitle")}>
      <ErrorBanner error={list.error ?? approve.error ?? withdraw.error} />
      <div className="stack">
        {rows.map((change) => (
          <div key={change.id} className="pf-change">
            <p>
              <strong>
                {change.employee.full_name} ({change.employee.employee_code})
              </strong>{" "}
              <StatusPill tone="warning">{t("payScWaiting")}</StatusPill>
            </p>
            <p>{describe(change.proposed)}</p>
            <p className="muted">
              {t("pfChangeAsked", { name: change.requested_by.name })} ·{" "}
              {formatDate(change.requested_at)} · {change.reason}
            </p>
            <div className="dialog-actions">
              <Link to={`/employees/${change.employee.id}?tab=pay`}>{t("payPendingOpen")}</Link>
              {change.can.cancel ? (
                <Button
                  icon={Undo2}
                  aria-label={t("pfChangeWithdrawFor", { name: change.employee.full_name })}
                  onClick={() => setWithdrawing(change)}
                >
                  {t("pfChangeWithdraw")}
                </Button>
              ) : null}
              {change.can.reject ? (
                <Button
                  icon={X}
                  aria-label={t("pfChangeRejectFor", { name: change.employee.full_name })}
                  onClick={() => setRejecting(change)}
                >
                  {t("pfChangeReject")}
                </Button>
              ) : null}
              {change.can.approve ? (
                <Button
                  kind="primary"
                  icon={Check}
                  busy={approve.isPending && approve.variables === change.id}
                  aria-label={t("pfChangeApproveFor", { name: change.employee.full_name })}
                  onClick={() => approve.mutate(change.id)}
                >
                  {t("pfChangeApprove")}
                </Button>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <ConfirmDialog
        open={withdrawing !== null}
        title={t("cfmWithdrawTitle", { name: withdrawing?.employee.full_name ?? "" })}
        body={t("cfmWithdrawBody")}
        confirmLabel={t("pfChangeWithdraw")}
        busy={withdraw.isPending}
        onConfirm={() => {
          if (withdrawing)
            withdraw.mutate(withdrawing.id, { onSettled: () => setWithdrawing(null) });
        }}
        onCancel={() => setWithdrawing(null)}
      />
      <Modal
        open={rejecting !== null}
        title={t("pfRejectTitle")}
        onClose={() => setRejecting(null)}
      >
        {rejecting ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              reject.mutate(rejecting.id);
            }}
          >
            <ErrorBanner error={reject.error} />
            <TextField
              label={t("payScNote")}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              error={fieldError(reject.error, "note")}
            />
            <div className="dialog-actions">
              <Button onClick={() => setRejecting(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={reject.isPending}>
                {t("pfChangeReject")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
    </SectionCard>
  );
}
