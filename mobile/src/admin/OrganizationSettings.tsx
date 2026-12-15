/** Organization profile and settings (web Organization.tsx). Profile fields need
 * organization.profile.update, settings need organization.settings.manage; without them the values
 * are shown as read-only rows. Fixed lists (country, currency, time zone, language, days off) are
 * chosen from searchable lists. */
import { organizationGet, organizationUpdate, type Organization } from "@orgflow/api-client";
import { Building2, Save } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useReferenceData } from "../referenceData";
import { useSession, useSessionManager } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  RadioRow,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  PhoneField,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  TextField,
  Txt,
} from "../ui";
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import { can } from "./permissions";
import { formatPhone, callingCountries } from "./phone";
import {
  countryChoices,
  currencyChoices,
  labelOf,
  languageChoices,
  timezoneChoices,
} from "./refOptions";

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

type Form = {
  name: string;
  legal_name: string;
  email: string;
  phone: string;
  address: string;
  website: string;
  country: string;
  base_currency: string;
  timezone: string;
  language: string;
  weekly_off_days: string[];
  push_preview: string;
};

const PROFILE = ["name", "legal_name", "email", "phone", "address", "website"] as const;
const SETTINGS = ["country", "base_currency", "timezone", "language"] as const;

const toForm = (o: Organization): Form => ({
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
  push_preview: o.push_preview || "minimal",
});

export function OrganizationSettings() {
  const loaded = useLoad(() => call(organizationGet()), "organization");
  if (loaded.loading && !loaded.data)
    return (
      <Screen testID="organization-settings">
        <Skeleton height={56} />
        <Skeleton height={56} />
        <Skeleton height={56} />
      </Screen>
    );
  if (!loaded.data)
    return (
      <Screen centered testID="organization-settings">
        <EmptyState
          icon={Building2}
          title={t("loadFailed")}
          action={{ label: t("retry"), onPress: loaded.reload }}
        />
      </Screen>
    );
  return <SettingsForm organization={loaded.data} />;
}

const LABELS: Record<(typeof SETTINGS)[number], MessageKey> = {
  country: "country",
  base_currency: "baseCurrency",
  timezone: "timezone",
  language: "languageLabel",
};
const PLACEHOLDER: Record<(typeof SETTINGS)[number], MessageKey> = {
  country: "selectCountry",
  base_currency: "selectCurrency",
  timezone: "selectTimezone",
  language: "selectLanguage",
};
const SEARCH: Record<(typeof SETTINGS)[number], MessageKey> = {
  country: "searchCountries",
  base_currency: "searchCurrencies",
  timezone: "searchTimezones",
  language: "searchLanguages",
};

