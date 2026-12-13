/**
 * Phone numbers are sent to the server in E.164 form ("+8801712345678"): a "+", the country calling
 * code and the national number. The server rejects numbers without a country code.
 * Mirrors web/src/phone.ts (no shared package; keep the two in step).
 */
import type { ReferenceData } from "@orgflow/api-client";

export type CallingCountry = { code: string; name: string; calling: string };

/** Countries that have a calling code (a few territories have none). */
export function callingCountries(data: ReferenceData | null | undefined): CallingCountry[] {
  const rows: CallingCountry[] = [];
  for (const c of data?.countries ?? [])
    if (c.calling_code) rows.push({ code: c.code, name: c.name, calling: c.calling_code });
  return rows;
}

const digits = (text: string) => text.replace(/\D/g, "");

/** "+880" and the typed number become "+8801712345678": spaces, dashes and brackets are dropped,
 * and one leading 0 of the national part goes (Bangladesh numbers are written 01712...). */
export function toE164(calling: string, national: string): string {
  const own = digits(national).replace(/^0/, "");
  return own ? `+${digits(calling)}${own}` : "";
}

/** Splits "+14155550100" into the country (longest matching calling code) and the rest. The
 * preferred country wins when several share the code. */
export function splitPhone(
  value: string,
  countries: CallingCountry[],
  preferred?: string,
): { country: string; national: string } | null {
  const all = digits(value);
  if (!value.trim().startsWith("+") || !all) return null;
  let best: CallingCountry | null = null;
  for (const c of countries) {
    const code = digits(c.calling);
    if (!all.startsWith(code) || all.length === code.length) continue;
    const better =
      !best ||
      code.length > digits(best.calling).length ||
      (code.length === digits(best.calling).length &&
        c.code === preferred &&
        best.code !== preferred);
    if (better) best = c;
  }
  return best ? { country: best.code, national: all.slice(digits(best.calling).length) } : null;
}

/** "+8801712345678" shown as "+880 1712345678" (the code, a space, the rest). */
export function formatPhone(value: string | null | undefined, countries: CallingCountry[]): string {
  if (!value) return "";
  const split = splitPhone(value, countries);
  if (!split) return value;
  const calling = countries.find((c) => c.code === split.country)?.calling ?? "";
  return `${calling} ${split.national}`;
}
