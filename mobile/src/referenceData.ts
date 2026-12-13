/** Reference data (countries, currencies, time zones, languages) for readable names. It is static
 * ISO data, so one successful load is kept for the life of the app. A failed load is not cached
 * and the raw codes are shown instead. */
import { referenceData, type ReferenceData } from "@orgflow/api-client";
import { useEffect, useState } from "react";

let cached: Promise<ReferenceData | null> | null = null;

export function loadReferenceData(): Promise<ReferenceData | null> {
  if (!cached) {
    cached = referenceData()
      .then((result) => result.data ?? null)
      .catch(() => null)
      .then((data) => {
        if (!data) cached = null;
        return data;
      });
  }
  return cached;
}

/** The reference data once loaded; null while loading or when it could not be loaded. */
export function useReferenceData(): ReferenceData | null {
  const [data, setData] = useState<ReferenceData | null>(null);
  useEffect(() => {
    let active = true;
    void loadReferenceData().then((value) => active && setData(value));
    return () => {
      active = false;
    };
  }, []);
  return data;
}

/** "Bangladesh" for "BD"; the code itself when the name is unknown. */
export function countryName(data: ReferenceData | null, code: string): string {
  if (!code) return "";
  return data?.countries.find((c) => c.code === code)?.name ?? code;
}

/** "Bangladeshi Taka (BDT)" for "BDT"; the code itself when the name is unknown. */
export function currencyName(data: ReferenceData | null, code: string): string {
  if (!code) return "";
  const name = data?.currencies.find((c) => c.code === code)?.name;
  return name ? `${name} (${code})` : code;
}
