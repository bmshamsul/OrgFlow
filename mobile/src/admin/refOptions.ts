/** Choice lists built from the server's reference data (countries, currencies, time zones,
 * languages). These are fixed lists: they are chosen, never extended (PO, 2026-12-14). */
import type { ReferenceData } from "@orgflow/api-client";

import { t } from "../strings";
import type { PickerOption } from "../ui";

export const countryChoices = (data: ReferenceData | null): PickerOption[] =>
  (data?.countries ?? []).map((c) => ({ key: c.code, label: c.name, detail: c.code }));

export const currencyChoices = (data: ReferenceData | null): PickerOption[] =>
  (data?.currencies ?? []).map((c) => ({ key: c.code, label: `${c.name} (${c.code})` }));

export const languageChoices = (data: ReferenceData | null): PickerOption[] =>
  (data?.languages ?? []).map((l) => ({ key: l.code, label: l.name, detail: l.code }));

const offsetCache = new Map<string, string>();

/** "+06:00" for a zone right now; empty when the runtime cannot tell. */
export function utcOffset(zone: string): string {
  const cached = offsetCache.get(zone);
  if (cached !== undefined) return cached;
  let result: string;
  try {
    const part = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value;
    // "GMT+06:00", or just "GMT" for a zero offset.
    result = part ? part.replace("GMT", "") || "+00:00" : "";
  } catch {
    result = "";
  }
  offsetCache.set(zone, result);
  return result;
}

/** "Asia/Dhaka" is "Dhaka" under the heading "Asia", with its UTC offset as detail. */
export function timezoneChoices(zones: string[] | undefined): PickerOption[] {
  const options = (zones ?? []).map((zone) => {
    const slash = zone.indexOf("/");
    const group = slash > 0 ? zone.slice(0, slash) : t("other");
    const city = (slash > 0 ? zone.slice(slash + 1) : zone)
      .replace(/_/g, " ")
      .replace(/\//g, " / ");
    const offset = utcOffset(zone);
    return {
      key: zone,
      label: city,
      group,
      detail: [zone, offset ? t("utcOffset", { offset }) : ""].filter(Boolean).join(" · "),
    };
  });
  return options.sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
}

/** The shown name of a chosen value: the option's label, else the stored code. */
export function labelOf(options: PickerOption[], key: string): string {
  if (!key) return "";
  const found = options.find((o) => o.key === key);
  if (!found) return key;
  return found.group ? `${found.group} / ${found.label}` : found.label;
}
