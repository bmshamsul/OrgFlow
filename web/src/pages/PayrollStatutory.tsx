import {
  payrollBonusTypesCreate,
  payrollBonusTypesDelete,
  payrollBonusTypesUpdate,
  payrollGratuityReport,
  payrollStatutoryUpdate,
  payrollTaxYearsCreate,
  payrollTaxYearsDelete,
  payrollTaxYearsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift, Landmark, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";

import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  IconButton,
  Loading,
  Notice,
  SearchField,
  SectionCard,
  SelectField,
  Switch,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import { formatDate } from "../format";
import {
  as,
  formatMoney,
  slabTaxExample,
  useBonusTypes,
  useCurrency,
  usePayComponents,
  useStatutory,
  useTaxYears,
  type BonusType,
  type GratuityInfo,
  type StatutorySettings,
  type TaxYear,
} from "../payrollData";
import { t } from "../strings";

const refreshKey = ["payroll"] as const;

// --- shared: the master switch and save ---------------------------------------------------------

function useStatutoryUpdate(message: string) {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      call(payrollStatutoryUpdate({ body: body as never })),
    onSuccess: () => {
      toast(message);
      void queryClient.invalidateQueries({ queryKey: refreshKey });
    },
  });
}

function StatutoryGate({ children }: { children: (settings: StatutorySettings) => ReactNode }) {
  const settings = useStatutory();
  if (settings.isPending) return <Loading />;
  if (settings.isError || !settings.data) return <ErrorBanner error={settings.error} />;
  return children(settings.data);
}

// --- income tax ---------------------------------------------------------------------------------

type SlabDraft = { up_to: string; rate: string };
type ExemptionDraft = { component_id: string; amount: string; percent: string };
type YearDraft = {
  id: string | null;
  label: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
  slabs: SlabDraft[];
  minimum_tax: string;
  rebate_percent: string;
  rebate_cap_percent: string;
  rebate_cap_amount: string;
  exemptions: ExemptionDraft[];
};

const EMPTY_YEAR: YearDraft = {
  id: null,
  label: "",
  start_date: "",
  end_date: "",
  is_active: true,
  slabs: [
    { up_to: "", rate: "0" },
    { up_to: "", rate: "" },
  ],
  minimum_tax: "0",
  rebate_percent: "0",
  rebate_cap_percent: "",
  rebate_cap_amount: "",
  exemptions: [],
};

function draftOfYear(y: TaxYear): YearDraft {
  return {
    id: y.id,
    label: y.label,
    start_date: y.start_date,
    end_date: y.end_date,
    is_active: y.is_active,
    slabs: y.slabs.map((s) => ({ up_to: s.up_to ?? "", rate: s.rate })),
    minimum_tax: y.minimum_tax,
    rebate_percent: y.rebate_percent,
    rebate_cap_percent: y.rebate_cap_percent ?? "",
    rebate_cap_amount: y.rebate_cap_amount ?? "",
    exemptions: y.exemptions.map((e) => ({
      component_id: e.component_id,
      amount: e.amount ?? "",
      percent: e.percent ?? "",
    })),
  };
}

function bodyOfYear(d: YearDraft) {
  return {
    label: d.label.trim(),
    start_date: d.start_date,
    end_date: d.end_date,
    is_active: d.is_active,
    slabs: d.slabs.map((s, n) => ({
      up_to: n === d.slabs.length - 1 || s.up_to.trim() === "" ? null : s.up_to.trim(),
      rate: s.rate.trim(),
    })),
    minimum_tax: d.minimum_tax.trim() || "0",
    rebate_percent: d.rebate_percent.trim() || "0",
    rebate_cap_percent: d.rebate_cap_percent.trim() || null,
    rebate_cap_amount: d.rebate_cap_amount.trim() || null,
    exemptions: d.exemptions
      .filter((e) => e.component_id)
      .map((e) => ({
        component_id: e.component_id,
        amount: e.amount.trim() || null,
        percent: e.percent.trim() || null,
      })),
  };
}

