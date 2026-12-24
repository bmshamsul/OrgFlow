import {
  jobTitlesList,
  payrollOvertimeRulesCreate,
  payrollOvertimeRulesDelete,
  payrollSettingsUpdate,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, UserCog } from "lucide-react";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import {
  Button,
  EmptyState,
  ErrorBanner,
  IconButton,
  Loading,
  Notice,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import {
  formatMoney,
  ratioRate,
  useCurrency,
  usePaySettings,
  type OvertimeMethod,
  type OvertimeRule,
  type PaySettings,
} from "../payrollData";
import { t } from "../strings";
import { FormProblem, useFormGuard } from "../components/formFocus";

const METHODS: { value: OvertimeMethod; label: string; help: string }[] = [
  { value: "none", label: t("payOtNone"), help: t("payOtNoneHelp") },
  { value: "basic_ratio", label: t("payOtBasic"), help: t("payOtBasicHelp") },
  { value: "fixed", label: t("payOtFixed"), help: t("payOtFixedHelp") },
];
const EXAMPLE_BASIC = "30000";

type Draft = { method: OvertimeMethod; hours: string; multiplier: string; rate: string };

function draftOf(s: PaySettings): Draft {
  return {
    method: s.overtime_method,
    hours: String(s.overtime_hours_per_month),
    multiplier: s.overtime_multiplier,
    rate: s.overtime_rate,
  };
}

/** Payroll settings, Overtime tab: the company method and the rules for some job titles. */
export function OvertimePanel() {
  const settings = usePaySettings();
  if (settings.isPending) return <Loading />;
  if (settings.isError || !settings.data) return <ErrorBanner error={settings.error} />;
  // The form starts from the saved settings and is remounted when they change.
  return <OvertimeForm key={JSON.stringify(settings.data)} settings={settings.data} />;
}

function OvertimeForm({ settings }: { settings: PaySettings }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [draft, setDraft] = useState<Draft>(draftOf(settings));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const save = useMutation({
    mutationFn: (d: Draft) =>
      call(
        payrollSettingsUpdate({
          body: {
            overtime_method: d.method,
            ...(d.method === "basic_ratio"
              ? {
                  overtime_hours_per_month: Number(d.hours.trim()),
                  overtime_multiplier: d.multiplier.trim(),
                }
              : {}),
            ...(d.method === "fixed" ? { overtime_rate: d.rate.trim() } : {}),
          },
        }),
      ),
    onSuccess: () => {
      toast(t("payOtSaved"));
      void refresh();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(draft);
  };
  const rate = ratioRate(EXAMPLE_BASIC, draft.multiplier, draft.hours);
  const example =
    draft.method === "basic_ratio"
      ? rate
        ? t("payOtExample", {
            basic: formatMoney(EXAMPLE_BASIC, currency),
            hours: draft.hours.trim(),
            multiplier: Number(draft.multiplier).toFixed(2),
            rate: formatMoney(rate, currency),
          })
        : null
      : draft.method === "fixed" && /^\d+(\.\d{1,2})?$/.test(draft.rate.trim())
        ? t("payOtExampleFixed", {
            rate: formatMoney(draft.rate.trim(), currency),
            amount: formatMoney((Number(draft.rate) * 10).toFixed(2), currency),
          })
        : null;
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(settings));
  return (
    <div className="stack">
      <SectionCard title={t("payOtTitle")} description={t("payOtDescription")}>
        <form className="stack" onSubmit={submit} noValidate>
          <fieldset className="ot-methods">
            <legend>{t("payOtMethod")}</legend>
            {METHODS.map((m) => (
              <label key={m.value} className="ot-method">
                <input
                  type="radio"
                  name="overtime-method"
                  value={m.value}
                  checked={draft.method === m.value}
                  onChange={() => setDraft({ ...draft, method: m.value })}
                />
                <span>
                  <strong>{m.label}</strong>
                  <span className="muted">{m.help}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {draft.method === "basic_ratio" ? (
            <div className="form-grid">
              <TextField
                label={t("payOtHours")}
                hint={t("payOtHoursHint")}
                inputMode="numeric"
                value={draft.hours}
                onChange={(e) => setDraft({ ...draft, hours: e.target.value })}
                error={fieldError(save.error, "overtime_hours_per_month")}
              />
              <TextField
                label={t("payOtMultiplier")}
                hint={t("payOtMultiplierHint")}
                inputMode="decimal"
                value={draft.multiplier}
                onChange={(e) => setDraft({ ...draft, multiplier: e.target.value })}
                error={fieldError(save.error, "overtime_multiplier")}
              />
            </div>
          ) : null}
          {draft.method === "fixed" ? (
            <div className="form-grid">
              <TextField
                label={t("payOtRate")}
                hint={currency}
                inputMode="decimal"
                value={draft.rate}
                onChange={(e) => setDraft({ ...draft, rate: e.target.value })}
                error={fieldError(save.error, "overtime_rate")}
              />
            </div>
          ) : null}
          {example ? (
            <p className="pay-hint" data-testid="overtime-example">
              {example}
            </p>
          ) : null}
          {save.isError ? <ErrorBanner error={save.error} /> : null}
          <p className="pay-hint">{t("payOtRecalc")}</p>
          <div className="pay-actions">
            <Button type="submit" busy={save.isPending} disabled={!dirty}>
              {t("payOtSave")}
            </Button>
          </div>
        </form>
      </SectionCard>
      <PositionRules
        rules={settings.positions}
        method={settings.overtime_method}
        currency={currency}
        onChanged={refresh}
      />
    </div>
  );
}

function ruleText(rule: OvertimeRule, currency: string): string {
  return rule.rate !== null
    ? t("payOtRuleRate", { rate: formatMoney(rule.rate, currency) })
    : t("payOtRuleMultiplier", { multiplier: Number(rule.multiplier).toFixed(2) });
}

function PositionRules({
  rules,
  method,
  currency,
  onChanged,
}: {
  rules: OvertimeRule[];
  method: OvertimeMethod;
  currency: string;
  onChanged: () => void;
}) {
  const formGuard = useFormGuard();
  const toast = useToast();
  const off = method === "none";
  const titles = useQuery({
    queryKey: ["job-titles"],
    queryFn: () => call(jobTitlesList()),
    staleTime: 0,
    retry: false,
  });
  const [title, setTitle] = useState("");
  const [pays, setPays] = useState<"rate" | "multiplier">("rate");
  const [value, setValue] = useState("");
  const [removing, setRemoving] = useState<OvertimeRule | null>(null);
  const taken = new Set(rules.map((r) => r.job_title.toLowerCase()));
  const options = (titles.data?.results ?? [])
    .filter((name) => !taken.has(name.toLowerCase()))
    .map((name) => ({ value: name, label: name }));
  const add = useMutation({
    mutationFn: () =>
      call(
        payrollOvertimeRulesCreate({
          body: { job_title: title, [pays]: value.trim() },
        }),
      ),
    onSuccess: () => {
      toast(t("payOtRuleAdded"));
      setTitle("");
      setValue("");
      onChanged();
    },
  });
  const remove = useMutation({
    mutationFn: (rule: OvertimeRule) =>
      call(payrollOvertimeRulesDelete({ path: { rule_id: rule.id } })),
    onSuccess: () => {
      toast(t("payOtRuleRemoved"));
      setRemoving(null);
      onChanged();
    },
  });
  return (
    <SectionCard title={t("payOtPositions")} description={t("payOtPositionsHelp")}>
      <div className={off ? "ot-greyed" : undefined} data-testid="overtime-positions">
        {off ? <Notice>{t("payOtGreyed")}</Notice> : null}
        {rules.length === 0 ? (
          <EmptyState icon={UserCog} title={t("payOtNoPositions")} />
        ) : (
          <TableWrap label={t("payOtPositions")}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t("payOtJobTitle")}</th>
                  <th>{t("payOtPays")}</th>
                  <th aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td>{rule.job_title}</td>
                    <td>{ruleText(rule, currency)}</td>
                    <td className="cell-actions">
                      <IconButton
                        icon={Trash2}
                        label={t("payOtRemoveNamed", { name: rule.job_title })}
                        onClick={() => setRemoving(rule)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <form
          className="form-grid ot-add"
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !formGuard.check([
                [!!title, t("needTitle")],
                [!!value.trim(), t("needValue")],
              ])
            )
              return;
            add.mutate();
          }}
          noValidate
        >
          <Combobox
            label={t("payOtJobTitle")}
            options={options}
            value={title}
            onChange={setTitle}
            selected={title ? { value: title, label: title } : null}
            placeholder={t("payOtJobTitlePick")}
            error={fieldError(add.error, "job_title")}
            loading={titles.isPending}
            clearable
            disabled={off}
            // When the list of titles cannot be read, a title can be typed.
            createLabel={titles.isError ? (text) => text : undefined}
            onCreate={titles.isError ? setTitle : undefined}
          />
          <SelectField
            label={t("payOtPays")}
            value={pays}
            disabled={off}
            onChange={(e) => setPays(e.target.value as "rate" | "multiplier")}
            options={[
              { value: "rate", label: t("payOtPaysRate") },
              { value: "multiplier", label: t("payOtPaysMultiplier") },
            ]}
          />
          <TextField
            label={t("payOtValue")}
            inputMode="decimal"
            value={value}
            disabled={off}
            onChange={(e) => setValue(e.target.value)}
            error={fieldError(add.error, pays) ?? fieldError(add.error, "rate")}
          />
          <div className="ot-add-action">
            <FormProblem problem={formGuard.problem} />
            <Button type="submit" icon={Plus} busy={add.isPending} disabled={off}>
              {t("payOtAddRule")}
            </Button>
          </div>
        </form>
        {add.isError && !fieldError(add.error, "job_title") ? (
          <ErrorBanner error={add.error} />
        ) : null}
      </div>
      <ConfirmDialog
        open={removing !== null}
        title={t("payOtRemoveTitle")}
        body={removing ? t("payOtRemoveBody", { name: removing.job_title }) : undefined}
        confirmLabel={t("payRemove")}
        danger
        busy={remove.isPending}
        error={remove.isError ? <ErrorBanner error={remove.error} /> : null}
        onConfirm={() => removing && remove.mutate(removing)}
        onCancel={() => setRemoving(null)}
      />
    </SectionCard>
  );
}
