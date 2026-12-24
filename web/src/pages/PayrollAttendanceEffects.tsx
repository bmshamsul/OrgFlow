import { payrollAttendanceEffectsUpdate } from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { useToast } from "../components/Toast";
import {
  Button,
  ErrorBanner,
  Loading,
  Notice,
  SectionCard,
  SelectField,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import {
  attendanceExample,
  formatMoney,
  useAttendanceEffects,
  useCurrency,
  type AttendanceEffects,
} from "../payrollData";
import { t } from "../strings";

type Draft = {
  basis: AttendanceEffects["day"]["basis"];
  divisor: AttendanceEffects["day"]["divisor"];
  fixedDays: string;
  method: AttendanceEffects["late"]["method"];
  free: string;
  everyN: string;
  leftover: AttendanceEffects["late"]["leftover"];
  leaveType: string;
  amount: string;
  half: boolean;
  absence: boolean;
  pf: boolean;
  gratuity: boolean;
};

function draftOf(a: AttendanceEffects): Draft {
  return {
    basis: a.day.basis,
    divisor: a.day.divisor,
    fixedDays: String(a.day.fixed_days),
    method: a.late.method,
    free: String(a.late.free),
    everyN: String(a.late.every_n),
    leftover: a.late.leftover,
    leaveType: a.late.leave_type_id ?? "",
    amount: a.late.amount,
    half: a.half_day.enabled,
    absence: a.absence.enabled,
    pf: a.pf_after_deductions,
    gratuity: a.gratuity_reduces,
  };
}

function bodyOf(d: Draft) {
  return {
    day: { basis: d.basis, divisor: d.divisor, fixed_days: d.fixedDays.trim() },
    late: {
      method: d.method,
      free: d.free.trim(),
      every_n: d.everyN.trim(),
      leftover: d.leftover,
      amount: d.amount.trim(),
      ...(d.method === "leave_first" ? { leave_type_id: d.leaveType || null } : {}),
    },
    half_day: { enabled: d.half },
    absence: { enabled: d.absence },
    pf_after_deductions: d.pf,
    gratuity_reduces: d.gratuity,
  };
}

/** Payroll settings, Attendance effects tab: what lateness, half days and absence cost in pay. */
export function AttendanceEffectsPanel() {
  const settings = useAttendanceEffects();
  if (settings.isPending) return <Loading />;
  if (settings.isError || !settings.data) return <ErrorBanner error={settings.error} />;
  return <EffectsForm key={JSON.stringify(settings.data)} settings={settings.data} />;
}

function EffectsForm({ settings }: { settings: AttendanceEffects }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const currency = useCurrency();
  const [draft, setDraft] = useState<Draft>(draftOf(settings));
  const [salary, setSalary] = useState("30000");
  const [lates, setLates] = useState("4");
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const save = useMutation({
    mutationFn: (d: Draft) => call(payrollAttendanceEffectsUpdate({ body: bodyOf(d) as never })),
    onSuccess: () => {
      toast(t("payAttSaved"));
      void queryClient.invalidateQueries({ queryKey: ["payroll"] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate(draft);
  };
  const dirty = JSON.stringify(draft) !== JSON.stringify(draftOf(settings));
  const shape: AttendanceEffects = {
    ...settings,
    day: {
      basis: draft.basis,
      divisor: draft.divisor,
      fixed_days: Number(draft.fixedDays) || 0,
    },
    late: {
      method: draft.method,
      free: Number(draft.free) || 0,
      every_n: Math.max(Number(draft.everyN) || 3, 1),
      leftover: draft.leftover,
      leave_type_id: draft.leaveType || null,
      amount: draft.amount || "0",
    },
  };
  const count = /^\d{1,4}$/.test(lates.trim()) ? Number(lates) : 0;
  const result = attendanceExample(shape, salary, count);
  const lines: string[] = [];
  if (result) {
    lines.push(
      t("payAttExampleDay", {
        salary: formatMoney(salary, currency),
        days: String(result.days),
        day: formatMoney(result.day.replace(/,/g, ""), currency),
      }),
    );
    if ((draft.method === "every_n" || draft.method === "leave_first") && result.late !== null) {
      lines.push(
        t("payAttExampleEvery", {
          lates: String(count),
          n: String(shape.late.every_n),
          amount: formatMoney(result.late.replace(/,/g, ""), currency),
          carried:
            result.carried > 0 ? t("payAttExampleCarried", { n: String(result.carried) }) : "",
        }),
      );
    } else if (draft.method === "per_late" && result.late !== null) {
      lines.push(
        t("payAttExamplePer", {
          lates: String(count),
          amount: formatMoney(result.late_amount.replace(/,/g, ""), currency),
          free: String(shape.late.free),
          total: formatMoney(result.late.replace(/,/g, ""), currency),
        }),
      );
    } else {
      lines.push(t("payAttExampleNone"));
    }
  }
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <SectionCard title={t("payAttTitle")} description={t("payAttDescription")}>
        <div className="stack">
          <h3>{t("payAttDayTitle")}</h3>
          <p className="muted">{t("payAttDayHelp")}</p>
          <div className="form-grid">
            <SelectField
              label={t("payAttBasis")}
              value={draft.basis}
              onChange={(e) => set("basis", e.target.value as Draft["basis"])}
              options={[
                { value: "basic", label: t("payAttBasisBasic") },
                { value: "gross", label: t("payAttBasisGross") },
              ]}
            />
            <SelectField
              label={t("payAttDivisor")}
              value={draft.divisor}
              onChange={(e) => set("divisor", e.target.value as Draft["divisor"])}
              options={[
                { value: "calendar", label: t("payAttDivCalendar") },
                { value: "working", label: t("payAttDivWorking") },
                { value: "fixed", label: t("payAttDivFixed") },
              ]}
            />
            {draft.divisor === "fixed" && (
              <TextField
                label={t("payAttFixedDays")}
                inputMode="numeric"
                value={draft.fixedDays}
                onChange={(e) => set("fixedDays", e.target.value)}
                error={fieldError(save.error, "day.fixed_days")}
              />
            )}
          </div>
        </div>
      </SectionCard>
      <SectionCard title={t("payAttLateTitle")}>
        <div className="stack">
          <SelectField
            label={t("payAttLateMethod")}
            value={draft.method}
            onChange={(e) => set("method", e.target.value as Draft["method"])}
            options={[
              { value: "off", label: t("payAttLateOff") },
              { value: "every_n", label: t("payAttLateEvery") },
              { value: "per_late", label: t("payAttLatePer") },
              ...(settings.from_leave.available || draft.method === "leave_first"
                ? [{ value: "leave_first", label: t("payAttLateLeaveFirst") }]
                : []),
            ]}
          />
          {draft.method !== "off" && (
            <div className="form-grid">
              <TextField
                label={t("payAttLateFree")}
                hint={t("payAttLateFreeHelp")}
                inputMode="numeric"
                value={draft.free}
                onChange={(e) => set("free", e.target.value)}
                error={fieldError(save.error, "late.free")}
              />
              {(draft.method === "every_n" || draft.method === "leave_first") && (
                <>
                  <TextField
                    label={t("payAttLateEveryN")}
                    inputMode="numeric"
                    value={draft.everyN}
                    onChange={(e) => set("everyN", e.target.value)}
                    error={fieldError(save.error, "late.every_n")}
                  />
                  {draft.method === "leave_first" && (
                    <>
                      <SelectField
                        label={t("payAttLeaveType")}
                        value={draft.leaveType}
                        onChange={(e) => set("leaveType", e.target.value)}
                        error={fieldError(save.error, "late.leave_type_id")}
                        options={[
                          { value: "", label: t("payAttLeaveTypeChoose") },
                          ...settings.from_leave.leave_types.map((x) => ({
                            value: x.id,
                            label: x.name,
                          })),
                        ]}
                      />
                      <p className="muted">{t("payAttLeaveTypeHelp")}</p>
                    </>
                  )}
                  <SelectField
                    label={t("payAttLateLeftover")}
                    value={draft.leftover}
                    onChange={(e) => set("leftover", e.target.value as Draft["leftover"])}
                    options={[
                      { value: "carry", label: t("payAttLeftCarry") },
                      { value: "drop", label: t("payAttLeftDrop") },
                    ]}
                  />
                </>
              )}
              {draft.method === "per_late" && (
                <TextField
                  label={t("payAttLateAmount")}
                  inputMode="decimal"
                  value={draft.amount}
                  onChange={(e) => set("amount", e.target.value)}
                  error={fieldError(save.error, "late.amount")}
                />
              )}
            </div>
          )}
          <h3>{t("payAttFromLeaveTitle")}</h3>
          <Notice>
            {settings.from_leave.available ? t("payAttFromLeaveOn") : t("payAttFromLeave")}
          </Notice>
        </div>
      </SectionCard>
      <SectionCard title={t("payAttHalfTitle")}>
        <Switch
          label={t("payAttHalfSwitch")}
          checked={draft.half}
          onChange={(e) => set("half", e.target.checked)}
        />
      </SectionCard>
      <SectionCard title={t("payAttAbsenceTitle")} description={t("payAttAbsenceHelp")}>
        <Switch
          label={t("payAttAbsenceSwitch")}
          checked={draft.absence}
          onChange={(e) => set("absence", e.target.checked)}
        />
      </SectionCard>
      <SectionCard title={t("payAttPfTitle")}>
        <div className="stack">
          <Switch
            label={t("payAttPfSwitch")}
            checked={draft.pf}
            onChange={(e) => set("pf", e.target.checked)}
          />
          <Switch
            label={t("payAttGratuitySwitch")}
            checked={draft.gratuity}
            onChange={(e) => set("gratuity", e.target.checked)}
          />
        </div>
      </SectionCard>
      <SectionCard title={t("payAttExampleTitle")}>
        <div className="form-grid">
          <TextField
            label={t("payAttExampleSalary")}
            inputMode="decimal"
            value={salary}
            onChange={(e) => setSalary(e.target.value)}
          />
          <TextField
            label={t("payAttExampleLates")}
            inputMode="numeric"
            value={lates}
            onChange={(e) => setLates(e.target.value)}
          />
        </div>
        <p data-testid="att-example" aria-live="polite">
          {lines.join(" ")}
        </p>
      </SectionCard>
      <ErrorBanner error={save.error} />
      <div className="pay-actions">
        <Button type="submit" busy={save.isPending} disabled={!dirty}>
          {t("payAttSave")}
        </Button>
      </div>
    </form>
  );
}