function YearForm({ initial, onClose }: { initial: YearDraft; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const components = usePayComponents(false);
  const [draft, setDraft] = useState<YearDraft>(initial);
  const [income, setIncome] = useState("600000");
  const save = useMutation({
    mutationFn: (d: YearDraft) =>
      d.id
        ? call(payrollTaxYearsUpdate({ path: { year_id: d.id }, body: bodyOfYear(d) as never }))
        : call(payrollTaxYearsCreate({ body: bodyOfYear(d) as never })),
    onSuccess: () => {
      toast(t("payTaxSaved"));
      void queryClient.invalidateQueries({ queryKey: refreshKey });
      onClose();
    },
  });
  const set = <K extends keyof YearDraft>(key: K, value: YearDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const setSlab = (n: number, patch: Partial<SlabDraft>) =>
    set(
      "slabs",
      draft.slabs.map((s, i) => (i === n ? { ...s, ...patch } : s)),
    );
  const setExemption = (n: number, patch: Partial<ExemptionDraft>) =>
    set(
      "exemptions",
      draft.exemptions.map((e, i) => (i === n ? { ...e, ...patch } : e)),
    );
  const example = slabTaxExample(
    draft.slabs.map((s, n) => ({
      up_to: n === draft.slabs.length - 1 ? "" : s.up_to,
      rate: s.rate,
    })),
    income,
    draft.minimum_tax,
  );
  const usable = (components.data ?? []).filter((c) => c.kind === "earning");
  return (
    <form
      noValidate
      className="form-stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate(draft);
      }}
    >
      <ErrorBanner error={save.error} />
      <div className="form-grid">
        <TextField
          label={t("payTaxLabel")}
          hint={t("payTaxLabelHint")}
          value={draft.label}
          onChange={(e) => set("label", e.target.value)}
          error={fieldError(save.error, "label")}
        />
        <TextField
          label={t("payTaxStart")}
          type="date"
          value={draft.start_date}
          onChange={(e) => set("start_date", e.target.value)}
          error={fieldError(save.error, "start_date")}
        />
        <TextField
          label={t("payTaxEnd")}
          type="date"
          value={draft.end_date}
          onChange={(e) => set("end_date", e.target.value)}
          error={fieldError(save.error, "end_date")}
        />
      </div>
      <Checkbox
        label={t("payTaxActive")}
        checked={draft.is_active}
        onChange={(e) => set("is_active", e.target.checked)}
      />
      <fieldset className="stat-fieldset">
        <legend>{t("payTaxSlabs")}</legend>
        <p className="pay-hint">{t("payTaxSlabsHelp")}</p>
        {draft.slabs.map((slab, n) => {
          const last = n === draft.slabs.length - 1;
          return (
            <div className="form-grid stat-row" key={n}>
              {last ? (
                <TextField label={t("payTaxUpTo")} value={t("payTaxAndAbove")} disabled readOnly />
              ) : (
                <TextField
                  label={t("payTaxUpTo")}
                  inputMode="decimal"
                  value={slab.up_to}
                  onChange={(e) => setSlab(n, { up_to: e.target.value })}
                  error={fieldError(save.error, `slabs.${n}.up_to`)}
                />
              )}
              <TextField
                label={t("payTaxRate")}
                inputMode="decimal"
                value={slab.rate}
                onChange={(e) => setSlab(n, { rate: e.target.value })}
                error={fieldError(save.error, `slabs.${n}.rate`)}
              />
              <div className="stat-row-action">
                <IconButton
                  icon={Trash2}
                  label={t("payTaxRemoveSlab", { n: n + 1 })}
                  disabled={draft.slabs.length <= 1}
                  onClick={() =>
                    set(
                      "slabs",
                      draft.slabs.filter((_, i) => i !== n),
                    )
                  }
                />
              </div>
            </div>
          );
        })}
        <Button
          icon={Plus}
          onClick={() =>
            set("slabs", [
              ...draft.slabs.slice(0, -1),
              { up_to: "", rate: "" },
              draft.slabs[draft.slabs.length - 1] ?? { up_to: "", rate: "" },
            ])
          }
        >
          {t("payTaxAddSlab")}
        </Button>
        {fieldError(save.error, "slabs") ? (
          <p className="field-error" role="alert">
            {fieldError(save.error, "slabs")}
          </p>
        ) : null}
      </fieldset>
      <div className="form-grid">
        <TextField
          label={t("payTaxMinimum")}
          hint={t("payTaxMinimumHint")}
          inputMode="decimal"
          value={draft.minimum_tax}
          onChange={(e) => set("minimum_tax", e.target.value)}
          error={fieldError(save.error, "minimum_tax")}
        />
        <TextField
          label={t("payTaxRebate")}
          inputMode="decimal"
          value={draft.rebate_percent}
          onChange={(e) => set("rebate_percent", e.target.value)}
          error={fieldError(save.error, "rebate_percent")}
        />
        <TextField
          label={t("payTaxRebateCapPercent")}
          inputMode="decimal"
          value={draft.rebate_cap_percent}
          onChange={(e) => set("rebate_cap_percent", e.target.value)}
          error={fieldError(save.error, "rebate_cap_percent")}
        />
        <TextField
          label={t("payTaxRebateCapAmount")}
          inputMode="decimal"
          value={draft.rebate_cap_amount}
          onChange={(e) => set("rebate_cap_amount", e.target.value)}
          error={fieldError(save.error, "rebate_cap_amount")}
        />
      </div>
      <fieldset className="stat-fieldset">
        <legend>{t("payTaxExemptions")}</legend>
        <p className="pay-hint">{t("payTaxExemptionsHelp")}</p>
        {draft.exemptions.map((row, n) => (
          <div className="form-grid stat-row" key={n}>
            <SelectField
              label={t("payTaxExemptComponent")}
              value={row.component_id}
              onChange={(e) => setExemption(n, { component_id: e.target.value })}
              options={[
                { value: "", label: "—" },
                ...usable.map((c) => ({ value: c.id, label: c.name })),
              ]}
              error={fieldError(save.error, `exemptions.${n}.component_id`)}
            />
            <TextField
              label={t("payTaxExemptYearly")}
              inputMode="decimal"
              value={row.amount}
              onChange={(e) => setExemption(n, { amount: e.target.value })}
              error={fieldError(save.error, `exemptions.${n}.amount`)}
            />
            <TextField
              label={t("payTaxExemptPercent")}
              inputMode="decimal"
              value={row.percent}
              onChange={(e) => setExemption(n, { percent: e.target.value })}
              error={fieldError(save.error, `exemptions.${n}.percent`)}
            />
            <div className="stat-row-action">
              <IconButton
                icon={Trash2}
                label={t("payTaxRemoveExemption", { n: n + 1 })}
                onClick={() =>
                  set(
                    "exemptions",
                    draft.exemptions.filter((_, i) => i !== n),
                  )
                }
              />
            </div>
          </div>
        ))}
        <Button
          icon={Plus}
          onClick={() =>
            set("exemptions", [...draft.exemptions, { component_id: "", amount: "", percent: "" }])
          }
        >
          {t("payTaxAddExemption")}
        </Button>
      </fieldset>
      <div className="stat-example" data-testid="tax-example">
        <TextField
          label={t("payTaxExampleInput")}
          inputMode="decimal"
          value={income}
          onChange={(e) => setIncome(e.target.value)}
        />
        {example ? (
          <p className="pay-hint">
            {t("payTaxExample", {
              taxable: formatMoney(income.replace(/,/g, ""), currency),
              tax: formatMoney(example.tax, currency),
              monthly: formatMoney(example.monthly, currency),
            })}
          </p>
        ) : null}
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

export function TaxPanel() {
  return <StatutoryGate>{(settings) => <TaxContent settings={settings} />}</StatutoryGate>;
}

function TaxContent({ settings }: { settings: StatutorySettings }) {
  const years = useTaxYears();
  const queryClient = useQueryClient();
  const toast = useToast();
  const update = useStatutoryUpdate(t("payStatSaved"));
  const [editing, setEditing] = useState<YearDraft | null>(null);
  const [removing, setRemoving] = useState<TaxYear | null>(null);
  const remove = useMutation({
    mutationFn: (y: TaxYear) => call(payrollTaxYearsDelete({ path: { year_id: y.id } })),
    onSuccess: () => {
      toast(t("payTaxDeleted"));
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: refreshKey });
    },
  });
  return (
    <div className="stack">
      <SectionCard title={t("payTaxTitle")} description={t("payTaxDescription")}>
        <Notice>{t("payStatToConfirm")}</Notice>
        <Switch
          label={t("payTaxSwitch")}
          checked={settings.tax_enabled}
          disabled={update.isPending}
          onChange={(e) => update.mutate({ tax_enabled: e.target.checked })}
        />
        <p className="pay-hint">{t("payTaxSwitchHelp")}</p>
        <ErrorBanner error={update.error} />
      </SectionCard>
      <SectionCard
        title={t("payTaxYears")}
        flush
        actions={
          <Button icon={Plus} onClick={() => setEditing(EMPTY_YEAR)}>
            {t("payTaxAddYear")}
          </Button>
        }
      >
        {years.isPending ? (
          <Loading />
        ) : years.isError ? (
          <ErrorBanner error={years.error} />
        ) : (years.data ?? []).length === 0 ? (
          <EmptyState
            icon={Landmark}
            title={t("payTaxYearsEmpty")}
            body={t("payTaxYearsEmptyBody")}
          />
        ) : (
          <TableWrap label={t("payTaxYears")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">{t("payTaxLabel")}</th>
                  <th scope="col">{t("payTaxPeriod")}</th>
                  <th scope="col">{t("payTaxSlabs")}</th>
                  <th scope="col">{t("status")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(years.data ?? []).map((y) => (
                  <tr key={y.id}>
                    <td>{y.label}</td>
                    <td>
                      {formatDate(y.start_date)} – {formatDate(y.end_date)}
                    </td>
                    <td>{y.slabs.length}</td>
                    <td>
                      <ActivePill active={y.is_active} />
                    </td>
                    <td className="cell-actions">
                      <IconButton
                        icon={Pencil}
                        label={t("payTaxEditNamed", { name: y.label })}
                        onClick={() => setEditing(draftOfYear(y))}
                      />
                      <IconButton
                        icon={Trash2}
                        label={t("payTaxDeleteNamed", { name: y.label })}
                        onClick={() => setRemoving(y)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </SectionCard>
      <Modal
        open={editing !== null}
        wide
        title={editing?.id ? t("payTaxEditYear") : t("payTaxAddYear")}
        onClose={() => setEditing(null)}
      >
        {editing ? <YearForm initial={editing} onClose={() => setEditing(null)} /> : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("payTaxDeleteTitle", { name: removing?.label ?? "" })}
        body={t("payTaxDeleteBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </div>
  );
}

// --- provident fund -----------------------------------------------------------------------------

type PfDraft = {
  enabled: boolean;
  employeeMode: string;
  employeeValue: string;
  companyMode: string;
  companyValue: string;
  eligible: string;
  vesting: { years: string; percent: string }[];
};

function pfDraft(s: StatutorySettings): PfDraft {
  return {
    enabled: s.pf.enabled,
    employeeMode: s.pf.employee.mode,
    employeeValue: s.pf.employee.value,
    companyMode: s.pf.company.mode,
    companyValue: s.pf.company.value,
    eligible: String(s.pf.eligible_months),
    vesting: s.pf.vesting.map((v) => ({ years: String(v.years), percent: String(v.percent) })),
  };
}

export function PfPanel() {
  return (
    <StatutoryGate>
      {(settings) => <PfForm key={JSON.stringify(settings.pf)} settings={settings} />}
    </StatutoryGate>
  );
}

function ContributionFields({
  title,
  mode,
  value,
  onMode,
  onValue,
  valueError,
}: {
  title: string;
  mode: string;
  value: string;
  onMode: (v: string) => void;
  onValue: (v: string) => void;
  valueError?: string;
}) {
  return (
    <fieldset className="stat-fieldset">
      <legend>{title}</legend>
      <div className="form-grid">
        <SelectField
          label={t("payPfMode")}
          value={mode}
          onChange={(e) => onMode(e.target.value)}
          options={[
            { value: "percent", label: t("payPfModePercent") },
            { value: "fixed", label: t("payPfModeFixed") },
          ]}
        />
        <TextField
          label={t("payPfValue")}
          inputMode="decimal"
          value={value}
          onChange={(e) => onValue(e.target.value)}
          error={valueError}
        />
      </div>
    </fieldset>
  );
}

function PfForm({ settings }: { settings: StatutorySettings }) {
  const update = useStatutoryUpdate(t("payStatSaved"));
  const [draft, setDraft] = useState<PfDraft>(pfDraft(settings));
  const dirty = JSON.stringify(draft) !== JSON.stringify(pfDraft(settings));
  const set = <K extends keyof PfDraft>(key: K, value: PfDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    update.mutate({
      pf: {
        enabled: draft.enabled,
        employee: { mode: draft.employeeMode, value: draft.employeeValue.trim() },
        company: { mode: draft.companyMode, value: draft.companyValue.trim() },
        eligible_months: draft.eligible.trim(),
        vesting: draft.vesting.map((v) => ({ years: v.years.trim(), percent: v.percent.trim() })),
      },
    });
  };
  return (
    <SectionCard title={t("payPfTitle")} description={t("payPfDescription")}>
      <form className="stack" onSubmit={submit} noValidate>
        <Notice>{t("payStatToConfirm")}</Notice>
        <Switch
          label={t("payPfSwitch")}
          checked={draft.enabled}
          onChange={(e) => set("enabled", e.target.checked)}
        />
        <ContributionFields
          title={t("payPfEmployee")}
          mode={draft.employeeMode}
          value={draft.employeeValue}
          onMode={(v) => set("employeeMode", v)}
          onValue={(v) => set("employeeValue", v)}
          valueError={fieldError(update.error, "pf.employee.value") ?? undefined}
        />
        <ContributionFields
          title={t("payPfCompany")}
          mode={draft.companyMode}
          value={draft.companyValue}
          onMode={(v) => set("companyMode", v)}
          onValue={(v) => set("companyValue", v)}
          valueError={fieldError(update.error, "pf.company.value") ?? undefined}
        />
        <div className="form-grid">
          <TextField
            label={t("payPfEligible")}
            hint={t("payPfEligibleHint")}
            inputMode="numeric"
            value={draft.eligible}
            onChange={(e) => set("eligible", e.target.value)}
            error={fieldError(update.error, "pf.eligible_months")}
          />
        </div>
        <fieldset className="stat-fieldset">
          <legend>{t("payPfVesting")}</legend>
          <p className="pay-hint">{t("payPfVestingHelp")}</p>
          {draft.vesting.map((step, n) => (
            <div className="form-grid stat-row" key={n}>
              <TextField
                label={t("payPfVestYears")}
                inputMode="numeric"
                value={step.years}
                onChange={(e) =>
                  set(
                    "vesting",
                    draft.vesting.map((v, i) => (i === n ? { ...v, years: e.target.value } : v)),
                  )
                }
                error={fieldError(update.error, `vesting.${n}.years`)}
              />
              <TextField
                label={t("payPfVestPercent")}
                inputMode="decimal"
                value={step.percent}
                onChange={(e) =>
                  set(
                    "vesting",
                    draft.vesting.map((v, i) => (i === n ? { ...v, percent: e.target.value } : v)),
                  )
                }
                error={fieldError(update.error, `vesting.${n}.percent`)}
              />
              <div className="stat-row-action">
                <IconButton
                  icon={Trash2}
                  label={t("payPfRemoveStep", { n: n + 1 })}
                  onClick={() =>
                    set(
                      "vesting",
                      draft.vesting.filter((_, i) => i !== n),
                    )
                  }
                />
              </div>
            </div>
          ))}
          <Button
            icon={Plus}
            onClick={() => set("vesting", [...draft.vesting, { years: "", percent: "" }])}
          >
            {t("payPfAddStep")}
          </Button>
        </fieldset>
        <ErrorBanner error={update.error} />
        <p className="pay-hint">{t("payOtRecalc")}</p>
        <div className="pay-actions">
          <Button type="submit" busy={update.isPending} disabled={!dirty}>
            {t("payStatSave")}
          </Button>
        </div>
      </form>
    </SectionCard>
  );
}

// --- gratuity -----------------------------------------------------------------------------------

export function GratuityPanel() {
  return (
    <StatutoryGate>
      {(settings) => <GratuityForm key={JSON.stringify(settings.gratuity)} settings={settings} />}
    </StatutoryGate>
  );
}

type GratuityRow = {
  employee: { id: string; employee_code: string; full_name: string };
  gratuity: GratuityInfo;
};

function GratuityForm({ settings }: { settings: StatutorySettings }) {
  const update = useStatutoryUpdate(t("payStatSaved"));
  const currency = useCurrency();
  const g = settings.gratuity;
  const [enabled, setEnabled] = useState(g.enabled);
  const [months, setMonths] = useState(g.months_per_year);
  const [minYears, setMinYears] = useState(String(g.min_years));
  const [q, setQ] = useState("");
  const dirty =
    enabled !== g.enabled || months !== g.months_per_year || minYears !== String(g.min_years);
  const report = useQuery({
    enabled: g.enabled,
    queryKey: ["payroll", "gratuity", q],
    queryFn: () =>
      call(payrollGratuityReport({ query: { q: q || undefined } })).then((page) =>
        as<{ results: GratuityRow[] }>(page),
      ),
    retry: false,
  });
  return (
    <div className="stack">
      <SectionCard title={t("payGratuityTitle")} description={t("payGratuityDescription")}>
        <form
          className="stack"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            update.mutate({
              gratuity: {
                enabled,
                months_per_year: months.trim(),
                min_years: minYears.trim(),
              },
            });
          }}
        >
          <Notice>{t("payStatToConfirm")}</Notice>
          <Switch
            label={t("payGratuitySwitch")}
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <div className="form-grid">
            <TextField
              label={t("payGratuityMonths")}
              inputMode="decimal"
              value={months}
              onChange={(e) => setMonths(e.target.value)}
              error={fieldError(update.error, "gratuity.months_per_year")}
            />
            <TextField
              label={t("payGratuityMin")}
              inputMode="numeric"
              value={minYears}
              onChange={(e) => setMinYears(e.target.value)}
              error={fieldError(update.error, "gratuity.min_years")}
            />
          </div>
          <ErrorBanner error={update.error} />
          <div className="pay-actions">
            <Button type="submit" busy={update.isPending} disabled={!dirty}>
              {t("payStatSave")}
            </Button>
          </div>
        </form>
      </SectionCard>
      {g.enabled ? (
        <SectionCard title={t("payGratuityReport")} flush>
          <div className="toolbar">
            <SearchField
              label={t("search")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("search")}
            />
          </div>
          {report.isPending ? (
            <Loading />
          ) : report.isError ? (
            <ErrorBanner error={report.error} />
          ) : (report.data?.results ?? []).length === 0 ? (
            <EmptyState icon={Landmark} title={t("payGratuityNone")} />
          ) : (
            <TableWrap label={t("payGratuityReport")}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">{t("payEmployee")}</th>
                    <th scope="col">{t("payGratuityYears")}</th>
                    <th scope="col">{t("payGratuityEntitled")}</th>
                    <th scope="col" className="cell-num">
                      {t("payGratuityAccrued")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(report.data?.results ?? []).map((row) => (
                    <tr key={row.employee.id}>
                      <td>
                        {row.employee.full_name}{" "}
                        <span className="muted">{row.employee.employee_code}</span>
                      </td>
                      <td>
                        {row.gratuity.service_years === null
                          ? t("payGratuityNoDate")
                          : row.gratuity.service_years}
                      </td>
                      <td>
                        {row.gratuity.entitled
                          ? t("payStatOn")
                          : row.gratuity.eligible_on
                            ? t("payGratuityEligibleOn", {
                                date: formatDate(row.gratuity.eligible_on),
                              })
                            : t("payGratuityNotEntitled")}
                      </td>
                      <td className="cell-num">{formatMoney(row.gratuity.amount, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </SectionCard>
      ) : null}
    </div>
  );
}

// --- bonuses ------------------------------------------------------------------------------------

type BonusDraft = {
  id: string | null;
  name: string;
  calculation: string;
  value: string;
  eligible: string;
  pro_rata: boolean;
  taxable: boolean;
  is_active: boolean;
};

const EMPTY_BONUS: BonusDraft = {
  id: null,
  name: "",
  calculation: "percent_of_basic",
  value: "",
  eligible: "0",
  pro_rata: true,
  taxable: false,
  is_active: true,
};

export function bonusAmountText(b: BonusType, currency: string): string {
  if (b.calculation === "fixed") return formatMoney(b.value, currency);
  return t(b.calculation === "percent_of_basic" ? "payBonusPercentBasic" : "payBonusPercentGross", {
    value: String(Number(b.value)),
  });
}

function BonusForm({ initial, onClose }: { initial: BonusDraft; onClose: () => void }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(initial);
  const save = useMutation({
    mutationFn: (d: BonusDraft) => {
      const body = {
        name: d.name.trim(),
        calculation: d.calculation,
        value: d.value.trim(),
        eligible_after_months: d.eligible.trim() === "" ? 0 : Number(d.eligible.trim()),
        pro_rata: d.pro_rata,
        taxable: d.taxable,
        is_active: d.is_active,
      };
      return d.id
        ? call(payrollBonusTypesUpdate({ path: { bonus_id: d.id }, body: body as never }))
        : call(payrollBonusTypesCreate({ body: body as never }));
    },
    onSuccess: () => {
      toast(t("payBonusSaved"));
      void queryClient.invalidateQueries({ queryKey: refreshKey });
      onClose();
    },
  });
  const set = <K extends keyof BonusDraft>(key: K, value: BonusDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  return (
    <form
      noValidate
      className="form-stack"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        save.mutate(draft);
      }}
    >
      <ErrorBanner error={save.error} />
      <div className="form-grid">
        <TextField
          label={t("payBonusName")}
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          error={fieldError(save.error, "name")}
        />
        <SelectField
          label={t("payBonusCalc")}
          value={draft.calculation}
          onChange={(e) => set("calculation", e.target.value)}
          options={[
            { value: "percent_of_basic", label: t("payBonusCalcBasic") },
            { value: "percent_of_gross", label: t("payBonusCalcGross") },
            { value: "fixed", label: t("payBonusCalcFixed") },
          ]}
          error={fieldError(save.error, "calculation")}
        />
        <TextField
          label={t("payBonusValue")}
          inputMode="decimal"
          value={draft.value}
          onChange={(e) => set("value", e.target.value)}
          error={fieldError(save.error, "value")}
        />
        <TextField
          label={t("payBonusAfter")}
          inputMode="numeric"
          value={draft.eligible}
          onChange={(e) => set("eligible", e.target.value)}
          error={fieldError(save.error, "eligible_after_months")}
        />
      </div>
      <div className="check-stack">
        <Checkbox
          label={t("payBonusProRata")}
          checked={draft.pro_rata}
          onChange={(e) => set("pro_rata", e.target.checked)}
        />
        <Checkbox
          label={t("payBonusTaxable")}
          checked={draft.taxable}
          onChange={(e) => set("taxable", e.target.checked)}
        />
        <Checkbox
          label={t("payBonusActive")}
          checked={draft.is_active}
          onChange={(e) => set("is_active", e.target.checked)}
        />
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

export function BonusPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const bonuses = useBonusTypes(true);
  const [editing, setEditing] = useState<BonusDraft | null>(null);
  const [removing, setRemoving] = useState<BonusType | null>(null);
  const remove = useMutation({
    mutationFn: (b: BonusType) => call(payrollBonusTypesDelete({ path: { bonus_id: b.id } })),
    onSuccess: () => {
      toast(t("payBonusDeleted"));
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: refreshKey });
    },
  });
  return (
    <SectionCard
      title={t("payBonusTitle")}
      description={t("payBonusDescription")}
      flush
      actions={
        <Button icon={Plus} onClick={() => setEditing(EMPTY_BONUS)}>
          {t("payBonusAdd")}
        </Button>
      }
    >
      {bonuses.isPending ? (
        <Loading />
      ) : bonuses.isError ? (
        <ErrorBanner error={bonuses.error} />
      ) : (bonuses.data ?? []).length === 0 ? (
        <EmptyState icon={Gift} title={t("payBonusEmpty")} body={t("payBonusEmptyBody")} />
      ) : (
        <TableWrap label={t("payBonusTitle")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("payBonusName")}</th>
                <th scope="col">{t("payBonusCalc")}</th>
                <th scope="col">{t("payBonusAfter")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {(bonuses.data ?? []).map((b) => (
                <tr key={b.id}>
                  <td>{b.name}</td>
                  <td>{bonusAmountText(b, currency)}</td>
                  <td>{t("payStatMonths", { n: b.eligible_after_months })}</td>
                  <td>
                    <ActivePill active={b.is_active} />
                  </td>
                  <td className="cell-actions">
                    <IconButton
                      icon={Pencil}
                      label={t("payBonusEditNamed", { name: b.name })}
                      onClick={() =>
                        setEditing({
                          id: b.id,
                          name: b.name,
                          calculation: b.calculation,
                          value: b.value,
                          eligible: String(b.eligible_after_months),
                          pro_rata: b.pro_rata,
                          taxable: b.taxable,
                          is_active: b.is_active,
                        })
                      }
                    />
                    <IconButton
                      icon={Trash2}
                      label={t("payBonusDeleteNamed", { name: b.name })}
                      onClick={() => setRemoving(b)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={editing !== null}
        title={editing?.id ? t("payBonusEdit") : t("payBonusAdd")}
        onClose={() => setEditing(null)}
      >
        {editing ? <BonusForm initial={editing} onClose={() => setEditing(null)} /> : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("payBonusDeleteTitle", { name: removing?.name ?? "" })}
        body={t("payBonusDeleteBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing)}
      />
    </SectionCard>
  );
}
