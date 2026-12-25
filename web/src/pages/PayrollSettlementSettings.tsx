/** Payroll settings, Final settlement tab: the company's rules for what a leaving employee is paid
 * or owes. Every value is a suggestion until HR confirms it (delivery B). */
import { payrollSettlementSettingsUpdate } from "@orgflow/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  Chip,
  ErrorBanner,
  Loading,
  Notice,
  SectionCard,
  SelectField,
  Switch,
  TextField,
  fieldError,
} from "../components/ui";
import { TextArea } from "../components/LeaveBits";
import { useSettlementSettings, type SettlementSettings } from "../offboardingData";
import { t } from "../strings";

type Draft = {
  leaveTypes: string[];
  cap: string;
  basis: "basic" | "gross";
  leaveTaxable: boolean;
  gratuityTypes: string[];
  gratuityTaxable: boolean;
  pf: SettlementSettings["pf_mode"];
  noticeDays: string;
  byType: string;
  noticeTypes: string[];
  noticeDeduct: boolean;
  advances: boolean;
  attendance: boolean;
};

const byTypeText = (value: Record<string, number>): string =>
  Object.entries(value)
    .map(([name, days]) => `${name}: ${days}`)
    .join("\n");

function parseByType(text: string): Record<string, number> | null {
  const found: Record<string, number> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^(.+?)\s*:\s*(\d{1,3})$/.exec(line);
    if (!match) return null;
    found[match[1]!.trim()] = Number(match[2]);
  }
  return found;
}

function draftOf(s: SettlementSettings): Draft {
  return {
    leaveTypes: s.leave_type_ids,
    cap: String(s.encash_cap_days),
    basis: s.encash_basis,
    leaveTaxable: s.encash_taxable,
    gratuityTypes: s.gratuity_exit_types,
    gratuityTaxable: s.gratuity_taxable,
    pf: s.pf_mode,
    noticeDays: String(s.notice_days),
    byType: byTypeText(s.notice_days_by_type),
    noticeTypes: s.notice_exit_types,
    noticeDeduct: s.notice_deduct,
    advances: s.advances_deduct,
    attendance: s.apply_attendance_effects,
  };
}

function toggle(list: string[], value: string, on: boolean): string[] {
  return on ? [...list.filter((x) => x !== value), value] : list.filter((x) => x !== value);
}

function ToConfirm({ settings, field }: { settings: SettlementSettings; field: string }) {
  return settings.to_confirm.includes(field) ? (
    <Chip tone="warning">{t("stlToConfirm")}</Chip>
  ) : null;
}

