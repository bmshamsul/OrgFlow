import { orgToday } from "../orgDate";
import {
  payrollEmployeePayslips,
  payrollEmployeeSalaryAssign,
  payrollEmployeeSalaryHistory,
  payrollSalaryChangesList,
  type Employee,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Plus, Trash2, WalletCards } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { Modal } from "./Dialog";
import { useToast } from "./Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  IconButton,
  Loading,
  Notice,
  SectionCard,
  TableWrap,
  TextField,
  SelectField,
  fieldError,
} from "./ui";
import { downloadFrom } from "./LeaveBits";
import { ChangeCompare } from "../pages/PayrollSalaryChanges";
import { PaymentMethodCard } from "./PaymentMethodCard";
import { GratuityCard, PfBalanceCard, TaxDeclarationCard } from "./PayStatutory";
import { formatDate } from "../format";
import {
  as,
  formatMoney,
  monthName,
  useCurrency,
  usePayStructures,
  usePayrollOn,
  type PaySalary,
  type PaySalaryChange,
  type PayslipRow,
} from "../payrollData";
import { canFor } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";

type OverrideForm = { component_id: string; value: string };

function SalaryForm({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const structures = usePayStructures(false);
  const [structureId, setStructureId] = useState("");
  const [basic, setBasic] = useState("");
  const [from, setFrom] = useState(orgToday(me));
  const [reason, setReason] = useState("");
  const [overrides, setOverrides] = useState<OverrideForm[]>([]);
  const structure = (structures.data ?? []).find((s) => s.id === structureId);
  const lineById = new Map((structure?.lines ?? []).map((l) => [l.component.id, l]));
  const save = useMutation({
    mutationFn: () =>
      call(
        payrollEmployeeSalaryAssign({
          path: { employee_id: employee.id },
          body: {
            structure_id: structureId,
            basic: basic.trim(),
            effective_from: from,
            reason: reason.trim(),
            overrides: overrides
              .filter((o) => o.component_id && o.value.trim() !== "")
              .map((o) => {
                const percent =
                  lineById.get(o.component_id)?.component.calculation === "percent_of_basic";
                return {
                  component_id: o.component_id,
                  amount: percent ? null : o.value.trim(),
                  percent: percent ? o.value.trim() : null,
                };
              }),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("paySalarySaved"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
      onClose();
    },
  });
  const used = new Set(overrides.map((o) => o.component_id));
  const freeLines = (structure?.lines ?? []).filter((l) => !used.has(l.component.id));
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
          label={t("payStructure")}
          value={structureId}
          onChange={(event) => {
            setStructureId(event.target.value);
            setOverrides([]);
          }}
          options={[
            { value: "", label: t("payChooseStructure") },
            ...(structures.data ?? []).map((s) => ({ value: s.id, label: s.name })),
          ]}
          error={fieldError(save.error, "structure_id")}
        />
        <TextField
          label={t("payBasic")}
          type="number"
          min="0"
          step="0.01"
          value={basic}
          onChange={(event) => setBasic(event.target.value)}
          error={fieldError(save.error, "basic")}
        />
        <TextField
          label={t("payEffectiveFrom")}
          type="date"
          value={from}
          hint={t("payEffectiveHint")}
          onChange={(event) => setFrom(event.target.value)}
          error={fieldError(save.error, "effective_from")}
        />
        <TextField
          label={t("payReason")}
          value={reason}
          hint={t("payReasonHint")}
          onChange={(event) => setReason(event.target.value)}
          error={fieldError(save.error, "reason")}
        />
      </div>
      {overrides.length > 0 ? (
        <TableWrap label={t("payOverrides")}>
          <table className="data-table pay-lines-table">
            <thead>
              <tr>
                <th scope="col">{t("payComponent")}</th>
                <th scope="col">{t("payAmountOrPercent")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {overrides.map((override, index) => {
                const line = lineById.get(override.component_id);
                return (
                  <tr key={override.component_id}>
                    <td>
                      <FilterSelect
                        label={t("payComponentOfLine", { n: index + 1 })}
                        value={override.component_id}
                        onChange={(event) =>
                          setOverrides(
                            overrides.map((o, i) =>
                              i === index ? { component_id: event.target.value, value: "" } : o,
                            ),
                          )
                        }
                        options={[
                          ...(line
                            ? [{ value: line.component.id, label: line.component.name }]
                            : []),
                          ...freeLines.map((l) => ({
                            value: l.component.id,
                            label: l.component.name,
                          })),
                        ]}
                      />
                    </td>
                    <td>
                      <TextField
                        label={t("payOverrideValueOfLine", { n: index + 1 })}
                        className="pay-bare-label"
                        type="number"
                        min="0"
                        step="0.01"
                        value={override.value}
                        onChange={(event) =>
                          setOverrides(
                            overrides.map((o, i) =>
                              i === index ? { ...o, value: event.target.value } : o,
                            ),
                          )
                        }
                        error={
                          fieldError(save.error, `overrides.${index}.amount`) ??
                          fieldError(save.error, `overrides.${index}.percent`)
                        }
                      />
                    </td>
                    <td className="cell-end">
                      <IconButton
                        icon={Trash2}
                        label={t("payRemoveOverride", { n: index + 1 })}
                        onClick={() => setOverrides(overrides.filter((_, i) => i !== index))}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      ) : null}
      <div>
        <Button
          icon={Plus}
          disabled={freeLines.length === 0}
          onClick={() => {
            const next = freeLines[0];
            if (next) setOverrides([...overrides, { component_id: next.component.id, value: "" }]);
          }}
        >
          {t("payAddOverride")}
        </Button>
        <span className="muted pay-inline-note"> {t("payOverrideHint")}</span>
      </div>
      <div className="dialog-actions">
        <Button onClick={onClose}>{t("cancel")}</Button>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

function overrideText(salary: PaySalary, currency: string): string {
  if (salary.overrides.length === 0) return "—";
  return salary.overrides
    .map(
      (o) =>
        `${o.component.name} ${
          o.percent !== null ? `${Number(o.percent)}%` : formatMoney(o.amount, currency)
        }`,
    )
    .join(", ");
}

/** "Pay" tab of an employee profile. The API answers only people the viewer's scope reaches. */
export function PayTab({ employee, active }: { employee: Employee; active: boolean }) {
  const { me } = useSession();
  const currency = useCurrency();
  const [assigning, setAssigning] = useState(false);
  const structuresOn = usePayrollOn("structures");
  const payslipsOn = usePayrollOn("payslips");
  const runsOn = usePayrollOn("runs");
  const seesSalary = structuresOn && canFor(me, "payroll.salary.view", employee.id);
  // Nobody asks for a change to their own salary (the server answers 403 OWN_SALARY).
  const mayManage =
    canFor(me, "payroll.salary.manage", employee.id) &&
    employee.status === "active" &&
    me?.employee?.id !== employee.id;
  const history = useQuery({
    enabled: seesSalary && active,
    queryKey: ["payroll", "salary-history", employee.id],
    queryFn: () =>
      call(payrollEmployeeSalaryHistory({ path: { employee_id: employee.id } })).then((rows) =>
        as<PaySalary[]>(rows),
      ),
    retry: false,
  });
  const slips = useQuery({
    enabled: payslipsOn && active && canFor(me, "payroll.payslip.view", employee.id),
    queryKey: ["payroll", "employee-payslips", employee.id],
    queryFn: () =>
      call(
        payrollEmployeePayslips({ path: { employee_id: employee.id }, query: { page_size: 24 } }),
      ),
    retry: false,
  });
  const pending = useQuery({
    enabled: seesSalary && active,
    queryKey: ["payroll", "salary-changes", "employee", employee.id],
    queryFn: () =>
      call(
        payrollSalaryChangesList({
          query: { employee: employee.id, status: "pending", page_size: 1 },
        }),
      ).then((page) => as<PaySalaryChange[]>(page.results)),
    retry: false,
  });
  const waiting = pending.data?.[0];
  const rows = history.data ?? [];
  const current = rows.find((r) => r.effective_to === null);
  const [failed, setFailed] = useState(false);
  return (
    <div className="tab-stack">
      {seesSalary ? (
        <SectionCard
          title={t("paySalary")}
          description={t("paySalaryDescription")}
          actions={
            mayManage ? (
              <Button
                kind="primary"
                icon={WalletCards}
                disabled={Boolean(waiting)}
                onClick={() => setAssigning(true)}
              >
                {current ? t("payChangeSalary") : t("payAssignSalary")}
              </Button>
            ) : undefined
          }
        >
          <ErrorBanner error={history.error} />
          {waiting ? (
            <Notice>
              <strong>{t("payPendingChange")}.</strong>{" "}
              {t("payPendingBody", { name: waiting.requested_by.name })}
              <ChangeCompare change={waiting} />
            </Notice>
          ) : null}
          {history.isPending ? (
            <Loading />
          ) : current ? (
            <dl className="detail-list">
              <div className="detail-row">
                <dt>{t("payStructure")}</dt>
                <dd>{current.structure.name}</dd>
              </div>
              <div className="detail-row">
                <dt>{t("payBasic")}</dt>
                <dd>{formatMoney(current.basic, currency)}</dd>
              </div>
              <div className="detail-row">
                <dt>{t("payEffectiveFrom")}</dt>
                <dd>{formatDate(current.effective_from)}</dd>
              </div>
              <div className="detail-row">
                <dt>{t("payOverrides")}</dt>
                <dd>{overrideText(current, currency)}</dd>
              </div>
            </dl>
          ) : (
            <EmptyState icon={WalletCards} title={t("payNoSalary")} body={t("payNoSalaryBody")} />
          )}
        </SectionCard>
      ) : null}
      {structuresOn ? <PaymentMethodCard employee={employee} active={active} /> : null}
      {rows.length > 0 ? (
        <SectionCard title={t("paySalaryHistory")} flush>
          <TableWrap label={t("paySalaryHistory")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("payEffectiveFrom")}</th>
                  <th scope="col">{t("payUntil")}</th>
                  <th scope="col">{t("payStructure")}</th>
                  <th scope="col" className="cell-num">
                    {t("payBasic")}
                  </th>
                  <th scope="col">{t("payOverrides")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDate(row.effective_from)}</td>
                    <td>{row.effective_to ? formatDate(row.effective_to) : t("payOngoing")}</td>
                    <td>{row.structure.name}</td>
                    <td className="cell-num">{formatMoney(row.basic, currency)}</td>
                    <td>{overrideText(row, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </SectionCard>
      ) : null}
      {slips.data && slips.data.results.length > 0 ? (
        <SectionCard title={t("payPayslips")} flush>
          {failed ? <ErrorBanner error={new Error("download")} /> : null}
          <TableWrap label={t("payPayslips")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("payMonth")}</th>
                  <th scope="col" className="cell-num">
                    {t("payNet")}
                  </th>
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {as<PayslipRow[]>(slips.data.results).map((p) => (
                  <tr key={p.id}>
                    <td>{monthName(p.month)}</td>
                    <td className="cell-num">{formatMoney(p.net, p.currency)}</td>
                    <td className="cell-end">
                      <Button
                        icon={Download}
                        aria-label={t("payDownloadFor", { month: monthName(p.month) })}
                        onClick={() => {
                          setFailed(false);
                          downloadFrom(
                            `/api/v1/payroll/payslips/${p.id}/download`,
                            `payslip-${p.month}.pdf`,
                          ).catch(() => setFailed(true));
                        }}
                      >
                        {t("payDownload")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </SectionCard>
      ) : null}
      {active && structuresOn && canFor(me, "payroll.component.manage", employee.id) ? (
        <TaxDeclarationCard employeeId={employee.id} />
      ) : null}
      {active && runsOn && canFor(me, "payroll.run.view", employee.id) ? (
        <>
          <PfBalanceCard employeeId={employee.id} />
          <GratuityCard employeeId={employee.id} />
        </>
      ) : null}
      <Modal open={assigning} wide title={t("payAssignSalary")} onClose={() => setAssigning(false)}>
        {assigning ? <SalaryForm employee={employee} onClose={() => setAssigning(false)} /> : null}
      </Modal>
    </div>
  );
}
