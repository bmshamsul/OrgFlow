import {
  payrollEmployeeGratuity,
  payrollEmployeePfLedger,
  payrollTaxDeclarationsList,
  payrollTaxDeclarationsSave,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { formatDate } from "../format";
import {
  as,
  formatMoney,
  useBonusTypes,
  useCurrency,
  type GratuityInfo,
  type PayItem,
  type PfLedger,
  type TaxDeclaration,
} from "../payrollData";
import { t } from "../strings";
import { useToast } from "./Toast";
import {
  Button,
  Checkbox,
  ErrorBanner,
  Loading,
  Notice,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
  fieldError,
} from "./ui";

/** Lines a payslip shows for information only: the company's part of the provident fund. */
export function InfoLines({ info, currency }: { info?: PayItem[]; currency: string }) {
  if (!info || info.length === 0) return null;
  return (
    <SectionCard title={t("payContributionsTitle")} description={t("payInfoNote")} flush>
      <TableWrap label={t("payContributionsTitle")}>
        <table className="data-table" data-testid="payslip-info">
          <tbody>
            {info.map((item, index) => (
              <tr key={`${item.code}-${index}`}>
                <td>{item.name}</td>
                <td className="muted">{item.basis}</td>
                <td className="cell-num">{formatMoney(item.amount, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </SectionCard>
  );
}

/** Contributions and balance of the provident fund: shown to the person themselves and to
 * payroll staff whose run permission reaches them. Nothing is shown when the fund is not used. */
export function PfBalanceCard({ employeeId }: { employeeId: string }) {
  const currency = useCurrency();
  const ledger = useQuery({
    queryKey: ["payroll", "pf-ledger", employeeId],
    queryFn: () =>
      call(payrollEmployeePfLedger({ path: { employee_id: employeeId } })).then((r) =>
        as<PfLedger>(r),
      ),
    retry: false,
  });
  const data = ledger.data;
  if (!data || (!data.enabled && data.entries.length === 0)) return null;
  return (
    <SectionCard title={t("payPfBalanceTitle")} data-testid="pf-balance">
      <dl className="detail-list">
        <div className="detail-row">
          <dt>{t("payPfEmployeeTotal")}</dt>
          <dd>{formatMoney(data.employee_total, currency)}</dd>
        </div>
        <div className="detail-row">
          <dt>{t("payPfCompanyTotal")}</dt>
          <dd>{formatMoney(data.company_total, currency)}</dd>
        </div>
        <div className="detail-row">
          <dt>{t("payPfBalance")}</dt>
          <dd>
            <strong>{formatMoney(data.balance, currency)}</strong>
          </dd>
        </div>
        <div className="detail-row">
          <dt>{t("payPfVested")}</dt>
          <dd>{`${Number(data.vested_percent)}%`}</dd>
        </div>
        <div className="detail-row">
          <dt>{t("payPfPayableNow")}</dt>
          <dd>{formatMoney(data.payable_now, currency)}</dd>
        </div>
      </dl>
      {data.entries.length === 0 ? (
        <p className="pay-hint">{t("payPfNoEntries")}</p>
      ) : (
        <TableWrap label={t("payPfBalanceTitle")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("payPfMonth")}</th>
                <th scope="col" className="cell-num">
                  {t("payPfEmployeeTotal")}
                </th>
                <th scope="col" className="cell-num">
                  {t("payPfCompanyTotal")}
                </th>
                <th scope="col" className="cell-num">
                  {t("payPfBalance")}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((row) => (
                <tr key={row.month}>
                  <td>{row.month}</td>
                  <td className="cell-num">{formatMoney(row.employee, currency)}</td>
                  <td className="cell-num">{formatMoney(row.company, currency)}</td>
                  <td className="cell-num">{formatMoney(row.balance, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </SectionCard>
  );
}

/** What gratuity the person has earned so far (payroll staff only; nothing is paid out). */
export function GratuityCard({ employeeId }: { employeeId: string }) {
  const currency = useCurrency();
  const found = useQuery({
    queryKey: ["payroll", "gratuity-of", employeeId],
    queryFn: () =>
      call(payrollEmployeeGratuity({ path: { employee_id: employeeId } })).then((r) =>
        as<GratuityInfo>(r),
      ),
    retry: false,
  });
  const g = found.data;
  if (!g || !g.enabled) return null;
  return (
    <SectionCard title={t("payAccrualTitle")} data-testid="gratuity-accrual">
      <dl className="detail-list">
        <div className="detail-row">
          <dt>{t("payGratuityYears")}</dt>
          <dd>{g.service_years === null ? t("payGratuityNoDate") : g.service_years}</dd>
        </div>
        <div className="detail-row">
          <dt>{t("payGratuityEntitled")}</dt>
          <dd>
            {g.entitled
              ? t("payStatOn")
              : g.eligible_on
                ? t("payGratuityEligibleOn", { date: formatDate(g.eligible_on) })
                : t("payGratuityNotEntitled")}
          </dd>
        </div>
        <div className="detail-row">
          <dt>{t("payGratuityAccrued")}</dt>
          <dd>
            <strong>{formatMoney(g.amount, currency)}</strong>
          </dd>
        </div>
      </dl>
    </SectionCard>
  );
}

/** HR enters what is known for the tax year; it changes the next calculation. */
export function TaxDeclarationCard({ employeeId }: { employeeId: string }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const years = useQuery({
    queryKey: ["payroll", "declarations", employeeId],
    queryFn: () =>
      call(payrollTaxDeclarationsList({ path: { employee_id: employeeId } })).then((r) =>
        as<TaxDeclaration[]>(r),
      ),
    retry: false,
  });
  const rows = years.data ?? [];
  if (years.isPending) return <Loading />;
  if (years.isError || rows.length === 0) return null;
  return (
    <DeclarationForm
      key={rows.map((r) => r.tax_year.id).join()}
      employeeId={employeeId}
      rows={rows}
      toast={toast}
      refresh={() => queryClient.invalidateQueries({ queryKey: ["payroll"] })}
    />
  );
}

function DeclarationForm({
  employeeId,
  rows,
  toast,
  refresh,
}: {
  employeeId: string;
  rows: TaxDeclaration[];
  toast: (message: string) => void;
  refresh: () => Promise<unknown>;
}) {
  const [yearId, setYearId] = useState(rows[0]?.tax_year.id ?? "");
  const current = rows.find((r) => r.tax_year.id === yearId) ?? rows[0];
  const [edits, setEdits] = useState<Record<string, Record<string, string>>>({});
  const value = (field: string, saved: string) => edits[yearId]?.[field] ?? saved;
  const setField = (field: string, next: string) =>
    setEdits((all) => ({ ...all, [yearId]: { ...all[yearId], [field]: next } }));
  const save = useMutation({
    mutationFn: () =>
      call(
        payrollTaxDeclarationsSave({
          path: { employee_id: employeeId, year_id: yearId },
          body: {
            investment: value("investment", current?.investment ?? "0").trim() || "0",
            other_income: value("other_income", current?.other_income ?? "0").trim() || "0",
            tax_paid_elsewhere:
              value("tax_paid_elsewhere", current?.tax_paid_elsewhere ?? "0").trim() || "0",
            note: value("note", current?.note ?? ""),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("payDeclSaved"));
      setEdits((all) => ({ ...all, [yearId]: {} }));
      void refresh();
    },
  });
  if (!current) return null;
  return (
    <SectionCard title={t("payDeclTitle")} description={t("payDeclDescription")}>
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
            label={t("payDeclYear")}
            value={yearId}
            onChange={(e) => setYearId(e.target.value)}
            options={rows.map((r) => ({
              value: r.tax_year.id,
              label: `${r.tax_year.label}${r.declared ? "" : ` · ${t("payDeclNotYet")}`}`,
            }))}
          />
          <TextField
            label={t("payDeclInvestment")}
            inputMode="decimal"
            value={value("investment", current.investment)}
            onChange={(e) => setField("investment", e.target.value)}
            error={fieldError(save.error, "investment")}
          />
          <TextField
            label={t("payDeclOther")}
            inputMode="decimal"
            value={value("other_income", current.other_income)}
            onChange={(e) => setField("other_income", e.target.value)}
            error={fieldError(save.error, "other_income")}
          />
          <TextField
            label={t("payDeclElsewhere")}
            inputMode="decimal"
            value={value("tax_paid_elsewhere", current.tax_paid_elsewhere)}
            onChange={(e) => setField("tax_paid_elsewhere", e.target.value)}
            error={fieldError(save.error, "tax_paid_elsewhere")}
          />
          <TextField
            label={t("payDeclNote")}
            value={value("note", current.note)}
            onChange={(e) => setField("note", e.target.value)}
            error={fieldError(save.error, "note")}
          />
        </div>
        <div className="pay-actions">
          <Button type="submit" busy={save.isPending}>
            {t("payDeclSave")}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}

/** "Bonuses in this run": the bonus types to pay with this month's salary, chosen before the run
 * is calculated. The choice is kept on the run; calculating again uses it. */
export function RunBonuses({
  chosen,
  onChange,
  disabled,
}: {
  chosen: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
}) {
  const bonuses = useBonusTypes(false);
  const list = bonuses.data ?? [];
  if (list.length === 0) return null;
  return (
    <SectionCard title={t("payRunBonuses")} description={t("payRunBonusesHelp")}>
      <fieldset className="check-stack" disabled={disabled}>
        <legend className="sr-only">{t("payRunBonuses")}</legend>
        {list.map((b) => (
          <Checkbox
            key={b.id}
            label={b.name}
            checked={chosen.includes(b.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...chosen, b.id] : chosen.filter((id) => id !== b.id))
            }
          />
        ))}
      </fieldset>
    </SectionCard>
  );
}

export function RunBonusNote({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  return <Notice>{t("payRunBonusesPaid", { names: names.join(", ") })}</Notice>;
}
