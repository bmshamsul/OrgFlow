import { useQueryPage, useQueryState } from "../queryState";
import {
  payrollSalaryChangesApprove,
  payrollSalaryChangesCancel,
  payrollSalaryChangesList,
  payrollSalaryChangesReject,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Undo2, WalletCards, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Page,
  Pager,
  SectionCard,
  Segmented,
  StatusPill,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate } from "../format";
import {
  as,
  formatMoney,
  useCurrency,
  usePayrollOn,
  type PayOverride,
  type PaySalaryChange,
} from "../payrollData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { PaymentChangesSection } from "../components/PaymentMethodCard";
import { NotFound } from "./Status";

const PAGE = 20;
type Filter = "pending" | "approved" | "rejected" | "all";

export function overrideSummary(overrides: PayOverride[], currency: string): string {
  if (overrides.length === 0) return "—";
  return overrides
    .map(
      (o) =>
        `${o.component.name} ${
          o.percent !== null ? `${Number(o.percent)}%` : formatMoney(o.amount, currency)
        }`,
    )
    .join(", ");
}

/** Old and new side by side, as short text. */
export function ChangeCompare({ change }: { change: PaySalaryChange }) {
  const currency = useCurrency();
  const now = change.current;
  const amounts = change.amounts_visible !== false;
  return (
    <dl className="detail-list">
      {amounts ? (
        <>
          <div className="detail-row">
            <dt>{t("payPendingOld")}</dt>
            <dd>
              {now.basic
                ? `${now.structure?.name ?? ""} · ${formatMoney(now.basic, currency)}`
                : t("payScNoCurrent")}
            </dd>
          </div>
          <div className="detail-row">
            <dt>{t("payPendingNew")}</dt>
            <dd>
              {`${change.proposed.structure?.name ?? ""} · ${formatMoney(change.proposed.basic, currency)}`}
              {change.proposed.overrides.length > 0
                ? ` (${overrideSummary(change.proposed.overrides, currency)})`
                : ""}
            </dd>
          </div>
        </>
      ) : (
        <div className="detail-row">
          <dt>{t("payAmounts")}</dt>
          <dd>{t("payAmountsHidden")}</dd>
        </div>
      )}
      <div className="detail-row">
        <dt>{t("payEffectiveFrom")}</dt>
        <dd>{formatDate(change.effective_from)}</dd>
      </div>
      <div className="detail-row">
        <dt>{t("payReason")}</dt>
        <dd>{change.reason}</dd>
      </div>
    </dl>
  );
}

const TONE = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
} as const;

const STATUS_LABEL = {
  pending: "payScWaiting",
  approved: "payScApproved",
  rejected: "payScRejected",
  cancelled: "payScCancelled",
} as const;

