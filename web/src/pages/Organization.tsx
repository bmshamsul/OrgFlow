import {
  organizationGet,
  organizationUpdate,
  type DirectoryReachEnum,
  type Organization,
} from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { call } from "../api";
import { Combobox, type ComboOption } from "../components/Combobox";
import { PhoneField } from "../components/PhoneField";
import { useToast } from "../components/Toast";
import {
  Button,
  Checkbox,
  SelectField,
  ErrorBanner,
  Loading,
  Page,
  SectionCard,
  TextField,
  fieldError,
} from "../components/ui";
import {
  countryOptions,
  currencyOptions,
  languageOptions,
  timezoneOptions,
  useReferenceData,
} from "../data";
import { can, isOwner } from "../permissions";
import { ME_KEY, useSession } from "../session";
import { t } from "../strings";

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const PROFILE = ["name", "legal_name", "email", "phone", "address", "website"] as const;
const SETTINGS = ["country", "base_currency", "timezone", "language"] as const;
type Form = Record<(typeof PROFILE)[number] | (typeof SETTINGS)[number], string> & {
  weekly_off_days: string[];
  require_two_step: boolean;
  directory_reach: DirectoryReachEnum;
};

const LABELS = {
  name: "name",
  legal_name: "legalName",
  email: "email",
  phone: "phone",
  address: "address",
  website: "website",
  country: "country",
  base_currency: "baseCurrency",
  timezone: "timezone",
  language: "language",
} as const;

/** What each organization field collects, so a browser can offer the saved value (M4). */
const AUTOFILL: Partial<Record<keyof typeof LABELS, string>> = {
  name: "organization",
  legal_name: "organization",
  email: "email",
  address: "street-address",
  website: "url",
};

const PLACEHOLDER = {
  country: "selectCountry",
  base_currency: "selectCurrency",
  timezone: "selectTimezone",
  language: "selectLanguage",
} as const;

function toForm(o: Organization): Form {
  return {
    name: o.name,
    legal_name: o.legal_name,
    email: o.email,
    phone: o.phone,
    address: o.address,
    website: o.website,
    country: o.country,
    base_currency: o.base_currency,
    timezone: o.timezone,
    language: o.language,
    weekly_off_days: o.weekly_off_days,
    require_two_step: o.require_two_step,
    directory_reach: o.directory_reach ?? "company",
  };
}

export function OrganizationPage() {
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const reference = useReferenceData();
  const choices = useMemo<Record<(typeof SETTINGS)[number], ComboOption[]>>(
    () => ({
      country: countryOptions(reference.data),
      base_currency: currencyOptions(reference.data),
      timezone: timezoneOptions(reference.data?.timezones),
      language: languageOptions(reference.data),
    }),
    [reference.data],
  );
  const query = useQuery({ queryKey: ["organization"], queryFn: () => call(organizationGet()) });
  const [edits, setForm] = useState<Form | null>(null);
  const form = edits ?? (query.data ? toForm(query.data) : null);
  const canEdit = can(me, "organization.profile.update");
  const canSettings = can(me, "organization.settings.manage");
  const owner = isOwner(me);
  const save = useMutation({
    mutationFn: (body: Partial<Form>) => call(organizationUpdate({ body })),
    onSuccess: async (data) => {
      queryClient.setQueryData(["organization"], data);
      setForm(null);
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      toast(t("organizationSaved"));
    },
  });
  if (query.isPending || !form)
    return query.error ? <ErrorBanner error={query.error} /> : <Loading />;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const body: Partial<Form> = {};
    for (const key of PROFILE) body[key] = form[key];
    if (canSettings) {
      for (const key of SETTINGS) body[key] = form[key];
      body.weekly_off_days = form.weekly_off_days;
      body.directory_reach = form.directory_reach;
      // Only an Owner may change the two-step policy; the server refuses it from anyone else.
      if (owner && form.require_two_step !== query.data?.require_two_step) {
        body.require_two_step = form.require_two_step;
      }
    }
    save.mutate(body);
  }

  const input = (key: keyof typeof LABELS, editable: boolean) =>
    key === "phone" ? (
      <PhoneField
        key={key}
        label={t(LABELS[key])}
        value={form.phone}
        readOnly={!editable}
        defaultCountry={form.country}
        onChange={(value) => setForm((current) => ({ ...(current ?? form), phone: value }))}
        error={fieldError(save.error, key)}
      />
    ) : (
      <TextField
        key={key}
        label={t(LABELS[key])}
        value={form[key]}
        readOnly={!editable}
        autoComplete={AUTOFILL[key] ?? "off"}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        error={fieldError(save.error, key)}
      />
    );
  return (
    <Page title={t("organization")} description={t("organizationDescription")}>
      <form onSubmit={submit} noValidate className="form-sections">
        <ErrorBanner error={save.error} />
        <SectionCard title={t("profile")} description={t("profileHelp")}>
          <div className="form-grid">{PROFILE.map((key) => input(key, canEdit))}</div>
        </SectionCard>
        <SectionCard
          title={t("settings")}
          description={canSettings ? t("settingsHelp") : t("settingsReadOnly")}
        >
          <div className="form-grid">
            {SETTINGS.map((key) => (
              <Combobox
                key={key}
                label={t(LABELS[key])}
                value={form[key]}
                options={choices[key]}
                selected={form[key] ? { value: form[key], label: form[key] } : null}
                disabled={!canSettings}
                placeholder={t(PLACEHOLDER[key])}
                onChange={(value) => setForm({ ...form, [key]: value })}
                error={fieldError(save.error, key)}
              />
            ))}
          </div>
          <fieldset className="weekdays">
            <legend>{t("weeklyOffDays")}</legend>
            <div className="weekday-row">
              {WEEKDAYS.map((day) => (
                <Checkbox
                  key={day}
                  label={day.charAt(0).toUpperCase() + day.slice(1)}
                  checked={form.weekly_off_days.includes(day)}
                  disabled={!canSettings}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      weekly_off_days: e.target.checked
                        ? [...form.weekly_off_days, day]
                        : form.weekly_off_days.filter((d) => d !== day),
                    })
                  }
                />
              ))}
            </div>
          </fieldset>
        </SectionCard>
        <SectionCard title={t("directoryReachTitle")} description={t("directoryReachHelp")}>
          <SelectField
            label={t("directoryReachLabel")}
            value={form.directory_reach}
            disabled={!canSettings}
            onChange={(e) =>
              setForm({ ...form, directory_reach: e.target.value as DirectoryReachEnum })
            }
            options={[
              { value: "company", label: t("directoryReachCompany") },
              { value: "office", label: t("directoryReachOffice") },
              { value: "department", label: t("directoryReachDepartment") },
              { value: "nobody", label: t("directoryReachNobody") },
            ]}
            error={fieldError(save.error, "directory_reach")}
          />
        </SectionCard>
        <SectionCard title={t("tsPolicyTitle")} description={t("tsPolicyHelp")}>
          <Checkbox
            label={t("tsPolicyLabel")}
            checked={form.require_two_step}
            disabled={!canSettings || !owner}
            onChange={(e) => setForm({ ...form, require_two_step: e.target.checked })}
          />
          {owner ? null : <p className="muted">{t("tsPolicyOwnerOnly")}</p>}
        </SectionCard>
        {canEdit ? (
          <div className="form-actions form-actions-end">
            <Button kind="primary" type="submit" icon={Save} busy={save.isPending}>
              {t("save")}
            </Button>
          </div>
        ) : null}
      </form>
    </Page>
  );
}
