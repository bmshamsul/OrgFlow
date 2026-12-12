import { organizationGet, organizationUpdate, type Organization } from "@orgflow/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";

import { call } from "../api";
import {
  Button,
  Checkbox,
  ErrorBanner,
  Field,
  Loading,
  Notice,
  Page,
  fieldError,
} from "../components/ui";
import { can } from "../permissions";
import { ME_KEY, useSession } from "../session";
import { t } from "../strings";

const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const PROFILE = ["name", "legal_name", "email", "phone", "address", "website"] as const;
const SETTINGS = ["country", "base_currency", "timezone", "language"] as const;
type Form = Record<(typeof PROFILE)[number] | (typeof SETTINGS)[number], string> & {
  weekly_off_days: string[];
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
  };
}

export function OrganizationPage() {
  const { me } = useSession();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["organization"], queryFn: () => call(organizationGet()) });
  const [edits, setForm] = useState<Form | null>(null);
  const form = edits ?? (query.data ? toForm(query.data) : null);
  const canEdit = can(me, "organization.profile.update");
  const canSettings = can(me, "organization.settings.manage");
  const save = useMutation({
    mutationFn: (body: Partial<Form>) => call(organizationUpdate({ body })),
    onSuccess: async (data) => {
      queryClient.setQueryData(["organization"], data);
      setForm(null);
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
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
    }
    save.mutate(body);
  }

  const input = (key: keyof typeof LABELS, editable: boolean) => (
    <Field
      key={key}
      label={t(LABELS[key])}
      value={form[key]}
      readOnly={!editable}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      error={fieldError(save.error, key)}
    />
  );
  return (
    <Page title={t("organization")}>
      <form onSubmit={submit} noValidate>
        <ErrorBanner error={save.error} />
        {save.isSuccess ? <Notice>{t("saved")}</Notice> : null}
        <fieldset className="card">
          <legend>{t("profile")}</legend>
          <div className="grid">{PROFILE.map((key) => input(key, canEdit))}</div>
        </fieldset>
        <fieldset className="card">
          <legend>{t("settings")}</legend>
          {!canSettings ? <p className="muted">{t("settingsReadOnly")}</p> : null}
          <div className="grid">{SETTINGS.map((key) => input(key, canSettings))}</div>
          <p>{t("weeklyOffDays")}</p>
          <div className="filters">
            {WEEKDAYS.map((day) => (
              <Checkbox
                key={day}
                label={day}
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
        {canEdit ? (
          <Button kind="primary" type="submit" busy={save.isPending}>
            {t("save")}
          </Button>
        ) : null}
      </form>
    </Page>
  );
}
