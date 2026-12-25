import { orgYear } from "../orgDate";
import {
  leaveEmployeeAdjust,
  leaveEmployeeBalances,
  leaveEmployeeLedger,
  type Employee,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { Combobox } from "./Combobox";
import { Modal } from "./Dialog";
import { TextArea, TypeDot, TypeLabel } from "./LeaveBits";
import { useToast } from "./Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Loading,
  Pager,
  RelativeTime,
  SectionCard,
  TableWrap,
  TextField,
  fieldError,
} from "./ui";
import { as, formatDays, useLeaveOn, useLeaveTypes, type TypeRef } from "../leaveData";
import { canFor } from "../permissions";
import { useSession } from "../session";
import { hasMessage, t, type MessageKey } from "../strings";
import { FormProblem, useFormGuard } from "./formFocus";

const PAGE_SIZE = 10;

const reasonLabel = (reason: string): string =>
  hasMessage(`ledger.${reason}`) ? t(`ledger.${reason}` as MessageKey) : reason;

/** "Leave" tab of an employee profile: balances, ledger history and adjustments. */
export function LeaveTab({ employee }: { employee: Employee }) {
  const formGuard = useFormGuard();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const maySee = useLeaveOn("balances");
  const mayAdjust = canFor(me, "leave.balance.adjust", employee.id);
  const thisYear = orgYear(me);
  const [year, setYear] = useState(thisYear);
  const [page, setPage] = useState(1);
  const [adjusting, setAdjusting] = useState(false);
  const [form, setForm] = useState({ type: "", days: "", note: "" });
  const types = useLeaveTypes(true, maySee);
  const balances = useQuery({
    enabled: maySee,
    queryKey: ["leave", "employee-balances", employee.id, year],
    queryFn: () =>
      call(leaveEmployeeBalances({ path: { employee_id: employee.id }, query: { year } })),
    retry: false,
  });
  const ledger = useQuery({
    enabled: maySee,
    queryKey: ["leave", "employee-ledger", employee.id, year, page],
    queryFn: () =>
      call(
        leaveEmployeeLedger({
          path: { employee_id: employee.id },
          query: { year, page, page_size: PAGE_SIZE },
        }),
      ),
    retry: false,
  });
  const adjust = useMutation({
    mutationFn: () =>
      call(
        leaveEmployeeAdjust({
          path: { employee_id: employee.id },
          body: { leave_type_id: form.type, year, days: form.days.trim(), note: form.note.trim() },
        }),
      ),
    onSuccess: () => {
      toast(t("adjustmentSaved"));
      setAdjusting(false);
      void queryClient.invalidateQueries({ queryKey: ["leave"] });
    },
  });
  const rows = ledger.data?.results ?? [];
  const shiftYear = (by: number) => {
    setYear(year + by);
    setPage(1);
  };
  return (
    <div className="tab-stack">
      <SectionCard
        title={t("leaveBalances")}
        actions={
          <>
            <div className="year-switch" role="group" aria-label={t("leaveYear")}>
              <Button
                icon={ChevronLeft}
                aria-label={t("previousYear")}
                onClick={() => shiftYear(-1)}
              />
              <span className="year-value">{year}</span>
              <Button icon={ChevronRight} aria-label={t("nextYear")} onClick={() => shiftYear(1)} />
            </div>
            {mayAdjust ? (
              <Button
                icon={SlidersHorizontal}
                onClick={() => {
                  adjust.reset();
                  setForm({ type: "", days: "", note: "" });
                  setAdjusting(true);
                }}
              >
                {t("adjustBalance")}
              </Button>
            ) : null}
          </>
        }
      >
        <ErrorBanner error={balances.error} />
        {balances.isPending ? (
          <Loading />
        ) : (balances.data ?? []).length === 0 ? (
          <p className="muted">{t("noBalances")}</p>
        ) : (
          <ul className="balance-grid">
            {(balances.data ?? []).map((b) => {
              const type = as<TypeRef>(b.leave_type);
              return (
                <li key={type.id} className="balance-card" aria-label={type.name}>
                  <p className="balance-type">
                    <TypeDot color={type.color} />
                    {type.name}
                  </p>
                  <p className="balance-value">
                    <span className="balance-number">{formatDays(b.available)}</span>
                    <span className="balance-unit"> {t("daysAvailable")}</span>
                  </p>
                  <p className="muted balance-detail">
                    {t("balanceBreakdown", {
                      entitlement: formatDays(b.entitlement),
                      carried: formatDays(b.carried),
                      adjusted: formatDays(b.adjusted),
                      used: formatDays(b.used),
                    })}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>
      <SectionCard title={t("balanceHistory")} flush>
        <ErrorBanner error={ledger.error} />
        {ledger.isPending ? (
          <Loading />
        ) : rows.length === 0 ? (
          <EmptyState icon={SlidersHorizontal} title={t("noLedger")} body={t("noLedgerBody")} />
        ) : (
          <TableWrap label={t("balanceHistory")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("when")}</th>
                  <th scope="col">{t("leaveType")}</th>
                  <th scope="col">{t("what")}</th>
                  <th scope="col" className="cell-num">
                    {t("days")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <RelativeTime value={entry.created_at} />
                    </td>
                    <td>
                      <TypeLabel type={as<TypeRef>(entry.leave_type)} />
                    </td>
                    <td>
                      {reasonLabel(entry.reason)}
                      {entry.note ? <div className="muted">{entry.note}</div> : null}
                    </td>
                    <td className="cell-num">
                      {Number(entry.delta) > 0 ? "+" : ""}
                      {formatDays(entry.delta)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {ledger.data && ledger.data.count > PAGE_SIZE ? (
          <Pager page={page} pageSize={PAGE_SIZE} count={ledger.data.count} onPage={setPage} />
        ) : null}
      </SectionCard>
      <Modal
        open={adjusting}
        title={t("adjustBalanceTitle", { name: employee.full_name })}
        onClose={() => setAdjusting(false)}
      >
        <form
          noValidate
          className="form-stack"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (
              !formGuard.check([
                [!!form.type, t("needType")],
                [!!form.days.trim(), t("needDays")],
                [!!form.note.trim(), t("needNote")],
              ])
            )
              return;
            adjust.mutate();
          }}
        >
          <ErrorBanner error={adjust.error} />
          <Combobox
            label={t("leaveType")}
            options={(types.data ?? [])
              .filter((x) => x.is_active)
              .map((x) => ({ value: x.id, label: x.name }))}
            value={form.type}
            onChange={(value) => setForm({ ...form, type: value })}
            placeholder={t("choose")}
            error={fieldError(adjust.error, "leave_type_id")}
          />
          <TextField
            label={t("adjustmentDays", { year })}
            type="number"
            step="0.5"
            value={form.days}
            hint={t("adjustmentDaysHint")}
            onChange={(event) => setForm({ ...form, days: event.target.value })}
            error={fieldError(adjust.error, "days")}
          />
          <TextArea
            label={t("adjustmentReason")}
            value={form.note}
            maxLength={500}
            onChange={(event) => setForm({ ...form, note: event.target.value })}
            error={fieldError(adjust.error, "note")}
          />
          <div className="dialog-actions">
            <Button onClick={() => setAdjusting(false)}>{t("cancel")}</Button>
            <FormProblem problem={formGuard.problem} />
            <Button kind="primary" type="submit" busy={adjust.isPending}>
              {t("saveAdjustment")}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
