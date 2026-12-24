import { afterEach, describe, expect, it } from "vitest";

import { dayLabel, formatDateTime, formatLongDate, formatTime, setDisplayZone } from "./format";

afterEach(() => setDisplayZone(undefined));

describe("times follow the organization's zone (L11)", () => {
  // 22:00 UTC on 24 Dec is 04:00 on 25 Dec in Dhaka (UTC+6) and 14:00 on 24 Dec in Los Angeles.
  const instant = "2026-12-24T22:00:00Z";

  it("shows a date-time and a time in the set zone", () => {
    setDisplayZone("Asia/Dhaka");
    expect(formatDateTime(instant)).toContain("Dec 25, 2026");
    expect(formatTime(instant)).toMatch(/4:00\s?AM/);
    setDisplayZone("America/Los_Angeles");
    expect(formatDateTime(instant)).toContain("Dec 24, 2026");
    expect(formatTime(instant)).toMatch(/2:00\s?PM/);
  });

  it("names the day in that zone, for today, yesterday and older days", () => {
    setDisplayZone("Asia/Dhaka");
    const now = new Date("2026-12-25T01:00:00Z"); // 07:00 on the 25th in Dhaka
    expect(dayLabel(instant, now)).toBe("Today");
    expect(dayLabel("2026-12-23T20:00:00Z", now)).toBe("Yesterday"); // 02:00 on the 24th in Dhaka
    expect(dayLabel("2026-12-20T10:00:00Z", now)).toContain("December");
  });

  it("writes the long date in the set zone", () => {
    setDisplayZone("Asia/Dhaka");
    expect(formatLongDate(new Date(instant))).toContain("Friday, December 25, 2026");
  });

  it("falls back to the browser zone for a zone it does not know", () => {
    setDisplayZone("Not/AZone");
    expect(formatDateTime(instant)).not.toBe("—");
  });
});