export function PayrollSalaryChanges() {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const on = usePayrollOn("structures");
  const [filter, setFilter] = useQueryState<Filter>("filter", "pending");
  const [page, setPage] = useQueryPage();
  const [rejecting, setRejecting] = useState<PaySalaryChange | null>(null);
  const [withdrawing, setWithdrawing] = useState<PaySalaryChange | null>(null);
  const [note, setNote] = useState("");
  const list = useQuery({
    enabled: on,
    queryKey: ["payroll", "salary-changes", filter, page],
    queryFn: () =>
      call(payrollSalaryChangesList({ query: { status: filter, page, page_size: PAGE } })),
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const approve = useMutation({
    mutationFn: (id: string) =>
      call(payrollSalaryChangesApprove({ path: { change_id: id }, body: {} })),
    onSuccess: () => {
      toast(t("payScApproved_toast"));
      refresh();
    },
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => call(payrollSalaryChangesCancel({ path: { change_id: id } })),
    onSuccess: () => {
      toast(t("payScWithdrawn_toast"));
      refresh();
    },
  });
  const reject = useMutation({
    mutationFn: (id: string) =>
      call(payrollSalaryChangesReject({ path: { change_id: id }, body: { note: note.trim() } })),
    onSuccess: () => {
      toast(t("payScRejected_toast"));
      setRejecting(null);
      setNote("");
      refresh();
    },
  });
  if (
    !on ||
    !(
      can(me, "payroll.salary.approve") ||
      can(me, "payroll.salary.manage") ||
      can(me, "payroll.salary.view")
    )
  ) {
    return <NotFound />;
  }
  const rows = as<PaySalaryChange[]>(list.data?.results ?? []);
  return (
    <Page title={t("paySalaryChangesTitle")} description={t("paySalaryChangesDescription")}>
      <Segmented
        label={t("paySalaryChangesTitle")}
        name="salary-change-filter"
        value={filter}
        onChange={(value) => {
          setFilter(value as Filter);
          setPage(1);
        }}
        options={[
          { value: "pending", label: t("payScWaiting") },
          { value: "approved", label: t("payScApproved") },
          { value: "rejected", label: t("payScRejected") },
          { value: "all", label: t("payScAll") },
        ]}
      />
      <ErrorBanner error={list.error ?? approve.error ?? withdraw.error} />
      {list.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={WalletCards} title={t("payScNone")} body={t("payScNoneBody")} />
      ) : (
        <div className="stack">
          {rows.map((change) => (
            <SectionCard
              key={change.id}
              title={`${change.employee.full_name} (${change.employee.employee_code})`}
              description={`${t("payScAskedBy", { name: change.requested_by.name })} · ${formatDate(
                change.requested_at,
              )}`}
              actions={
                <StatusPill tone={TONE[change.status]}>{t(STATUS_LABEL[change.status])}</StatusPill>
              }
            >
              <ChangeCompare change={change} />
              {change.decided_by ? (
                <p className="muted">
                  {t("payScDecidedBy", { name: change.decided_by.name })}
                  {change.decision_note ? `: ${change.decision_note}` : ""}
                </p>
              ) : null}
              <div className="dialog-actions">
                <Link to={`/employees/${change.employee.id}?tab=pay`}>{t("payPendingOpen")}</Link>
                {change.can.cancel ? (
                  <Button
                    icon={Undo2}
                    aria-label={t("payScWithdrawFor", { name: change.employee.full_name })}
                    onClick={() => setWithdrawing(change)}
                  >
                    {t("payScWithdraw")}
                  </Button>
                ) : null}
                {change.can.reject ? (
                  <Button
                    icon={X}
                    aria-label={t("payScRejectFor", { name: change.employee.full_name })}
                    onClick={() => setRejecting(change)}
                  >
                    {t("payScReject")}
                  </Button>
                ) : null}
                {change.can.approve ? (
                  <Button
                    kind="primary"
                    icon={Check}
                    busy={approve.isPending && approve.variables === change.id}
                    aria-label={t("payScApproveFor", { name: change.employee.full_name })}
                    onClick={() => approve.mutate(change.id)}
                  >
                    {t("payScApprove")}
                  </Button>
                ) : null}
              </div>
            </SectionCard>
          ))}
        </div>
      )}
      {list.data ? (
        <TableWrap label={t("paySalaryChangesTitle")}>
          <Pager page={page} pageSize={PAGE} count={list.data.count} onPage={setPage} />
        </TableWrap>
      ) : null}
      {filter === "pending" ? <PaymentChangesSection /> : null}
      <ConfirmDialog
        open={withdrawing !== null}
        title={t("cfmWithdrawTitle", { name: withdrawing?.employee.full_name ?? "" })}
        body={t("cfmWithdrawBody")}
        confirmLabel={t("payScWithdraw")}
        busy={withdraw.isPending}
        onConfirm={() => {
          if (withdrawing)
            withdraw.mutate(withdrawing.id, { onSettled: () => setWithdrawing(null) });
        }}
        onCancel={() => setWithdrawing(null)}
      />
      <Modal
        open={rejecting !== null}
        title={t("payScRejectTitle")}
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
              error={
                fieldError(reject.error, "note") ??
                (reject.isError && note.trim() === "" ? t("payScNoteRequired") : undefined)
              }
            />
            <div className="dialog-actions">
              <Button onClick={() => setRejecting(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={reject.isPending}>
                {t("payScReject")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
    </Page>
  );
}
