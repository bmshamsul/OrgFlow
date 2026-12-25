import {
  payrollComponentsCreate,
  payrollComponentsDelete,
  payrollComponentsUpdate,
  payrollStructuresCreate,
  payrollStructuresDelete,
  payrollStructuresUpdate,
} from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Layers, Pencil, Plus, Trash2, WalletCards } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";

import { call } from "../api";
import { ConfirmDialog, Modal } from "../components/Dialog";
import { Tabs } from "../components/Tabs";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  FilterSelect,
  IconButton,
  Loading,
  Page,
  SectionCard,
  SelectField,
  TableWrap,
  TextField,
  fieldError,
} from "../components/ui";
import {
  calculationLabel,
  formatMoney,
  kindLabel,
  useCurrency,
  usePayComponents,
  usePayStructures,
  usePayrollOn,
  type PayComponent,
  type PayStructure,
} from "../payrollData";
import { can } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { AttendanceEffectsPanel } from "./PayrollAttendanceEffects";
import { SettlementSettingsPanel } from "./PayrollSettlementSettings";
import { OvertimePanel } from "./PayrollOvertime";
import { BonusPanel, GratuityPanel, PfPanel, TaxPanel } from "./PayrollStatutory";
import { BanksPanel, LayoutsPanel } from "./PayrollPaymentSetup";
import { NotFound } from "./Status";

const CALCULATIONS = [
  "fixed",
  "percent_of_basic",
  "per_day",
  "per_unpaid_day",
  "per_absent_day",
  "per_overtime_hour",
] as const;

// --- components ----------------------------------------------------------------------------------

type ComponentForm = {
  id: string | null;
  code: string;
  name: string;
  kind: string;
  calculation: string;
  default_amount: string;
  default_percent: string;
  taxable: boolean;
  is_active: boolean;
};

const blankComponent: ComponentForm = {
  id: null,
  code: "",
  name: "",
  kind: "earning",
  calculation: "fixed",
  default_amount: "",
  default_percent: "",
  // A new pay item starts as not taxable; payroll marks it taxable when it is (PO 2026-12-24).
  taxable: false,
  is_active: true,
};

const fromComponent = (c: PayComponent): ComponentForm => ({
  id: c.id,
  code: c.code,
  name: c.name,
  kind: c.kind,
  calculation: c.calculation,
  default_amount: c.default_amount ?? "",
  default_percent: c.default_percent ?? "",
  taxable: c.taxable,
  is_active: c.is_active,
});

function ComponentsPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const components = usePayComponents(true);
  const [form, setForm] = useState<ComponentForm | null>(null);
  const [removing, setRemoving] = useState<PayComponent | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const save = useMutation({
    mutationFn: (f: ComponentForm) => {
      const percent = f.calculation === "percent_of_basic";
      const body = {
        code: f.code.trim(),
        name: f.name.trim(),
        kind: f.kind,
        calculation: f.calculation,
        default_amount: percent ? null : f.default_amount.trim() || null,
        default_percent: percent ? f.default_percent.trim() || null : null,
        taxable: f.taxable,
        ...(f.id ? { is_active: f.is_active } : {}),
      };
      return call(
        f.id
          ? payrollComponentsUpdate({ path: { component_id: f.id }, body })
          : payrollComponentsCreate({ body }),
      );
    },
    onSuccess: () => {
      toast(form?.id ? t("payComponentSaved") : t("payComponentAdded"));
      setForm(null);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(payrollComponentsDelete({ path: { component_id: id } })),
    onSuccess: () => {
      toast(t("payComponentDeleted"));
      setRemoving(null);
      void refresh();
    },
  });
  const rows = components.data ?? [];
  const set = <K extends keyof ComponentForm>(key: K, value: ComponentForm[K]) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));
  const percent = form?.calculation === "percent_of_basic";
  return (
    <SectionCard
      title={t("payComponents")}
      description={t("payComponentsDescription")}
      flush
      actions={
        <Button
          kind="primary"
          icon={Plus}
          onClick={() => {
            save.reset();
            setForm(blankComponent);
          }}
        >
          {t("payAddComponent")}
        </Button>
      }
    >
      <ErrorBanner error={components.error} />
      {components.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={WalletCards}
          title={t("payNoComponents")}
          body={t("payNoComponentsBody")}
        />
      ) : (
        <TableWrap label={t("payComponents")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("name")}</th>
                <th scope="col">{t("code")}</th>
                <th scope="col">{t("payKind")}</th>
                <th scope="col">{t("payCalculation")}</th>
                <th scope="col" className="cell-num">
                  {t("payDefault")}
                </th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>{c.code}</td>
                  <td>{kindLabel(c.kind)}</td>
                  <td>{calculationLabel(c.calculation)}</td>
                  <td className="cell-num">
                    {c.default_percent !== null
                      ? `${Number(c.default_percent)}%`
                      : c.default_amount !== null
                        ? formatMoney(c.default_amount, currency)
                        : "—"}
                  </td>
                  <td>
                    <ActivePill active={c.is_active} />
                  </td>
                  <td className="cell-end">
                    <IconButton
                      icon={Pencil}
                      label={t("payEditNamed", { name: c.name })}
                      onClick={() => {
                        save.reset();
                        setForm(fromComponent(c));
                      }}
                    />
                    <IconButton
                      icon={Trash2}
                      label={t("payDeleteNamed", { name: c.name })}
                      onClick={() => {
                        remove.reset();
                        setRemoving(c);
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={form !== null}
        wide
        title={form?.id ? t("payEditComponent") : t("payAddComponent")}
        onClose={() => setForm(null)}
      >
        {form ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              save.mutate(form);
            }}
          >
            <ErrorBanner error={save.error} />
            <div className="form-grid">
              <TextField
                label={t("name")}
                value={form.name}
                maxLength={100}
                onChange={(event) => set("name", event.target.value)}
                error={fieldError(save.error, "name")}
              />
              <TextField
                label={t("code")}
                value={form.code}
                maxLength={20}
                hint={t("payCodeHint")}
                onChange={(event) => set("code", event.target.value)}
                error={fieldError(save.error, "code")}
              />
              <SelectField
                label={t("payKind")}
                value={form.kind}
                onChange={(event) => set("kind", event.target.value)}
                options={[
                  { value: "earning", label: kindLabel("earning") },
                  { value: "deduction", label: kindLabel("deduction") },
                ]}
                error={fieldError(save.error, "kind")}
              />
              <SelectField
                label={t("payCalculation")}
                value={form.calculation}
                onChange={(event) => set("calculation", event.target.value)}
                options={CALCULATIONS.map((c) => ({ value: c, label: calculationLabel(c) }))}
                error={fieldError(save.error, "calculation")}
              />
              {percent ? (
                <TextField
                  label={t("payDefaultPercent")}
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={form.default_percent}
                  hint={t("payDefaultHint")}
                  onChange={(event) => set("default_percent", event.target.value)}
                  error={fieldError(save.error, "default_percent")}
                />
              ) : (
                <TextField
                  label={t("payDefaultAmount")}
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.default_amount}
                  hint={t("payDefaultHint")}
                  onChange={(event) => set("default_amount", event.target.value)}
                  error={fieldError(save.error, "default_amount")}
                />
              )}
            </div>
            <div className="check-stack">
              <Checkbox
                label={t("payTaxable")}
                checked={form.taxable}
                onChange={(event) => set("taxable", event.target.checked)}
              />
              {form.id ? (
                <Checkbox
                  label={t("payComponentInUse")}
                  checked={form.is_active}
                  onChange={(event) => set("is_active", event.target.checked)}
                />
              ) : null}
            </div>
            <div className="dialog-actions">
              <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={save.isPending}>
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("payDeleteComponentTitle", { name: removing?.name ?? "" })}
        body={t("payDeleteComponentBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}

// --- structures ----------------------------------------------------------------------------------

type LineForm = { component_id: string; value: string };
type StructureForm = {
  id: string | null;
  name: string;
  description: string;
  is_active: boolean;
  lines: LineForm[];
};

const blankStructure: StructureForm = {
  id: null,
  name: "",
  description: "",
  is_active: true,
  lines: [],
};

const fromStructure = (s: PayStructure): StructureForm => ({
  id: s.id,
  name: s.name,
  description: s.description,
  is_active: s.is_active,
  lines: s.lines.map((line) => ({
    component_id: line.component.id,
    value:
      line.component.calculation === "percent_of_basic"
        ? (line.percent ?? "")
        : (line.amount ?? ""),
  })),
});

function StructuresPanel() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const structures = usePayStructures(true);
  const components = usePayComponents(true);
  const [form, setForm] = useState<StructureForm | null>(null);
  const [removing, setRemoving] = useState<PayStructure | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["payroll"] });
  const byId = new Map((components.data ?? []).map((c) => [c.id, c]));
  const save = useMutation({
    mutationFn: (f: StructureForm) => {
      const body = {
        name: f.name.trim(),
        description: f.description.trim(),
        ...(f.id ? { is_active: f.is_active } : {}),
        lines: f.lines.map((line) => {
          const percent = byId.get(line.component_id)?.calculation === "percent_of_basic";
          const value = line.value.trim() || null;
          return {
            component_id: line.component_id,
            amount: percent ? null : value,
            percent: percent ? value : null,
          };
        }),
      };
      return call(
        f.id
          ? payrollStructuresUpdate({ path: { structure_id: f.id }, body })
          : payrollStructuresCreate({ body }),
      );
    },
    onSuccess: () => {
      toast(form?.id ? t("payStructureSaved") : t("payStructureAdded"));
      setForm(null);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(payrollStructuresDelete({ path: { structure_id: id } })),
    onSuccess: () => {
      toast(t("payStructureDeleted"));
      setRemoving(null);
      void refresh();
    },
  });
  const rows = structures.data ?? [];
  const setLine = (index: number, patch: Partial<LineForm>) =>
    setForm((current) =>
      current
        ? {
            ...current,
            lines: current.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)),
          }
        : current,
    );
  const used = new Set(form?.lines.map((l) => l.component_id));
  const free = (components.data ?? []).filter((c) => c.is_active && !used.has(c.id));
  return (
    <SectionCard
      title={t("payStructures")}
      description={t("payStructuresDescription")}
      flush
      actions={
        <Button
          kind="primary"
          icon={Plus}
          onClick={() => {
            save.reset();
            setForm(blankStructure);
          }}
        >
          {t("payAddStructure")}
        </Button>
      }
    >
      <ErrorBanner error={structures.error} />
      {structures.isPending ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={Layers} title={t("payNoStructures")} body={t("payNoStructuresBody")} />
      ) : (
        <TableWrap label={t("payStructures")}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("name")}</th>
                <th scope="col">{t("payStructureLines")}</th>
                <th scope="col">{t("status")}</th>
                <th scope="col">
                  <span className="sr-only">{t("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td>
                    <strong>{s.name}</strong>
                    {s.description ? <div className="muted">{s.description}</div> : null}
                  </td>
                  <td>
                    {s.lines.length === 0
                      ? "—"
                      : s.lines
                          .map(
                            (line) =>
                              `${line.component.name} ${
                                line.percent !== null
                                  ? `${Number(line.percent)}%`
                                  : line.amount !== null
                                    ? formatMoney(line.amount, currency)
                                    : t("payUsesDefault")
                              }`,
                          )
                          .join(", ")}
                  </td>
                  <td>
                    <ActivePill active={s.is_active} />
                  </td>
                  <td className="cell-end">
                    <IconButton
                      icon={Pencil}
                      label={t("payEditNamed", { name: s.name })}
                      onClick={() => {
                        save.reset();
                        setForm(fromStructure(s));
                      }}
                    />
                    <IconButton
                      icon={Trash2}
                      label={t("payDeleteNamed", { name: s.name })}
                      onClick={() => {
                        remove.reset();
                        setRemoving(s);
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <Modal
        open={form !== null}
        wide
        title={form?.id ? t("payEditStructure") : t("payAddStructure")}
        onClose={() => setForm(null)}
      >
        {form ? (
          <form
            noValidate
            className="form-stack"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              save.mutate(form);
            }}
          >
            <ErrorBanner error={save.error} />
            <div className="form-grid">
              <TextField
                label={t("name")}
                value={form.name}
                maxLength={100}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                error={fieldError(save.error, "name")}
              />
              <TextField
                label={t("payDescription")}
                value={form.description}
                maxLength={300}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                error={fieldError(save.error, "description")}
              />
            </div>
            {form.id ? (
              <Checkbox
                label={t("payStructureInUse")}
                checked={form.is_active}
                onChange={(event) => setForm({ ...form, is_active: event.target.checked })}
              />
            ) : null}
            <p className="pay-hint">{t("payBasicBuiltIn")}</p>
            {form.lines.length > 0 ? (
              <TableWrap label={t("payStructureLines")}>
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
                    {form.lines.map((line, index) => {
                      const component = byId.get(line.component_id);
                      const percent = component?.calculation === "percent_of_basic";
                      const placeholder = percent
                        ? component?.default_percent
                        : component?.default_amount;
                      return (
                        <tr key={line.component_id}>
                          <td>
                            <FilterSelect
                              label={t("payComponentOfLine", { n: index + 1 })}
                              value={line.component_id}
                              onChange={(event) =>
                                setLine(index, { component_id: event.target.value, value: "" })
                              }
                              options={[
                                ...(component
                                  ? [{ value: component.id, label: component.name }]
                                  : []),
                                ...free.map((c) => ({ value: c.id, label: c.name })),
                              ]}
                            />
                            <div className="muted">
                              {component
                                ? `${kindLabel(component.kind)}, ${calculationLabel(component.calculation)}`
                                : ""}
                            </div>
                          </td>
                          <td>
                            <TextField
                              label={
                                percent
                                  ? t("payPercentOfLine", { n: index + 1 })
                                  : t("payAmountOfLine", { n: index + 1 })
                              }
                              className="pay-bare-label"
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.value}
                              placeholder={placeholder ?? ""}
                              onChange={(event) => setLine(index, { value: event.target.value })}
                              error={
                                fieldError(save.error, `lines.${index}.amount`) ??
                                fieldError(save.error, `lines.${index}.percent`)
                              }
                            />
                          </td>
                          <td className="cell-end">
                            <IconButton
                              icon={Trash2}
                              label={t("payRemoveLine", { n: index + 1 })}
                              onClick={() =>
                                setForm({
                                  ...form,
                                  lines: form.lines.filter((_, i) => i !== index),
                                })
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
            ) : (
              <p className="muted">{t("payNoLines")}</p>
            )}
            <div>
              <Button
                icon={Plus}
                disabled={free.length === 0}
                onClick={() => {
                  const next = free[0];
                  if (next)
                    setForm({
                      ...form,
                      lines: [...form.lines, { component_id: next.id, value: "" }],
                    });
                }}
              >
                {t("payAddLine")}
              </Button>
              {free.length === 0 && (components.data ?? []).length === 0 ? (
                <span className="muted pay-inline-note"> {t("payAddComponentsFirst")}</span>
              ) : null}
            </div>
            <div className="dialog-actions">
              <Button onClick={() => setForm(null)}>{t("cancel")}</Button>
              <Button kind="primary" type="submit" busy={save.isPending}>
                {t("save")}
              </Button>
            </div>
          </form>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={removing !== null}
        danger
        title={t("payDeleteStructureTitle", { name: removing?.name ?? "" })}
        body={t("payDeleteStructureBody")}
        confirmLabel={t("delete")}
        busy={remove.isPending}
        error={<ErrorBanner error={remove.error} />}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
      />
    </SectionCard>
  );
}

// --- page ----------------------------------------------------------------------------------------

export function PayrollSettings() {
  const { me } = useSession();
  const on = usePayrollOn("structures");
  const [params, setParams] = useSearchParams();
  const mayComponents = can(me, "payroll.component.manage");
  const mayStructures = can(me, "payroll.structure.manage");
  if (!on || (!mayComponents && !mayStructures)) return <NotFound />;
  const tabs = [
    ...(mayComponents
      ? [{ key: "components", label: t("payComponents"), panel: <ComponentsPanel /> }]
      : []),
    ...(mayComponents
      ? [{ key: "overtime", label: t("payOvertime"), panel: <OvertimePanel /> }]
      : []),
    ...(mayComponents
      ? [
          { key: "tax", label: t("payTabTax"), panel: <TaxPanel /> },
          { key: "pf", label: t("payTabPf"), panel: <PfPanel /> },
          { key: "gratuity", label: t("payTabGratuity"), panel: <GratuityPanel /> },
          { key: "bonuses", label: t("payTabBonuses"), panel: <BonusPanel /> },
          {
            key: "attendance-effects",
            label: t("payTabAttendance"),
            panel: <AttendanceEffectsPanel />,
          },
          {
            key: "final-settlement",
            label: t("stlTabSettings"),
            panel: <SettlementSettingsPanel />,
          },
        ]
      : []),
    ...(mayComponents
      ? [
          { key: "banks", label: t("pfTabBanks"), panel: <BanksPanel /> },
          { key: "payment-files", label: t("pfTabLayouts"), panel: <LayoutsPanel /> },
        ]
      : []),
    ...(mayStructures
      ? [{ key: "structures", label: t("payStructures"), panel: <StructuresPanel /> }]
      : []),
  ];
  return (
    <Page title={t("paySettingsTitle")} description={t("paySettingsDescription")}>
      <Tabs
        label={t("paySettingsTitle")}
        tabs={tabs}
        active={params.get("tab") ?? "components"}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
      />
    </Page>
  );
}
