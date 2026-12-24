import { describe, expect, it } from "vitest";
import { orgToday, orgYear, todayIn } from "./orgDate";

describe("organization date", () => {
  // 23:30 UTC on 31 December is 05:30 on 1 January in Dhaka (UTC+6).
  const late = new Date("2026-12-31T23:30:00Z");
  it("uses the organization's zone, not UTC", () => {
    expect(todayIn("Asia/Dhaka", late)).toBe("2027-01-01");
    expect(late.toISOString().slice(0, 10)).toBe("2026-12-31");
  });
  it("reads the zone from the session", () => {
    const me = { organization: { timezone: "Asia/Dhaka" } };
    expect(orgToday(me, late)).toBe("2027-01-01");
    expect(orgYear(me, late)).toBe(2027);
  });
  it("falls back to the viewer's zone when none is set", () => {
    expect(orgToday(null, late)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
