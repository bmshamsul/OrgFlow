/* global process, URL, console */
// Generates backend/orgflow/modules/organization/reference_data.json from the ICU data that ships
// with Node.js (no extra dependency). Run when Node/ICU is upgraded:
//   node scripts/gen_reference_data.mjs
// Countries: ISO 3166-1 alpha-2 assigned codes (ICU region list minus reserved and macro codes).
// Currencies: ISO 4217 current tender (Intl.supportedValuesOf). Time zones: canonical IANA zones.
import { existsSync, readFileSync, writeFileSync } from "node:fs";

// Exceptionally reserved, macro-region and pseudo codes, and withdrawn (transitional) codes.
const NOT_COUNTRIES = new Set([
  ...["AC", "CP", "CQ", "DG", "EA", "EU", "EZ", "IC", "QO", "TA", "UN", "XA", "XB", "XK", "ZZ"],
  ...[
    "AN",
    "BU",
    "CS",
    "DD",
    "DY",
    "FX",
    "HV",
    "NH",
    "RH",
    "SU",
    "TP",
    "UK",
    "VD",
    "YD",
    "YU",
    "ZR",
  ],
]);
const regions = new Intl.DisplayNames(["en"], { type: "region" });
const currencyNames = new Intl.DisplayNames(["en"], { type: "currency" });
const countries = [];
for (let a = 65; a <= 90; a += 1)
  for (let b = 65; b <= 90; b += 1) {
    const code = String.fromCharCode(a, b);
    const name = regions.of(code);
    if (name && name !== code && !NOT_COUNTRIES.has(code)) countries.push({ code, name });
  }
countries.sort((x, y) => x.name.localeCompare(y.name, "en"));
// Calling codes come from libphonenumber (scripts/gen_calling_codes.py); keep the ones already there.
const target = new URL(
  "../backend/orgflow/modules/organization/reference_data.json",
  import.meta.url,
);
const previous = existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) : { countries: [] };
const calling = new Map(previous.countries.map((c) => [c.code, c.calling_code]));
for (const c of countries) if (calling.get(c.code)) c.calling_code = calling.get(c.code);
const currencies = Intl.supportedValuesOf("currency")
  .filter((code) => !code.startsWith("X")) // precious metals, testing and fund codes
  .map((code) => ({ code, name: currencyNames.of(code) }))
  .sort((x, y) => x.name.localeCompare(y.name, "en"));
const timezones = ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")];
const data = {
  source: `ICU ${process.versions.icu}, CLDR ${process.versions.cldr}, tz ${process.versions.tz}${previous.source?.includes("libphonenumber") ? "; libphonenumber" + previous.source.split("libphonenumber")[1] : ""}`,
  countries,
  currencies,
  timezones,
};
writeFileSync(target, JSON.stringify(data, null, 1) + "\n");
console.log(
  `countries ${countries.length}, currencies ${currencies.length}, time zones ${timezones.length}`,
);
