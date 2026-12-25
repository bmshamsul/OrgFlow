/** Attendance without a screen: the time helpers, the access rules and the offline queue. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import type { Me } from "@orgflow/api-client";

import {
  AttendanceQueue,
  MAX_AGE_MS,
  newClientId,
  type QueueStorage,
  type QueuedEvent,
  type SendResult,
} from "../src/attendance/queue";
import {
  addDays,
  addMonths,
  clock,
  dateIn,
  daysBetween,
  durationText,
  elapsed,
  monthGrid,
  monthTitle,
  parseTime,
  statusTone,
  wallTime,
} from "../src/attendance/model";
import { effectiveToday } from "../src/attendance/CheckCard";
import { approvalsOn, attendanceAccess, routeForLink } from "../src/features";
import { meBody } from "../test-support/fakeServer";

class MemoryStorage implements QueueStorage {
  text: string | null = null;
  writes = 0;
  failWrites = false;
  async read() {
    return this.text;
  }
  async write(text: string) {
    if (this.failWrites) throw new Error("disk full");
    this.writes += 1;
    this.text = text;
  }
}

const NOW = Date.parse("2026-12-15T10:00:00Z");
const event = (id: string, extra: Partial<QueuedEvent> = {}): QueuedEvent => ({
  clientId: id,
  kind: "check_in",
  recordedAt: "2026-12-15T09:00:00Z",
  userId: "u1",
  ...extra,
});

describe("time helpers", () => {
  it("reads a time as typed", () => {
    expect(parseTime("9")).toBe("09:00");
    expect(parseTime("930")).toBe("09:30");
    expect(parseTime("0930")).toBe("09:30");
    expect(parseTime("9:05")).toBe("09:05");
    expect(parseTime(" 18:45 ")).toBe("18:45");
    expect(parseTime("24:00")).toBeNull();
    expect(parseTime("12:60")).toBeNull();
    expect(parseTime("abc")).toBeNull();
    expect(parseTime("")).toBeNull();
  });

  it("shows a moment in the organization's time zone", () => {
    expect(clock("2026-12-15T03:05:00Z", "UTC")).toBe("03:05");
    expect(clock("2026-12-15T03:05:00Z", "Asia/Dhaka")).toBe("09:05");
    expect(clock("2026-12-15T22:30:00Z", "Asia/Dhaka")).toBe("04:30");
    expect(clock(null)).toBe("—");
    expect(dateIn("2026-12-15T22:30:00Z", "Asia/Dhaka")).toBe("2026-12-16");
    expect(dateIn("2026-12-15T22:30:00Z", "UTC")).toBe("2026-12-15");
  });

  it("falls back to the phone's zone when the zone is unknown", () => {
    expect(clock("2026-12-15T03:05:00Z", "Not/AZone")).toMatch(/^\d\d:\d\d$/);
  });

  it("formats durations and the running clock", () => {
    expect(durationText(0)).toBe("0m");
    expect(durationText(45)).toBe("45m");
    expect(durationText(492)).toBe("8h 12m");
    expect(durationText(-5)).toBe("0m");
    const since = new Date(NOW - (3600 + 125) * 1000).toISOString();
    expect(elapsed(since, NOW)).toEqual({ text: "1:02:05", hours: 1, minutes: 2 });
    expect(elapsed(since, NOW - 10_000_000).text).toBe("0:00:00");
  });

  it("builds a Monday-first month grid and moves between months", () => {
    const weeks = monthGrid("2026-12");
    expect(weeks[0]).toEqual([
      null,
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(addMonths("2026-01", -1)).toBe("2025-12");
    expect(monthTitle("2026-12")).toBe("December 2026");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-01", "2026-12-15")).toBe(14);
  });

  it("writes a time without an offset, on the next day when asked", () => {
    expect(wallTime("2026-12-10", "09:00")).toBe("2026-12-10T09:00:00");
    expect(wallTime("2026-12-10", "02:00", true)).toBe("2026-12-11T02:00:00");
  });

  it("colours a status", () => {
    expect(statusTone("present")).toBe("success");
    expect(statusTone("late")).toBe("warning");
    expect(statusTone("absent")).toBe("danger");
    expect(statusTone("on_leave")).toBe("info");
    expect(statusTone("holiday")).toBe("neutral");
  });
});

describe("access", () => {
  const me = (permissions: string[], features: string[], employee = true): Me =>
    meBody({
      employee: employee
        ? { id: "e1", employee_code: "E1", full_name: "Ana", job_title: "" }
        : null,
      permissions: Object.fromEntries(permissions.map((p) => [p, ["own"]])),
      modules: [
        { key: "approvals", features: [] },
        { key: "attendance", features },
      ],
    }) as unknown as Me;

  it("needs the module, the feature, the permission and an employee", () => {
    const features = ["attendance.checkin", "attendance.corrections"];
    expect(attendanceAccess(me(["attendance.record.checkin"], features)).checkin).toBe(true);
    expect(attendanceAccess(me(["attendance.record.checkin"], features, false)).checkin).toBe(
      false,
    );
    expect(
      attendanceAccess(me(["attendance.record.checkin"], ["attendance.corrections"])).checkin,
    ).toBe(false);
    expect(attendanceAccess(me([], features)).any).toBe(false);
    expect(attendanceAccess(null).any).toBe(false);
  });

  it("sees the team and the admin areas only with their own permission and feature", () => {
    const features = [
      "attendance.checkin",
      "attendance.corrections",
      "attendance.shifts",
      "attendance.reports",
    ];
    const a = attendanceAccess(
      me(["attendance.record.view", "attendance.shift.manage", "attendance.report.view"], features),
    );
    expect(a).toMatchObject({
      team: true,
      teamCorrections: true,
      shifts: true,
      report: true,
      settings: false,
    });
    expect(attendanceAccess(me(["attendance.settings.manage"], [])).settings).toBe(true);
    expect(attendanceAccess(me(["attendance.shift.manage"], ["attendance.checkin"])).shifts).toBe(
      false,
    );
  });

  it("keeps Approvals available when only attendance corrections consume it", () => {
    expect(approvalsOn(me([], ["attendance.corrections"]))).toBe(true);
    expect(approvalsOn(me([], ["attendance.checkin"]))).toBe(false);
  });

  it("maps notification links", () => {
    expect(routeForLink("/attendance/corrections/c1")).toBe("/attendance/correction/c1");
    expect(routeForLink("/attendance")).toBe("/attendance");
    expect(routeForLink("/recruitment/interviews/i1")).toBe("/recruitment/scorecard/i1");
    expect(routeForLink("/attendance/other")).toBeNull();
  });
});

describe("today with the waiting events applied", () => {
  const today = (open: string | null, out: string | null = null) =>
    ({
      date: "2026-12-15",
      time_zone: "UTC",
      web_checkin_enabled: false,
      can_check_in: open === null,
      can_check_out: open !== null,
      open_record: open ? { id: "r1", check_in_at: open, check_out_at: null } : null,
      day: out ? { check_out_at: out } : null,
    }) as never;

  it("follows the server when nothing waits", () => {
    expect(effectiveToday(today("2026-12-15T03:00:00Z"), [])).toEqual({
      openSince: "2026-12-15T03:00:00Z",
      lastOut: null,
    });
  });

  it("replays the waiting events in order", () => {
    const events = [
      event("a", { recordedAt: "2026-12-15T03:00:00Z" }),
      event("b", { kind: "check_out", recordedAt: "2026-12-15T07:00:00Z" }),
    ];
    expect(effectiveToday(today(null), events)).toEqual({
      openSince: null,
      lastOut: "2026-12-15T07:00:00Z",
    });
    expect(effectiveToday(today(null), events.slice(0, 1)).openSince).toBe("2026-12-15T03:00:00Z");
    expect(
      effectiveToday(today("2026-12-15T03:00:00Z"), [events[1] as QueuedEvent]).openSince,
    ).toBeNull();
  });
});

describe("offline queue", () => {
  let storage: MemoryStorage;
  let queue: AttendanceQueue;
  beforeEach(() => {
    storage = new MemoryStorage();
    queue = new AttendanceQueue(storage, () => NOW);
  });
  const sent = (): SendResult => ({ result: "sent" });

  it("keeps an event across a restart", async () => {
    await queue.enqueue(event("one-0001"));
    const again = new AttendanceQueue(storage, () => NOW);
    await again.load();
    expect(again.pendingFor("u1").map((e) => e.clientId)).toEqual(["one-0001"]);
    expect(JSON.parse(storage.text ?? "{}").events).toHaveLength(1);
  });

  it("sends in the order it was made and empties the queue", async () => {
    await queue.enqueue(event("one-0001"));
    await queue.enqueue(
      event("two-0002", { kind: "check_out", recordedAt: "2026-12-15T10:00:00Z" }),
    );
    const order: string[] = [];
    const outcome = await queue.flush("u1", async (e) => {
      order.push(`${e.kind}:${e.clientId}`);
      return sent();
    });
    expect(order).toEqual(["check_in:one-0001", "check_out:two-0002"]);
    expect(outcome).toEqual({ sent: 2, refused: 0, waiting: 0 });
    expect(JSON.parse(storage.text ?? "{}").events).toEqual([]);
  });

  it("stops at the first event that cannot be sent yet and keeps the rest", async () => {
    await queue.enqueue(event("one-0001"));
    await queue.enqueue(event("two-0002", { kind: "check_out" }));
    const send = jest.fn(async (): Promise<SendResult> => ({ result: "retry" }));
    const outcome = await queue.flush("u1", send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ sent: 0, refused: 0, waiting: 2 });
  });

  it("moves a refused event to the notices and carries on", async () => {
    await queue.enqueue(event("one-0001"));
    await queue.enqueue(event("two-0002", { kind: "check_out" }));
    const outcome = await queue.flush("u1", async (e) =>
      e.clientId === "one-0001"
        ? { result: "refused", message: "You are already checked in." }
        : sent(),
    );
    expect(outcome).toEqual({ sent: 1, refused: 1, waiting: 0 });
    expect(queue.rejectedFor("u1")).toMatchObject([
      { clientId: "one-0001", message: "You are already checked in." },
    ]);
    await queue.dismiss("one-0001");
    expect(queue.rejectedFor("u1")).toEqual([]);
    expect(JSON.parse(storage.text ?? "{}").rejected).toEqual([]);
  });

  it("never sends another person's events", async () => {
    await queue.enqueue(event("mine-0001"));
    await queue.enqueue(event("theirs-02", { userId: "u2" }));
    const ids: string[] = [];
    await queue.flush("u1", async (e) => {
      ids.push(e.clientId);
      return sent();
    });
    expect(ids).toEqual(["mine-0001"]);
    expect(queue.pendingFor("u2").map((e) => e.clientId)).toEqual(["theirs-02"]);
  });

  it("drops an event older than the server accepts", async () => {
    const old = new Date(NOW - MAX_AGE_MS - 1000).toISOString();
    const fresh = new Date(NOW - 1000).toISOString();
    storage.text = JSON.stringify({
      events: [event("old-00001", { recordedAt: old }), event("new-00001", { recordedAt: fresh })],
      rejected: [],
    });
    await queue.load();
    expect(queue.pendingFor("u1").map((e) => e.clientId)).toEqual(["new-00001"]);
  });

  it("starts empty from a damaged file", async () => {
    storage.text = "{not json";
    await queue.load();
    expect(queue.snapshot()).toEqual({ events: [], rejected: [] });
    storage.text = JSON.stringify({
      events: [{ nonsense: true }, event("ok-000001")],
      rejected: "x",
    });
    const again = new AttendanceQueue(storage, () => NOW);
    await again.load();
    expect(again.pendingFor("u1")).toHaveLength(1);
  });

  it("shares one run between two flushes at once", async () => {
    await queue.enqueue(event("one-0001"));
    const send = jest.fn(async (): Promise<SendResult> => sent());
    const [a, b] = await Promise.all([queue.flush("u1", send), queue.flush("u1", send)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
  });

  it("keeps working in memory when the disk refuses a write", async () => {
    storage.failWrites = true;
    await queue.enqueue(event("one-0001"));
    expect(queue.pendingFor("u1")).toHaveLength(1);
  });

  it("tells a listener when it changes", async () => {
    const listener = jest.fn();
    const stop = queue.subscribe(listener);
    await queue.enqueue(event("one-0001"));
    expect(listener).toHaveBeenCalled();
    stop();
    listener.mockClear();
    await queue.enqueue(event("two-0002"));
    expect(listener).not.toHaveBeenCalled();
  });

  it("makes client IDs the server accepts", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newClientId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9._:-]{8,64}$/);
  });
});
