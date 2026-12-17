/** Pure helpers of Phase 7 on the phone: texts, time in the organization's zone, the calendar, the
 * access model and the links notifications carry. */
import { describe, expect, it } from "@jest/globals";
import type { Me } from "@orgflow/api-client";

import { commAccess } from "../src/comm/access";
import {
  byDay,
  isoToParts,
  localToIso,
  momentText,
  occurrenceDays,
  textBlocks,
  timeText,
  type CalendarFeed,
  type Occurrence,
} from "../src/comm/model";
import { routeForLink } from "../src/features";
import { occurrence } from "../test-support/commServer";

const occ = (extra: Record<string, unknown> = {}) => occurrence(extra) as unknown as Occurrence;

describe("announcement text", () => {
  it("splits paragraphs and bullet lists and never builds markup", () => {
    expect(textBlocks("Hello\nworld\n\n- one\n- two\n\nBye <b>bold</b>")).toEqual([
      { type: "p", text: "Hello\nworld" },
      { type: "ul", items: ["one", "two"] },
      { type: "p", text: "Bye <b>bold</b>" },
    ]);
  });

  it("separates a paragraph from the list that follows it", () => {
    expect(textBlocks("Intro\n- a\n- b")).toEqual([
      { type: "p", text: "Intro" },
      { type: "ul", items: ["a", "b"] },
    ]);
  });

  it("copes with Windows line breaks and empty text", () => {
    expect(textBlocks("a\r\n\r\nb")).toHaveLength(2);
    expect(textBlocks("  \n\n ")).toEqual([]);
  });
});

describe("time in the organization's zone", () => {
  it("turns what was typed into the moment it means", () => {
    expect(localToIso("2026-12-18", "09:30", "Asia/Dhaka")).toBe("2026-12-18T03:30:00.000Z");
    expect(localToIso("2026-12-18", "09:30", "UTC")).toBe("2026-12-18T09:30:00.000Z");
    expect(localToIso("2026-07-01", "09:00", "America/New_York")).toBe("2026-07-01T13:00:00.000Z");
    expect(localToIso("2026-12-01", "09:00", "America/New_York")).toBe("2026-12-01T14:00:00.000Z");
  });

  it("reads a moment back as the wall clock of the zone", () => {
    expect(isoToParts("2026-12-18T03:30:00Z", "Asia/Dhaka")).toEqual({
      day: "2026-12-18",
      time: "09:30",
    });
    expect(isoToParts("2026-12-17T20:00:00Z", "Asia/Dhaka")).toEqual({
      day: "2026-12-18",
      time: "02:00",
    });
    expect(isoToParts(null, "UTC")).toEqual({ day: "", time: "" });
    expect(isoToParts("not a date", "UTC")).toEqual({ day: "", time: "" });
  });

  it("round-trips", () => {
    const iso = localToIso("2026-03-29", "03:30", "Europe/London");
    expect(isoToParts(iso, "Europe/London")).toEqual({ day: "2026-03-29", time: "03:30" });
  });

  it("refuses text that is not a day and a time", () => {
    expect(localToIso("18/12/2026", "09:30", "UTC")).toBe("");
    expect(localToIso("2026-12-18", "9:30", "UTC")).toBe("");
  });

  it("writes a moment for reading", () => {
    expect(momentText("2026-12-18T03:30:00Z", "Asia/Dhaka")).toBe("Fri 18 Dec 2026, 09:30");
    expect(momentText(null, "UTC")).toBe("");
  });
});

describe("the calendar", () => {
  it("lists the days an event touches in the zone", () => {
    expect(
      occurrenceDays(
        occ({ start: "2026-12-18T20:00:00Z", end: "2026-12-18T21:00:00Z" }),
        "Asia/Dhaka",
      ),
    ).toEqual(["2026-12-19"]);
    expect(
      occurrenceDays(occ({ start: "2026-12-18T20:00:00Z", end: "2026-12-19T21:00:00Z" }), "UTC"),
    ).toEqual(["2026-12-18", "2026-12-19"]);
  });

  it("ends an event that finishes at midnight on the day before", () => {
    expect(
      occurrenceDays(occ({ start: "2026-12-18T22:00:00Z", end: "2026-12-19T00:00:00Z" }), "UTC"),
    ).toEqual(["2026-12-18"]);
  });

  it("uses first and last day for an all-day event", () => {
    expect(
      occurrenceDays(
        occ({ all_day: true, start_date: "2026-12-24", end_date: "2026-12-26" }),
        "UTC",
      ),
    ).toEqual(["2026-12-24", "2026-12-25", "2026-12-26"]);
  });

  it("writes the time of a timed event only", () => {
    expect(timeText(occ(), "UTC")).toBe("09:00 – 10:00");
    expect(timeText(occ({ all_day: true }), "UTC")).toBe("");
  });

  it("places events, holidays, leave and tasks on their days, all-day events first", () => {
    const feed = {
      time_zone: "UTC",
      from: "",
      to: "",
      events: [
        occ({ id: "late", start: "2026-12-18T15:00:00Z", end: "2026-12-18T16:00:00Z" }),
        occ({ id: "early", start: "2026-12-18T08:00:00Z", end: "2026-12-18T09:00:00Z" }),
        occ({ id: "all", all_day: true, start_date: "2026-12-18", end_date: "2026-12-18" }),
      ],
      holidays: [{ date: "2026-12-18", name: "Holiday" }],
      leave: [
        {
          employee_id: "e1",
          name: "Rina",
          start_date: "2026-12-17",
          end_date: "2026-12-18",
          label: "On leave",
        },
      ],
      tasks: [{ id: "t1", title: "Report", due_on: "2026-12-18" }],
    } as unknown as CalendarFeed;
    const days = byDay(feed, "UTC");
    const day = days.get("2026-12-18");
    expect(day?.events.map((e) => e.id)).toEqual(["all", "early", "late"]);
    expect(day?.holidays).toEqual(["Holiday"]);
    expect(day?.leave).toHaveLength(1);
    expect(days.get("2026-12-17")?.leave).toHaveLength(1);
    expect(day?.tasks).toHaveLength(1);
    expect(byDay(null, "UTC").size).toBe(0);
  });
});