function SettingsForm({ organization }: { organization: Organization }) {
  const { me } = useSession();
  const manager = useSessionManager();
  const reference = useReferenceData();
  const canEdit = can(me, "organization.profile.update");
  const canSettings = can(me, "organization.settings.manage");
  const [form, setForm] = useState<Form>(() => toForm(organization));
  const [pick, setPick] = useState<(typeof SETTINGS)[number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [message, setMessage] = useState("");
  const fields = fieldErrors(failure);
  const choices = {
    country: countryChoices(reference),
    base_currency: currencyChoices(reference),
    timezone: timezoneChoices(reference?.timezones),
    language: languageChoices(reference),
  };
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  async function save() {
    setBusy(true);
    setFailure(null);
    const body: Partial<Form> = {};
    if (canEdit) for (const key of PROFILE) body[key] = form[key].trim();
    if (canSettings) {
      for (const key of SETTINGS) body[key] = form[key];
      body.weekly_off_days = form.weekly_off_days;
      body.push_preview = form.push_preview;
    }
    const result = await call(organizationUpdate({ body }));
    setBusy(false);
    if (result.ok) {
      setForm(toForm(result.data));
      setMessage(t("organizationSaved"));
      void manager.loadMe();
    } else setFailure(result);
  }

  const phones = callingCountries(reference);
  return (
    <Screen
      testID="organization-settings"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="org-saved" />}
    >
      {failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="org-error">{errorText(failure)}</ErrorText>
      ) : null}

      <SectionCard title={t("orgProfileSection")}>
        {canEdit ? (
          <View style={styles.form}>
            <TextField
              label={t("name")}
              value={form.name}
              onChangeText={(v) => set("name", v)}
              error={fields.name}
              testID="org-name"
            />
            <TextField
              label={t("legalName")}
              value={form.legal_name}
              onChangeText={(v) => set("legal_name", v)}
              error={fields.legal_name}
              testID="org-legal-name"
            />
            <TextField
              label={t("email")}
              value={form.email}
              onChangeText={(v) => set("email", v)}
              keyboardType="email-address"
              autoCapitalize="none"
              error={fields.email}
              testID="org-email"
            />
            <PhoneField
              label={t("phone")}
              value={form.phone}
              onChange={(v) => set("phone", v)}
              reference={reference}
              defaultCountry={form.country}
              error={fields.phone}
              testID="org-phone"
            />
            <TextField
              label={t("address")}
              value={form.address}
              onChangeText={(v) => set("address", v)}
              multiline
              error={fields.address}
              testID="org-address"
            />
            <TextField
              label={t("website")}
              value={form.website}
              onChangeText={(v) => set("website", v)}
              keyboardType="url"
              autoCapitalize="none"
              error={fields.website}
              testID="org-website"
            />
          </View>
        ) : (
          <ListGroup>
            <ListRow title={t("name")} value={form.name} />
            <ListRow title={t("legalName")} value={form.legal_name} />
            <ListRow title={t("email")} value={form.email} />
            <ListRow title={t("phone")} value={formatPhone(form.phone, phones) || form.phone} />
            <ListRow title={t("address")} value={form.address} />
            <ListRow title={t("website")} value={form.website} />
          </ListGroup>
        )}
      </SectionCard>

      <SectionCard title={t("orgSettingsSection")}>
        <View style={styles.form}>
          {!canSettings ? <Notice>{t("settingsReadOnly")}</Notice> : null}
          {SETTINGS.map((key) => (
            <PickerField
              key={key}
              label={t(LABELS[key])}
              value={labelOf(choices[key], form[key])}
              placeholder={t(PLACEHOLDER[key])}
              disabled={!canSettings}
              onPress={() => setPick(key)}
              error={fields[key]}
              testID={`org-${key.replace("_", "-")}`}
            />
          ))}
          <View style={styles.days}>
            <Txt variant="label" tone="secondary" accessibilityRole="header">
              {t("weeklyOffDays")}
            </Txt>
            {WEEKDAYS.map((day) => (
              <CheckRow
                key={day}
                label={t(`weekday.${day}`)}
                checked={form.weekly_off_days.includes(day)}
                disabled={!canSettings}
                onChange={(on) =>
                  set(
                    "weekly_off_days",
                    on
                      ? WEEKDAYS.filter((d) => d === day || form.weekly_off_days.includes(d))
                      : form.weekly_off_days.filter((d) => d !== day),
                  )
                }
                testID={`weekday-${day}`}
              />
            ))}
            {fields.weekly_off_days ? <ErrorText>{fields.weekly_off_days}</ErrorText> : null}
          </View>
          <View style={styles.days}>
            <Txt variant="label" tone="secondary" accessibilityRole="header">
              {t("pushPreview")}
            </Txt>
            {(["minimal", "title"] as const).map((choice) => (
              <RadioRow
                key={choice}
                label={t(choice === "minimal" ? "pushPreviewMinimal" : "pushPreviewTitle")}
                checked={form.push_preview === choice}
                disabled={!canSettings}
                onChange={() => set("push_preview", choice)}
                testID={`push-preview-${choice}`}
              />
            ))}
            <Txt variant="secondary" tone="secondary">
              {t("pushPreviewHelp")}
            </Txt>
            {fields.push_preview ? <ErrorText>{fields.push_preview}</ErrorText> : null}
          </View>
        </View>
      </SectionCard>

      {canEdit || canSettings ? (
        <Button
          label={t("save")}
          icon={Save}
          busy={busy}
          onPress={() => void save()}
          testID="org-save"
        />
      ) : null}

      {pick ? (
        <Picker
          visible
          title={t(LABELS[pick])}
          options={choices[pick]}
          selected={form[pick] || null}
          searchable
          searchPlaceholder={t(SEARCH[pick])}
          onClose={() => setPick(null)}
          onSelect={(key) => {
            set(pick, key ?? "");
            setPick(null);
          }}
          testID={`picker-org-${pick.replace("_", "-")}`}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.lg },
  days: { gap: space.xs },
});
