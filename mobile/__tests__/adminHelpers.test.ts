import { describe, expect, it } from "@jest/globals";

import { callingCountries, formatPhone, splitPhone, toE164 } from "../src/admin/phone";
import { relativeTime } from "../src/format";

const countries = callingCountries({
  countries: [
    { code: "BD", name: "Bangladesh", calling_code: "+880" },
    { code: "US", name: "United States", calling_code: "+1" },
    { code: "CA", name: "Canada", calling_code: "+1" },
    { code: "AQ", name: "Antarctica" },
  ],
  currencies: [],
  timezones: [],
  languages: [],
});

describe("phone numbers", () => {
  it("keeps only countries that have a calling code", () => {
    expect(countries.map((c) => c.code)).toEqual(["BD", "US", "CA"]);
  });

  it("builds E.164: drops spaces, dashes and one leading zero", () => {
    expect(toE164("+880", "01712-345 678")).toBe("+8801712345678");
    expect(toE164("+880", "")).toBe("");
  });

  it("splits by the longest code and prefers the given country", () => {
    expect(splitPhone("+8801712345678", countries)).toEqual({
      country: "BD",
      national: "1712345678",
    });
    expect(splitPhone("+14155550100", countries, "CA")?.country).toBe("CA");
    expect(splitPhone("01712345678", countries)).toBeNull();
  });

  it("shows a stored number with the code and a space", () => {
    expect(formatPhone("+8801712345678", countries)).toBe("+880 1712345678");
    expect(formatPhone("", countries)).toBe("");
  });
});

describe("relative time", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("reads in minutes, hours and days, then falls back to the date", () => {
    expect(relativeTime("2026-12-14T11:59:40Z", now)).toBe("just now");
    expect(relativeTime("2026-12-14T11:55:00Z", now)).toBe("5 minutes ago");
    expect(relativeTime("2026-12-14T09:00:00Z", now)).toBe("3 hours ago");
    expect(relativeTime("2026-12-12T12:00:00Z", now)).toBe("2 days ago");
    expect(relativeTime("2026-01-01T00:00:00Z", now)).toBe("2026-01-01");
  });
});