describe("what the person may open", () => {
  const me = (permissions: Record<string, string[]>, features: string[] = []): Me =>
    ({
      permissions,
      modules: [
        { key: "announcements", features: features.filter((f) => f.startsWith("announcements.")) },
        { key: "messaging", features: features.filter((f) => f.startsWith("messaging.")) },
        { key: "documents", features: features.filter((f) => f.startsWith("documents.")) },
        { key: "calendar", features: features.filter((f) => f.startsWith("calendar.")) },
      ],
    }) as unknown as Me;
  const ALL = [
    "announcements.announcements",
    "messaging.direct",
    "messaging.groups",
    "documents.folders",
    "calendar.events",
    "calendar.invitations",
  ];

  it("gives the Administrator no write right and no private area", () => {
    const a = commAccess(me({ "accounts.user.manage": ["organization"] }, ALL));
    expect(a.announcements).toBe(true);
    expect(a.calendar).toBe(true);
    expect(a.documents).toBe(true);
    expect(a.messages).toBe(false);
    expect(a.announcementsWrite).toBe(false);
    expect(a.eventCreate).toBe(false);
    expect(a.folderCreate).toBe(false);
  });

  it("needs the feature and the permission", () => {
    expect(commAccess(me({ "messaging.message.send": ["own"] }, [])).messages).toBe(true);
    expect(commAccess(me({ "messaging.message.send": ["own"] }, [])).direct).toBe(false);
    expect(commAccess(me({ "messaging.message.send": ["own"] }, ALL)).groups).toBe(false);
    expect(
      commAccess(me({ "messaging.message.send": ["own"], "messaging.group.create": ["own"] }, ALL))
        .groups,
    ).toBe(true);
  });

  it("knows who may publish to everyone", () => {
    const narrow = commAccess(me({ "announcements.announcement.publish": ["department"] }, ALL));
    const wide = commAccess(me({ "announcements.announcement.publish": ["organization"] }, ALL));
    expect(narrow.announcementsWrite).toBe(true);
    expect(narrow.publishEverywhere).toBe(false);
    expect(wide.publishEverywhere).toBe(true);
  });

  it("offers each kind of event to the right holder", () => {
    const a = commAccess(
      me(
        {
          "calendar.organization.manage": ["organization"],
          "calendar.department.manage": ["department"],
        },
        ALL,
      ),
    );
    expect(a).toMatchObject({
      personalEvents: false,
      organizationEvents: true,
      departmentEvents: true,
      eventCreate: true,
    });
  });

  it("offers nothing without a session", () => {
    expect(commAccess(null).any).toBe(false);
  });
});

describe("links of notifications", () => {
  it("maps the Phase 7 links to screens", () => {
    expect(routeForLink("/announcements/abc")).toBe("/announcement/abc");
    expect(routeForLink("/messaging/c1")).toBe("/messages/c1");
    expect(routeForLink("/calendar/events/e1")).toBe("/calendar/event/e1");
    expect(routeForLink("/documents/documents/d1")).toBe("/documents/document/d1");
    expect(routeForLink("/documents/folders/f1")).toBe("/documents/folder/f1");
  });

  it("leaves unknown or malformed links alone", () => {
    expect(routeForLink("/announcements/a/b")).toBeNull();
    expect(routeForLink("/messaging/")).toBeNull();
    expect(routeForLink("/calendar/events/e1?x=1")).toBeNull();
    expect(routeForLink("//evil.example/messaging/c1")).toBeNull();
  });
});