function Form({ settings }: { settings: SettlementSettings }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(draftOf(settings));
  const [problem, setProblem] = useState("");
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const save = useMutation({
    mutationFn: () => {
      const byType = parseByType(draft.byType) ?? {};
      return call(
        payrollSettlementSettingsUpdate({
          body: {
            leave_type_ids: draft.leaveTypes,
            encash_cap_days: Number(draft.cap || 0),
            encash_basis: draft.basis,
            encash_taxable: draft.leaveTaxable,
            gratuity_exit_types: draft.gratuityTypes,
            gratuity_taxable: draft.gratuityTaxable,
            pf_mode: draft.pf,
            notice_days: Number(draft.noticeDays || 0),
            notice_days_by_type: byType,
            notice_exit_types: draft.noticeTypes,
            notice_deduct: draft.noticeDeduct,
            advances_deduct: draft.advances,
            apply_attendance_effects: draft.attendance,
          } as never,
        }),
      );
    },
    onSuccess: () => {
      toast(t("stlSettingsSaved"));
      void queryClient.invalidateQueries({ queryKey: ["payroll", "settlement-settings"] });
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (parseByType(draft.byType) === null) {
      setProblem(t("stlNoticeByType"));
      return;
    }
    setProblem("");
    save.mutate();
  };
  const exits = settings.exit_types;
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Notice>{t("stlSettingsIntro")}</Notice>
      <ErrorBanner error={save.error} />
      <SectionCard
        title={t("stlSecLeave")}
        actions={<ToConfirm settings={settings} field="leave_type_ids" />}
      >
        <div className="stack">
          {settings.leave_available ? (
            <fieldset className="field-group">
              <legend>{t("stlLeaveTypes")}</legend>
              {settings.leave_types.map((type) => (
                <Checkbox
                  key={type.id}
                  label={type.name}
                  checked={draft.leaveTypes.includes(type.id)}
                  onChange={(event) =>
                    set("leaveTypes", toggle(draft.leaveTypes, type.id, event.target.checked))
                  }
                />
              ))}
            </fieldset>
          ) : (
            <p className="muted">{t("stlLeaveNone")}</p>
          )}
          <div className="form-grid">
            <TextField
              label={t("stlLeaveCap")}
              inputMode="numeric"
              value={draft.cap}
              onChange={(event) => set("cap", event.target.value)}
              error={fieldError(save.error, "encash_cap_days")}
            />
            <SelectField
              label={t("stlLeaveBasis")}
              value={draft.basis}
              onChange={(event) => set("basis", event.target.value as Draft["basis"])}
              options={[
                { value: "basic", label: t("stlBasisBasic") },
                { value: "gross", label: t("stlBasisGross") },
              ]}
            />
          </div>
          <Switch
            label={t("stlLeaveTaxable")}
            checked={draft.leaveTaxable}
            onChange={(event) => set("leaveTaxable", event.target.checked)}
          />
        </div>
      </SectionCard>
      <SectionCard
        title={t("stlSecGratuity")}
        actions={<ToConfirm settings={settings} field="gratuity_exit_types" />}
      >
        <div className="stack">
          <fieldset className="field-group">
            <legend>{t("stlGratuityTypes")}</legend>
            {exits.map((type) => (
              <Checkbox
                key={type.key}
                label={type.name}
                checked={draft.gratuityTypes.includes(type.key)}
                onChange={(event) =>
                  set("gratuityTypes", toggle(draft.gratuityTypes, type.key, event.target.checked))
                }
              />
            ))}
          </fieldset>
          <Switch
            label={t("stlGratuityTaxable")}
            checked={draft.gratuityTaxable}
            onChange={(event) => set("gratuityTaxable", event.target.checked)}
          />
        </div>
      </SectionCard>
      <SectionCard
        title={t("stlSecPf")}
        actions={<ToConfirm settings={settings} field="pf_mode" />}
      >
        <SelectField
          label={t("stlPfMode")}
          value={draft.pf}
          onChange={(event) => set("pf", event.target.value as Draft["pf"])}
          options={(["off", "information", "included"] as const).map((v) => ({
            value: v,
            label: t(`stlPf_${v}` as const),
          }))}
        />
      </SectionCard>
      <SectionCard
        title={t("stlSecNotice")}
        actions={<ToConfirm settings={settings} field="notice_days" />}
      >
        <div className="stack">
          <TextField
            label={t("stlNoticeDays")}
            inputMode="numeric"
            value={draft.noticeDays}
            onChange={(event) => set("noticeDays", event.target.value)}
            error={fieldError(save.error, "notice_days")}
          />
          <TextArea
            label={t("stlNoticeByType")}
            rows={3}
            value={draft.byType}
            onChange={(event) => set("byType", event.target.value)}
            error={problem || fieldError(save.error, "notice_days_by_type")}
          />
          <fieldset className="field-group">
            <legend>{t("stlNoticeTypes")}</legend>
            {exits.map((type) => (
              <Checkbox
                key={type.key}
                label={type.name}
                checked={draft.noticeTypes.includes(type.key)}
                onChange={(event) =>
                  set("noticeTypes", toggle(draft.noticeTypes, type.key, event.target.checked))
                }
              />
            ))}
          </fieldset>
          <Switch
            label={t("stlNoticeDeduct")}
            checked={draft.noticeDeduct}
            onChange={(event) => set("noticeDeduct", event.target.checked)}
          />
        </div>
      </SectionCard>
      <SectionCard title={t("stlSecOther")}>
        <div className="stack">
          <Switch
            label={t("stlAdvancesDeduct")}
            checked={draft.advances}
            onChange={(event) => set("advances", event.target.checked)}
          />
          <Switch
            label={t("stlAttendanceEffects")}
            checked={draft.attendance}
            onChange={(event) => set("attendance", event.target.checked)}
          />
        </div>
      </SectionCard>
      <div>
        <Button kind="primary" type="submit" busy={save.isPending}>
          {t("save")}
        </Button>
      </div>
    </form>
  );
}

export function SettlementSettingsPanel() {
  const settings = useSettlementSettings();
  if (settings.isPending) return <Loading />;
  if (settings.isError || !settings.data) return <ErrorBanner error={settings.error} />;
  return <Form key={JSON.stringify(settings.data)} settings={settings.data} />;
}
