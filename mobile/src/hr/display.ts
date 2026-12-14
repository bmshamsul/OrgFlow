/** Reading a stored HR value as a sentence (profile rows, review lists). */
import type { ReferenceData } from "@orgflow/api-client";

import { callingCountries, formatPhone } from "../admin/phone";
import { longDay } from "../format";
import { countryName } from "../referenceData";
import { t } from "../strings";
import { optionLabel, type FieldDef } from "./model";

export function valueText(
  field: FieldDef,
  value: unknown,
  reference: ReferenceData | null,
): string {
  if (value === null || value === undefined || value === "") return "";
  switch (field.field_type) {
    case "yes_no":
      return value === true ? t("yes") : value === false ? t("no") : "";
    case "single_choice":
      return typeof value === "string" ? optionLabel(field, value) : "";
    case "multi_choice":
      return Array.isArray(value) ? value.map((v) => optionLabel(field, String(v))).join(", ") : "";
    case "date":
      return typeof value === "string" ? (longDay(value) ?? value) : "";
    case "country":
      return typeof value === "string" ? countryName(reference, value) : "";
    case "phone":
      return typeof value === "string" ? formatPhone(value, callingCountries(reference)) : "";
    case "file":
      return "";
    default:
      return String(value);
  }
}
