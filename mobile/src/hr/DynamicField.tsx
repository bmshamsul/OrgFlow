/** One input for any HR field, chosen by the field's type. The same component serves the add
 * employee flow, the profile sections and the Me tab. The server validates every value again. */
import type { ReferenceData } from "@orgflow/api-client";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { countryChoices } from "../admin/refOptions";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  CheckRow,
  DateField,
  Picker,
  PickerField,
  PhoneField,
  SegmentedControl,
  TextField,
  Txt,
} from "../ui";
import { FileInput, HR_FIELD_PURPOSE } from "./FileInput";
import { choosableOptions, optionLabel, isFileRef, type Draft, type FieldDef } from "./model";

export function fieldLabel(field: FieldDef): string {
  return field.required ? `${field.label} ${t("hrRequiredMark")}` : field.label;
}

export function DynamicField({
  field,
  value,
  onChange,
  error,
  reference,
  defaultCountry,
  onBusy,
  disabled = false,
  filePurpose,
}: {
  /** Where a file of a ``file`` field is stored (default: HR field files). */
  filePurpose?: string;
  field: FieldDef;
  value: Draft;
  onChange: (value: Draft) => void;
  error?: string;
  reference: ReferenceData | null;
  /** Country that supplies the phone code until one is chosen. */
  defaultCountry?: string;
  /** A file upload is running (the form is not saved meanwhile). */
  onBusy?: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const id = `hr-field-${field.key}`;
  const label = fieldLabel(field);
  const helper = field.help_text || undefined;
  const text = typeof value === "string" ? value : "";

  switch (field.field_type) {
    case "text":
    case "email":
    case "url":
    case "number":
    case "decimal":
    case "long_text":
      return (
        <TextField
          label={label}
          value={text}
          onChangeText={onChange}
          editable={!disabled}
          multiline={field.field_type === "long_text"}
          numberOfLines={field.field_type === "long_text" ? 3 : undefined}
          textAlignVertical={field.field_type === "long_text" ? "top" : undefined}
          keyboardType={
            field.field_type === "email"
              ? "email-address"
              : field.field_type === "url"
                ? "url"
                : field.field_type === "number"
                  ? "number-pad"
                  : field.field_type === "decimal"
                    ? "decimal-pad"
                    : "default"
          }
          autoCapitalize={
            field.field_type === "email" || field.field_type === "url" ? "none" : "sentences"
          }
          helper={helper}
          error={error}
          testID={id}
        />
      );
    case "date":
      return (
        <DateField
          label={label}
          value={text}
          onChange={onChange}
          helper={helper}
          error={error}
          testID={id}
        />
      );
    case "phone":
      return (
        <PhoneField
          label={label}
          value={text}
          onChange={onChange}
          reference={reference}
          defaultCountry={defaultCountry}
          helper={helper}
          error={error}
          testID={id}
        />
      );
    case "yes_no":
      return (
        <View style={styles.field} testID={id}>
          <Txt variant="label" tone="secondary">
            {label}
          </Txt>
          <SegmentedControl
            value={value === true ? "yes" : value === false ? "no" : ""}
            onChange={(key) => onChange(key === "yes")}
            segments={[
              { key: "yes", label: t("yes"), testID: `${id}-yes` },
              { key: "no", label: t("no"), testID: `${id}-no` },
            ]}
          />
          {value !== null && !field.required ? (
            <Button
              label={t("hrClearAnswer")}
              kind="text"
              fullWidth={false}
              onPress={() => onChange(null)}
              testID={`${id}-clear`}
            />
          ) : null}
          {error ? (
            <Txt variant="secondary" tone="danger" accessibilityLiveRegion="polite">
              {error}
            </Txt>
          ) : helper ? (
            <Txt variant="secondary" tone="muted">
              {helper}
            </Txt>
          ) : null}
        </View>
      );
    case "single_choice": {
      const options = choosableOptions(field, value);
      return (
        <>
          <PickerField
            label={label}
            value={text ? optionLabel(field, text) : ""}
            placeholder={t("choose")}
            helper={helper}
            error={error}
            disabled={disabled}
            onPress={() => setPicking(true)}
            testID={id}
          />
          <Picker
            visible={picking}
            title={field.label}
            options={options.map((o) => ({
              key: o.value,
              label: o.retired ? `${o.label} ${t("hrRetiredMark")}` : o.label,
            }))}
            selected={text || null}
            clearLabel={field.required ? undefined : t("hrNoAnswer")}
            onClose={() => setPicking(false)}
            onSelect={(key) => {
              setPicking(false);
              onChange(key ?? "");
            }}
            testID={`${id}-picker`}
          />
        </>
      );
    }
    case "multi_choice": {
      const chosen = Array.isArray(value) ? value : [];
      return (
        <View style={styles.field} testID={id}>
          <Txt variant="label" tone="secondary">
            {label}
          </Txt>
          {choosableOptions(field, value).map((o) => (
            <CheckRow
              key={o.value}
              label={o.retired ? `${o.label} ${t("hrRetiredMark")}` : o.label}
              checked={chosen.includes(o.value)}
              disabled={disabled}
              onChange={(on) =>
                onChange(on ? [...chosen, o.value] : chosen.filter((v) => v !== o.value))
              }
              testID={`${id}-option-${o.value}`}
            />
          ))}
          {error ? (
            <Txt variant="secondary" tone="danger" accessibilityLiveRegion="polite">
              {error}
            </Txt>
          ) : helper ? (
            <Txt variant="secondary" tone="muted">
              {helper}
            </Txt>
          ) : null}
        </View>
      );
    }
    case "country":
      return (
        <>
          <PickerField
            label={label}
            value={text ? (reference?.countries.find((c) => c.code === text)?.name ?? text) : ""}
            placeholder={t("choose")}
            helper={helper}
            error={error}
            disabled={disabled}
            onPress={() => setPicking(true)}
            testID={id}
          />
          <Picker
            visible={picking}
            title={field.label}
            options={countryChoices(reference)}
            selected={text || null}
            searchable
            clearLabel={field.required ? undefined : t("hrNoAnswer")}
            onClose={() => setPicking(false)}
            onSelect={(key) => {
              setPicking(false);
              onChange(key ?? "");
            }}
            testID={`${id}-picker`}
          />
        </>
      );
    case "file":
      return (
        <FileInput
          label={label}
          purpose={filePurpose ?? HR_FIELD_PURPOSE}
          value={isFileRef(value) ? value : null}
          onChange={(file) => onChange(file)}
          onBusy={onBusy}
          error={error}
          testID={id}
        />
      );
    default:
      return null;
  }
}

const styles = StyleSheet.create({
  field: { gap: space.sm },
});
