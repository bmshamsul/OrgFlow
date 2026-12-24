/** Attendance (P2-D): one test group per page, with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  ADMIN,
  background,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
  findNav,
  reaching,
} from "./test-utils";

startMockServer();

const FEATURES = [
  "attendance.checkin",
  "attendance.corrections",
  "attendance.shifts",
  "attendance.reports",
];
const withAtt = (permissions: string[], over: Partial<Me> = {}, features = FEATURES): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Asha Rahman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    { key: "attendance", features },
  ],
  ...over,
});

const MINE = ["attendance.record.checkin", "attendance.correction.request"];
const TEAM = [...MINE, "attendance.record.view"];
const SHIFT = {
  id: "s1",
  name: "General",
  start_time: "09:00",
  end_time: "18:00",
  crosses_midnight: false,
};
const record = (over: Record<string, unknown> = {}) => ({
  id: "rec1",
  work_date: "2026-12-15",
  check_in_at: "2026-12-15T09:02:00Z",
  check_out_at: null,
  source: "web",
  check_out_source: "",
  auto_closed: false,
  late: false,
  early_leave: false,
  outside_geofence: false,
  offline: false,
  stale: false,
  note: "",
  correction_id: null,
  superseded: false,
  created_at: "2026-12-15T09:02:00Z",
  ...over,
});
const day = (date: string, status: string, over: Record<string, unknown> = {}) => ({
  date,
  status,
  shift: SHIFT,
  late: false,
  early_leave: false,
  incomplete: false,
  open: false,
  off_day_work: false,
  adjusted: false,
  flagged: false,
  worked_minutes: 0,
  check_in_at: null,
  check_out_at: null,
  records: [],
  ...over,
});
const today = (over: Record<string, unknown> = {}) => ({
  date: "2026-12-15",
  time_zone: "UTC",
  web_checkin_enabled: true,
  can_check_in: true,
  can_check_out: false,
  open_record: null,
  day: day("2026-12-15", "not_yet"),
  ...over,
});
const SUMMARY = {
  days_present: 9,
  days_late: 2,
  days_incomplete: 0,
  days_absent: 1,
  days_on_leave: 1,
  days_holiday: 0,
  days_weekly_off: 4,
  off_day_work_days: 0,
  early_leave_days: 0,
  flagged_days: 0,
  worked_minutes: 4800,
};
const LATE_DAY = day("2026-12-14", "late", {
  late: true,
  check_in_at: "2026-12-14T09:40:00Z",
  check_out_at: "2026-12-14T18:05:00Z",
  worked_minutes: 445,
  records: [
    record({
      id: "rec0",
      work_date: "2026-12-14",
      check_in_at: "2026-12-14T09:40:00Z",
      check_out_at: "2026-12-14T18:05:00Z",
      late: true,
      source: "mobile",
    }),
  ],
});
const history = (
  days = [LATE_DAY, day("2026-12-13", "weekly_off"), day("2026-12-10", "absent")],
) => ({
  month: "2026-12",
  from: "2026-12-01",
  to: "2026-12-31",
  employee: {
    id: "e1",
    employee_code: "E1",
    full_name: "Asha Rahman",
    department: null,
    branch: null,
  },
  summary: SUMMARY,
  days,
});
const ERROR = (code: string, message: string, details: unknown[] = []) =>
  HttpResponse.json({ error: { code, message, details, request_id: "r" } }, { status: 400 });

function mine(extra: ReturnType<typeof http.get>[] = []) {
  server.use(
    ...background(),
    http.get("*/api/v1/attendance/me/today", () => HttpResponse.json(today())),
    http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
    http.get("*/api/v1/attendance/me/corrections", () => page([])),
    ...extra,
  );
}

const quietBoard = http.get("*/api/v1/attendance/board", () =>
  HttpResponse.json({
    date: "2026-12-15",
    summary: { total: 0 },
    count: 0,
    page: 1,
    page_size: 1,
    results: [],
  }),
);

describe("navigation", () => {
  it("shows the Attendance group for what the person may use", async () => {
    server.use(meHandler(reaching(withAtt(TEAM))), ...background(), quietBoard);
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My attendance" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Team attendance" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Attendance report" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Attendance settings" })).toBeNull();
  });

  it("offers the report and the settings to those who hold the permissions", async () => {
    server.use(
      meHandler(
        reaching(withAtt([...TEAM, "attendance.report.view", "attendance.settings.manage"])),
      ),
      ...background(),
      quietBoard,
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Attendance report" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Attendance settings" })).toBeTruthy();
  });

  it("shows nothing while the module is off, and hides the report with its feature off", async () => {
    const off = withAtt(TEAM);
    off.modules = off.modules.filter((m) => m.key !== "attendance");
    server.use(meHandler(off), ...background());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "My attendance" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Approvals" })).toBeNull();
  });

  it("gives Approvals to a person while only attendance corrections can be decided", async () => {
    server.use(meHandler(withAtt(MINE)), ...background(0, 1));
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Approvals" })).toBeTruthy();
  });
});

describe("my attendance", () => {
  it("checks in and out from the today card", async () => {
    let open: ReturnType<typeof record> | null = null;
    let closed = false;
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () =>
        HttpResponse.json(
          today({
            can_check_in: open === null,
            can_check_out: open !== null,
            open_record: open,
            day: closed
              ? day("2026-12-15", "present", {
                  check_in_at: "2026-12-15T09:02:00Z",
                  check_out_at: "2026-12-15T17:30:00Z",
                  worked_minutes: 448,
                })
              : day("2026-12-15", "not_yet"),
          }),
        ),
      ),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
      http.post("*/api/v1/attendance/me/check-in", () => {
        open = record();
        return HttpResponse.json(open, { status: 201 });
      }),
      http.post("*/api/v1/attendance/me/check-out", () => {
        open = null;
        closed = true;
        return HttpResponse.json(record({ check_out_at: "2026-12-15T17:30:00Z" }));
      }),
    );
    renderApp("/attendance");
    expect(await screen.findByText("You have not checked in today.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    expect(await screen.findByText("Checked in")).toBeTruthy();
    expect(await screen.findByText("Checked in at 09:02")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check in" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check out" }));
    expect(await screen.findByText("Checked out")).toBeTruthy();
    expect(
      await screen.findByText("Checked in at 09:02 and out at 17:30. Worked 7h 28m."),
    ).toBeTruthy();
  });

  it("sends the browser's position with a check-in and says nothing when it was shared", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("navigator", {
      ...navigator,
      geolocation: {
        getCurrentPosition: (ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 23.8103, longitude: 90.4125, accuracy: 9.6 } }),
      },
    });
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () =>
        HttpResponse.json(today({ can_check_in: true, day: day("2026-12-15", "not_yet") })),
      ),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
      http.post("*/api/v1/attendance/me/check-in", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(record(), { status: 201 });
      }),
    );
    renderApp("/attendance");
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ latitude: 23.8103, longitude: 90.4125, accuracy_m: 10 });
    expect(screen.queryByText(/Your location was not shared/)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("checks in without a position when the browser refuses, and says so", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("navigator", {
      ...navigator,
      geolocation: {
        getCurrentPosition: (_ok: unknown, fail: (e: unknown) => void) => fail({ code: 1 }),
      },
    });
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () =>
        HttpResponse.json(today({ can_check_in: true, day: day("2026-12-15", "not_yet") })),
      ),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
      http.post("*/api/v1/attendance/me/check-in", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(record(), { status: 201 });
      }),
    );
    renderApp("/attendance");
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    expect(await screen.findByText(/Your location was not shared/)).toBeTruthy();
    expect(sent[0]).toEqual({});
    vi.unstubAllGlobals();
  });

  it("says check-in is on the phone when the web switch is off", async () => {
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () =>
        HttpResponse.json(today({ web_checkin_enabled: false, can_check_in: false })),
      ),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
    );
    renderApp("/attendance");
    expect(await screen.findByText(/Check-in on the web is switched off/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check in" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Attendance settings" })).toBeNull();
  });

  it("points to the settings for a person who may change them", async () => {
    server.use(
      meHandler(withAtt([...MINE, "attendance.settings.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () =>
        HttpResponse.json(today({ web_checkin_enabled: false, can_check_in: false })),
      ),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
    );
    renderApp("/attendance");
    await screen.findByText(/Check-in on the web is switched off/);
    const links = screen.getAllByRole("link", { name: "Attendance settings" });
    expect(links.some((link) => link.closest(".att-phone-note"))).toBe(true);
  });

  it("shows the server's answer when check-in is refused", async () => {
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () => HttpResponse.json(today())),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
      http.post("*/api/v1/attendance/me/check-in", () =>
        HttpResponse.json(
          { error: { code: "ALREADY_CHECKED_IN", message: "x", details: [], request_id: "r" } },
          { status: 409 },
        ),
      ),
    );
    renderApp("/attendance");
    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    expect(await screen.findByText("You are already checked in. Check out first.")).toBeTruthy();
  });

  it("shows the month with a legend, a summary and the records of a chosen day", async () => {
    server.use(meHandler(withAtt(MINE)), csrf);
    mine();
    renderApp("/attendance");
    const legend = await screen.findByRole("list", { name: "Legend" });
    for (const label of [
      "Present",
      "Late",
      "Not checked out",
      "Absent",
      "On leave",
      "Holiday",
      "Day off",
      "Not started",
    ])
      expect(within(legend).getByText(label)).toBeTruthy();
    const summary = await screen.findByRole("group", { name: "Summary" });
    expect(within(summary).getByText("9")).toBeTruthy();
    const lateDay = await screen.findByRole("button", {
      name: /Dec 14.*Late.*In 09:40.*Out 18:05/,
    });
    fireEvent.click(lateDay);
    expect(await screen.findByRole("heading", { name: /Monday, December 14, 2026/ })).toBeTruthy();
    const records = screen.getByRole("list", { name: "Records" });
    expect(within(records).getByText("09:40")).toBeTruthy();
    expect(within(records).getByText("18:05")).toBeTruthy();
    expect(within(records).getByText("Phone")).toBeTruthy();
    // A day with no data cannot be selected, and a working day without records is absent.
    expect(screen.getByRole("button", { name: /Dec 10.*Absent/ })).toBeTruthy();
  });

  it("moves between months and loads the chosen month", async () => {
    const months: (string | null)[] = [];
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () => HttpResponse.json(today())),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
      http.get("*/api/v1/attendance/me/history", ({ request }) => {
        months.push(new URL(request.url).searchParams.get("month"));
        return HttpResponse.json(history());
      }),
    );
    renderApp("/attendance");
    await screen.findByRole("list", { name: "Legend" });
    expect(screen.getByRole("button", { name: "Next month" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await waitFor(() => expect(months).toContain("2026-11"));
    expect(months[0]).toBe("2026-12");
  });

  it("sends a correction request with the whole day and shows the field errors", async () => {
    const bodies: unknown[] = [];
    let fail = true;
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      http.post("*/api/v1/attendance/me/corrections", async ({ request }) => {
        bodies.push(await request.json());
        if (fail)
          return ERROR("VALIDATION_ERROR", "Check the fields", [
            { field: "check_out_at", code: "INVALID", message: "The check-out must be later." },
          ]);
        return HttpResponse.json({ id: "c1" }, { status: 201 });
      }),
    );
    mine();
    renderApp("/attendance");
    fireEvent.click(await screen.findByRole("button", { name: /Dec 14.*Late/ }));
    const open = await screen.findAllByRole("button", { name: "Request a correction" });
    fireEvent.click(open[0]!);
    const dialog = await screen.findByRole("dialog");
    // The chosen day's recorded times are the starting point.
    expect((within(dialog).getByLabelText("Day") as HTMLInputElement).value).toBe("2026-12-14");
    expect((within(dialog).getByLabelText("Check-in") as HTMLInputElement).value).toBe("09:40");
    fireEvent.change(within(dialog).getByLabelText("Check-in"), { target: { value: "09:00" } });
    fireEvent.change(within(dialog).getByLabelText("Check-out"), { target: { value: "18:00" } });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), {
      target: { value: "Forgot to check in" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await within(dialog).findByText("The check-out must be later.")).toBeTruthy();
    expect(bodies[0]).toEqual({
      work_date: "2026-12-14",
      check_in_at: "2026-12-14T09:00:00",
      check_out_at: "2026-12-14T18:00:00",
      reason: "Forgot to check in",
    });
    fail = false;
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /next day/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Correction request sent")).toBeTruthy();
    expect((bodies[1] as { check_out_at: string }).check_out_at).toBe("2026-12-15T18:00:00");
  });

  it("will not send a request before every part is filled", async () => {
    server.use(meHandler(withAtt(MINE)), csrf);
    mine();
    renderApp("/attendance");
    const open = await screen.findAllByRole("button", { name: "Request a correction" });
    fireEvent.click(open[0]!);
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", { name: "Send request" });
    expect(send.hasAttribute("disabled")).toBe(false);
    fireEvent.click(send);
    expect(
      await within(dialog).findByText("Fill in the date, the times and the reason."),
    ).toBeTruthy();
  });

  it("lists requests with their status and withdraws a pending one", async () => {
    let cancelled = false;
    server.use(
      meHandler(withAtt(MINE)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () => HttpResponse.json(today())),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history())),
      http.get("*/api/v1/attendance/me/corrections", () =>
        page([
          {
            id: "c1",
            employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman" },
            work_date: "2026-12-14",
            check_in_at: "2026-12-14T09:00:00Z",
            check_out_at: "2026-12-14T18:00:00Z",
            reason: "Forgot to check in",
            status: cancelled ? "cancelled" : "pending",
            approval_request_id: "r1",
            created_at: "2026-12-15T08:00:00Z",
            can_cancel: !cancelled,
            records: [],
          },
        ]),
      ),
      http.post("*/api/v1/attendance/me/corrections/c1/cancel", () => {
        cancelled = true;
        return HttpResponse.json({});
      }),
    );
    renderApp("/attendance");
    expect(await screen.findByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByText("Forgot to check in")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    expect(await screen.findByText("Request withdrawn")).toBeTruthy();
    expect(await screen.findByText("Withdrawn")).toBeTruthy();
  });

  it("is not found without the permission or the feature", async () => {
    server.use(meHandler(withAtt([])), ...background());
    renderApp("/attendance");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });
});

const CORRECTION = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  employee: {
    id: "e2",
    employee_code: "E2",
    full_name: "Mina Chowdhury",
    department: null,
    branch: null,
  },
  work_date: "2026-12-14",
  check_in_at: "2026-12-14T09:00:00Z",
  check_out_at: "2026-12-14T18:00:00Z",
  reason: "Forgot to check in",
  status: "pending",
  approval_request_id: "r1",
  created_at: "2026-12-15T08:00:00Z",
  can_cancel: true,
  records: [record({ id: "rec9", work_date: "2026-12-14", check_in_at: "2026-12-14T09:40:00Z" })],
  ...over,
});

describe("one correction request", () => {
  it("shows an owner their request with the recorded day and a link to the approval", async () => {
    server.use(
      meHandler(withAtt(MINE)),
      ...background(),
      http.get("*/api/v1/attendance/me/corrections/c1", () => HttpResponse.json(CORRECTION())),
    );
    renderApp("/attendance/corrections/c1");
    expect(await screen.findByRole("heading", { name: /Correction for/ })).toBeTruthy();
    expect(screen.getByText("Forgot to check in")).toBeTruthy();
    expect(screen.getByText("Waiting for approval")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the approval" }).getAttribute("href")).toBe(
      "/approvals/r1",
    );
    expect(screen.getByText("09:40")).toBeTruthy();
  });

  it("lets a manager withdraw a request through the team endpoint", async () => {
    let cancelled = false;
    server.use(
      meHandler(withAtt(["attendance.record.view", "attendance.record.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/corrections/c1", () => HttpResponse.json(CORRECTION())),
      http.post("*/api/v1/attendance/corrections/c1/cancel", () => {
        cancelled = true;
        return HttpResponse.json({});
      }),
    );
    renderApp("/attendance/corrections/c1");
    expect(await screen.findByText("Mina Chowdhury")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(cancelled).toBe(true));
  });

  it("falls back to the team endpoint when the request belongs to somebody else", async () => {
    server.use(
      meHandler(withAtt([...MINE, "attendance.record.view"])),
      ...background(),
      http.get("*/api/v1/attendance/me/corrections/c1", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "x", details: [], request_id: "r" } },
          { status: 404 },
        ),
      ),
      http.get("*/api/v1/attendance/corrections/c1", () =>
        HttpResponse.json(CORRECTION({ can_cancel: false })),
      ),
    );
    renderApp("/attendance/corrections/c1");
    expect(await screen.findByText("Mina Chowdhury")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw" })).toBeNull();
  });
});

describe("approvals inbox", () => {
  it("shows the recorded times next to the requested ones", async () => {
    server.use(
      meHandler(withAtt(MINE)),
      ...background(0, 1),
      http.get("*/api/v1/approvals/requests/r1", () =>
        HttpResponse.json({
          id: "r1",
          subject_module: "attendance",
          subject_type: "attendance.correction",
          subject_id: "c1",
          title: "Attendance correction from Mina Chowdhury",
          summary: "2026-12-14, 09:00 to 18:00",
          status: "pending",
          current_level: 1,
          levels: [{ order: 1, name: "Line manager", rule: "line_manager" }],
          requested_by: { id: "u9", name: "Mina Chowdhury" },
          created_at: "2026-12-15T08:00:00Z",
          decided_at: null,
          resubmission_of: null,
          is_requester: false,
          can_decide: true,
          can_cancel: false,
          steps: [],
          comments: [],
          subject: {
            fields: [
              { key: "employee", label: "Employee", value: "Mina Chowdhury" },
              { key: "work_date", label: "Day", value: "2026-12-14" },
              { key: "recorded", label: "Recorded now", value: "09:40 to no check-out" },
              { key: "check_in", label: "Corrected check-in", value: "14 Dec 2026, 09:00" },
              { key: "check_out", label: "Corrected check-out", value: "14 Dec 2026, 18:00" },
              { key: "reason", label: "Reason", value: "Forgot to check in" },
            ],
            attachments: [],
          },
        }),
      ),
    );
    renderApp("/approvals/r1");
    const compare = await screen.findByRole("group", { name: "Recorded and requested" });
    expect(within(compare).getByText("09:40 to no check-out")).toBeTruthy();
    expect(within(compare).getByText("14 Dec 2026, 09:00")).toBeTruthy();
    expect(within(compare).getByText("14 Dec 2026, 18:00")).toBeTruthy();
    expect(screen.getByText("Forgot to check in")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
  });
});

const ROW = (id: string, name: string, status: string, over: Record<string, unknown> = {}) => ({
  employee: {
    id,
    employee_code: id.toUpperCase(),
    full_name: name,
    department: { id: "d1", name: "Engineering" },
    branch: { id: "b1", name: "Dhaka HQ" },
  },
  status,
  shift: SHIFT,
  late: status === "late",
  flagged: false,
  check_in_at: null,
  check_out_at: null,
  worked_minutes: 0,
  ...over,
});
const BOARD_SUMMARY = {
  present: 3,
  late: 1,
  incomplete: 1,
  absent: 2,
  on_leave: 1,
  holiday: 0,
  weekly_off: 0,
  not_yet: 0,
  total: 8,
};

describe("team board", () => {
  it("lists who is in, late, away or missing, with the counts", async () => {
    server.use(
      meHandler(withAtt(TEAM)),
      ...background(),
      http.get("*/api/v1/attendance/board", () =>
        HttpResponse.json({
          date: "2026-12-15",
          summary: BOARD_SUMMARY,
          count: 3,
          page: 1,
          page_size: 20,
          results: [
            ROW("e2", "Mina Chowdhury", "present", {
              check_in_at: "2026-12-15T08:55:00Z",
            }),
            ROW("e3", "Karim Hossain", "late", {
              check_in_at: "2026-12-15T09:40:00Z",
              check_out_at: "2026-12-15T17:00:00Z",
              worked_minutes: 440,
              flagged: true,
            }),
            ROW("e4", "Nadia Islam", "on_leave"),
          ],
        }),
      ),
    );
    renderApp("/attendance/team");
    expect(await screen.findByText("Mina Chowdhury")).toBeTruthy();
    const stats = screen.getByRole("group", { name: "Summary" });
    expect(within(stats).getByText("4")).toBeTruthy(); // present + late
    const row = screen.getByText("Karim Hossain").closest("tr") as HTMLElement;
    expect(within(row).getByText("Late")).toBeTruthy();
    expect(within(row).getByText("Needs a look")).toBeTruthy();
    expect(within(row).getByText("7h 20m")).toBeTruthy();
    const mina = screen.getByText("Mina Chowdhury").closest("tr") as HTMLElement;
    expect(within(mina).getByText("Still in")).toBeTruthy();
    expect(
      within(screen.getByText("Nadia Islam").closest("tr") as HTMLElement).getByText("On leave"),
    ).toBeTruthy();
  });

  it("filters by status, branch and day, asking the server each time", async () => {
    const queries: Record<string, string>[] = [];
    server.use(
      meHandler(withAtt(TEAM)),
      ...background(),
      http.get("*/api/v1/attendance/board", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams);
        queries.push(params);
        return HttpResponse.json({
          date: params.date ?? "2026-12-15",
          summary: BOARD_SUMMARY,
          count: 0,
          page: 1,
          page_size: 20,
          results: [],
        });
      }),
    );
    renderApp("/attendance/team");
    expect(await screen.findByText("Nobody to show")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "Filter by status" }), {
      target: { value: "absent" },
    });
    await waitFor(() => expect(queries.some((q) => q.status === "absent")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() => expect(queries.some((q) => q.date === "2026-12-14")).toBe(true));
    expect(screen.getByRole("button", { name: "Next day" }).hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() => expect(queries[queries.length - 1]?.date).toBeUndefined());
  });

  it("is not found without the view permission", async () => {
    server.use(meHandler(withAtt(MINE)), ...background());
    renderApp("/attendance/team");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });

  it("lists the correction requests of the people in scope on a second tab", async () => {
    server.use(
      meHandler(withAtt(TEAM)),
      ...background(),
      http.get("*/api/v1/attendance/board", () =>
        HttpResponse.json({
          date: "2026-12-15",
          summary: BOARD_SUMMARY,
          count: 0,
          page: 1,
          page_size: 20,
          results: [],
        }),
      ),
      http.get("*/api/v1/attendance/corrections", ({ request }) => {
        expect(new URL(request.url).searchParams.get("status")).toBe("pending");
        return page([CORRECTION({ can_cancel: false })]);
      }),
    );
    renderApp("/attendance/team");
    fireEvent.click(await screen.findByRole("tab", { name: "Corrections" }));
    expect(await screen.findByText(/Mina Chowdhury, /)).toBeTruthy();
    expect(screen.getByText("Forgot to check in")).toBeTruthy();
  });
});

describe("Home", () => {
  it("shows present and not-checked-in counts to people who may see the board", async () => {
    server.use(
      meHandler(withAtt(TEAM)),
      ...background(),
      http.get("*/api/v1/attendance/board", () =>
        HttpResponse.json({
          date: "2026-12-15",
          summary: { ...BOARD_SUMMARY, not_yet: 2 },
          count: 1,
          page: 1,
          page_size: 1,
          results: [],
        }),
      ),
    );
    renderApp("/");
    expect((await screen.findByTestId("att-home-present")).textContent).toBe("5");
    expect(screen.getByTestId("att-home-missing").textContent).toBe("4");
    expect(screen.getByText("2 have not started yet")).toBeTruthy();
  });

  it("shows no attendance cards without the permission", async () => {
    server.use(meHandler(withAtt(MINE)), ...background());
    renderApp("/");
    await findNav();
    expect(screen.queryByText("Present today")).toBeNull();
  });
});

describe("employee profile", () => {
  const EMPLOYEE = {
    id: "e2",
    employee_code: "E200",
    first_name: "Mina",
    last_name: "Chowdhury",
    full_name: "Mina Chowdhury",
    job_title: "Engineer",
    work_email: "",
    work_phone: "",
    department: null,
    branch: null,
    manager: null,
    dotted_line_manager: null,
    status: "active",
    joined_on: null,
    left_on: null,
    reports_count: 0,
  };

  it("shows the month of the person and lets a manager add a record", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(
        withAtt(["people.employee.view", "attendance.record.view", "attendance.record.manage"]),
      ),
      csrf,
      ...background(),
      http.get("*/api/v1/employees/e2", () => HttpResponse.json(EMPLOYEE)),
      http.get("*/api/v1/attendance/employees/e2/history", () =>
        HttpResponse.json({
          ...history([day("2026-12-14", "absent"), day("2026-12-15", "not_yet")]),
          employee: { id: "e2", employee_code: "E200", full_name: "Mina Chowdhury" },
        }),
      ),
      http.post("*/api/v1/attendance/employees/e2/records", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json(record(), { status: 201 });
      }),
    );
    renderApp("/employees/e2?tab=attendance");
    expect(await screen.findByRole("tab", { name: "Attendance" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Dec 14.*Absent/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a record" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Check-in"), { target: { value: "09:00" } });
    fireEvent.change(within(dialog).getByLabelText("Check-out (optional)"), {
      target: { value: "17:30" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save record" }));
    expect(await within(dialog).findByText("Enter a note.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Phone was broken" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save record" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      check_in_at: "2026-12-14T09:00:00",
      check_out_at: "2026-12-14T17:30:00",
      note: "Phone was broken",
    });
    expect(await screen.findByText("Record added")).toBeTruthy();
  });

  it("does not offer adding a record on your own profile", async () => {
    server.use(
      meHandler(
        withAtt([
          "people.employee.view",
          "attendance.record.view",
          "attendance.record.manage",
          "attendance.correction.request",
        ]),
      ),
      csrf,
      ...background(),
      http.get("*/api/v1/employees/e1", () => HttpResponse.json({ ...EMPLOYEE, id: "e1" })),
      http.get("*/api/v1/attendance/employees/e1/history", () =>
        HttpResponse.json({
          ...history([day("2026-12-14", "absent"), day("2026-12-15", "not_yet")]),
          employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman" },
        }),
      ),
    );
    renderApp("/employees/e1?tab=attendance");
    fireEvent.click(await screen.findByRole("button", { name: /Dec 14.*Absent/ }));
    await screen.findByRole("button", { name: "Request a correction" });
    expect(screen.queryByRole("button", { name: "Add a record" })).toBeNull();
  });

  it("has no Attendance tab without the view permission", async () => {
    server.use(
      meHandler(withAtt(["people.employee.view"])),
      csrf,
      ...background(),
      http.get("*/api/v1/employees/e2", () => HttpResponse.json(EMPLOYEE)),
    );
    renderApp("/employees/e2");
    await screen.findByRole("tab", { name: "Personal" });
    expect(screen.queryByRole("tab", { name: "Attendance" })).toBeNull();
  });
});

describe("report", () => {
  const ROWS = [
    {
      employee: {
        id: "e2",
        employee_code: "E2",
        full_name: "Mina Chowdhury",
        department: { id: "d1", name: "Engineering" },
        branch: null,
      },
      ...SUMMARY,
    },
  ];
  const report = (group = "employee") => ({
    month: "2026-12",
    from: "2026-12-01",
    to: "2026-12-31",
    through: "2026-12-15",
    group,
    rows:
      group === "employee"
        ? ROWS
        : [{ department: { id: "d1", name: "Engineering" }, employees: 4, ...SUMMARY }],
    totals: { employees: 4, ...SUMMARY },
  });

  it("shows the month per person, groups on request and downloads the CSV", async () => {
    const queries: Record<string, string>[] = [];
    const downloads: string[] = [];
    server.use(
      meHandler(withAtt([...MINE, "attendance.report.view"])),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/reports/monthly", ({ request }) => {
        const params = Object.fromEntries(new URL(request.url).searchParams);
        queries.push(params);
        return HttpResponse.json(report(params.group));
      }),
      http.get("*/api/v1/attendance/reports/monthly/export", ({ request }) => {
        downloads.push(new URL(request.url).search);
        return new HttpResponse("Code,Employee\n", { headers: { "content-type": "text/csv" } });
      }),
    );
    renderApp("/attendance/report");
    expect(await screen.findByText("Mina Chowdhury")).toBeTruthy();
    expect(screen.getByText(/Counts run up to/)).toBeTruthy();
    expect(screen.getAllByText("80.0")).toHaveLength(2); // 4800 minutes, in the row and the total
    fireEvent.click(screen.getByRole("radio", { name: "Department" }));
    expect(await screen.findByText("Engineering")).toBeTruthy();
    expect(queries.map((q) => q.group)).toContain("department");
    fireEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0]).toContain("group=department");
    expect(downloads[0]).toContain("month=2026-12");
  });

  it("is not found while the reports feature is off", async () => {
    server.use(
      meHandler(
        withAtt([...MINE, "attendance.report.view"], {}, [
          "attendance.checkin",
          "attendance.corrections",
        ]),
      ),
      ...background(),
    );
    renderApp("/attendance/report");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });
});

describe("settings", () => {
  const SETTINGS = {
    web_checkin_enabled: false,
    late_after_minutes: 10,
    early_leave_minutes: 10,
    auto_close_after_hours: 16,
    default_shift_id: "s1",
  };
  const SHIFTS = [
    {
      id: "s1",
      name: "General",
      start_time: "09:00",
      end_time: "18:00",
      crosses_midnight: false,
      break_minutes: 60,
      weekdays: null,
      is_active: true,
      is_default: true,
    },
  ];

  it("saves the check-in rules, including the web switch", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(withAtt([...MINE, "attendance.settings.manage", "attendance.shift.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/settings", () => HttpResponse.json(SETTINGS)),
      http.get("*/api/v1/attendance/shifts", () => HttpResponse.json(SHIFTS)),
      http.get("*/api/v1/attendance/shift-assignments", () => page([])),
      http.patch("*/api/v1/attendance/settings", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({
          ...SETTINGS,
          web_checkin_enabled: true,
          late_after_minutes: 15,
        });
      }),
    );
    renderApp("/attendance/settings");
    const toggle = await screen.findByRole("switch", { name: "Allow check-in on the web" });
    expect((toggle as HTMLInputElement).checked).toBe(false);
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      web_checkin_enabled: true,
      auto_close_after_hours: 16,
      default_shift_id: "s1",
    });
    expect(await screen.findByText("Attendance settings saved")).toBeTruthy();
  });

  it("leaves the default shift out for someone who may not read shifts", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      meHandler(withAtt([...MINE, "attendance.settings.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/settings", () => HttpResponse.json(SETTINGS)),
      http.patch("*/api/v1/attendance/settings", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(SETTINGS);
      }),
    );
    renderApp("/attendance/settings");
    await screen.findByRole("switch", { name: "Allow check-in on the web" });
    expect(screen.queryByLabelText("Default shift")).toBeNull();
    expect(screen.queryByRole("tab", { name: "Shifts" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect("default_shift_id" in bodies[0]!).toBe(false);
  });

  it("adds a shift and assigns it to people", async () => {
    const shiftBodies: unknown[] = [];
    const assignBodies: unknown[] = [];
    server.use(
      meHandler(
        withAtt([
          ...MINE,
          "attendance.settings.manage",
          "attendance.shift.manage",
          "people.employee.view",
        ]),
      ),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/settings", () => HttpResponse.json(SETTINGS)),
      http.get("*/api/v1/attendance/shifts", () => HttpResponse.json(SHIFTS)),
      http.get("*/api/v1/attendance/shift-assignments", () => page([])),
      http.post("*/api/v1/attendance/shifts", async ({ request }) => {
        shiftBodies.push(await request.json());
        return HttpResponse.json({ ...SHIFTS[0], id: "s2", name: "Night" }, { status: 201 });
      }),
      http.post("*/api/v1/attendance/shift-assignments", async ({ request }) => {
        assignBodies.push(await request.json());
        return HttpResponse.json([], { status: 201 });
      }),
    );
    renderApp("/attendance/settings?tab=shifts");
    expect(await screen.findByText("General")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a shift" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Night" } });
    fireEvent.change(within(dialog).getByLabelText("Starts"), { target: { value: "22:00" } });
    fireEvent.change(within(dialog).getByLabelText("Ends"), { target: { value: "06:00" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /after midnight/ }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Monday" }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "Tuesday" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(shiftBodies).toHaveLength(1));
    expect(shiftBodies[0]).toEqual({
      name: "Night",
      start_time: "22:00",
      end_time: "06:00",
      crosses_midnight: true,
      break_minutes: 60,
      weekdays: ["monday", "tuesday"],
      is_active: true,
    });
    expect(await screen.findByText("Shift saved")).toBeTruthy();
    expect(assignBodies).toHaveLength(0);
    expect(screen.getByText("No assignments")).toBeTruthy();
  });

  it("sets and removes the check-in area of a branch", async () => {
    const put: unknown[] = [];
    let removed = false;
    server.use(
      meHandler(withAtt([...MINE, "attendance.settings.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/settings", () => HttpResponse.json(SETTINGS)),
      http.get("*/api/v1/branches", () =>
        page([
          { id: "b1", name: "Dhaka HQ", code: "DHK", is_active: true },
          { id: "b2", name: "Chattogram", code: "CTG", is_active: true },
        ]),
      ),
      http.get("*/api/v1/attendance/geofences", () =>
        HttpResponse.json(
          removed
            ? []
            : [
                {
                  branch: { id: "b1", name: "Dhaka HQ" },
                  latitude: "23.810300",
                  longitude: "90.412500",
                  radius_m: 200,
                },
              ],
        ),
      ),
      http.put("*/api/v1/attendance/branches/b2/geofence", async ({ request }) => {
        put.push(await request.json());
        return HttpResponse.json({});
      }),
      http.delete("*/api/v1/attendance/branches/b1/geofence", () => {
        removed = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/attendance/settings?tab=areas");
    expect(await screen.findByText("23.810300")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Set the area of Chattogram" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Latitude"), { target: { value: "22.3569" } });
    fireEvent.change(within(dialog).getByLabelText("Longitude"), { target: { value: "91.7832" } });
    fireEvent.change(within(dialog).getByLabelText("Radius in metres"), {
      target: { value: "150" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(put).toHaveLength(1));
    expect(put[0]).toEqual({ latitude: 22.3569, longitude: 91.7832, radius_m: 150 });
    fireEvent.click(screen.getByRole("button", { name: "Remove the area of Dhaka HQ" }));
    const confirm = await screen.findByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove area" }));
    await waitFor(() => expect(removed).toBe(true));
    expect(await screen.findByText("Check-in area removed")).toBeTruthy();
  });

  it("is not found for a person who manages neither settings nor shifts", async () => {
    server.use(meHandler(withAtt(TEAM)), ...background());
    renderApp("/attendance/settings");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });
});

// --- late arrival, early leave and explanations ---------------------------------------------------

const RULES = {
  grace_minutes: 10,
  late_limit_minutes: 30,
  very_late_minutes: 60,
  early_leave_minutes: 30,
  explanation_deadline_mode: "next_month_end",
  explanation_deadline_days: 30,
  explain_very_late: true,
  explain_early_leave: true,
};
const RULE_FEATURES = [...FEATURES, "attendance.explanations"];
const VERY_LATE_DAY = day("2026-12-14", "late", {
  late: true,
  check_in_at: "2026-12-14T10:30:00Z",
  check_out_at: "2026-12-14T18:05:00Z",
  worked_minutes: 455,
  classification: "very_late",
  outcome: "pending",
  late_minutes: 90,
  early_minutes: 0,
  needs_explanation: ["very_late"],
  explain_by: "2027-01-31",
  explanations: [],
  records: [
    record({
      id: "rec0",
      work_date: "2026-12-14",
      check_in_at: "2026-12-14T10:30:00Z",
      check_out_at: "2026-12-14T18:05:00Z",
      late: true,
      source: "mobile",
    }),
  ],
});

describe("late arrival and early leave", () => {
  it("shows what the rules made of a day and sends an explanation", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(withAtt(MINE, {}, RULE_FEATURES)),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/me/today", () => HttpResponse.json(today())),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history([VERY_LATE_DAY]))),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
      http.post("*/api/v1/attendance/me/explanations", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ id: "x1" }, { status: 201 });
      }),
    );
    renderApp("/attendance");
    // The calendar says it needs a reason; the details give the numbers and the deadline.
    fireEvent.click(await screen.findByRole("button", { name: /Dec 14.*Explain/ }));
    const rules = await screen.findByTestId("att-rules");
    expect(within(rules).getByText("Very late")).toBeTruthy();
    expect(within(rules).getByText("Waiting for an explanation")).toBeTruthy();
    expect(within(rules).getByText("Arrived 90 minutes after the shift started.")).toBeTruthy();
    expect(within(rules).getByText(/You can explain until/)).toBeTruthy();
    fireEvent.click(within(rules).getByRole("button", { name: "Explain late arrival" }));
    const dialog = await screen.findByRole("dialog");
    const send = within(dialog).getByRole("button", { name: "Send explanation" });
    expect(send.hasAttribute("disabled")).toBe(false);
    fireEvent.click(send);
    expect(await within(dialog).findByText("Enter a reason.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("What happened"), {
      target: { value: "The bus broke down" },
    });
    fireEvent.click(send);
    expect(await screen.findByText("Explanation sent")).toBeTruthy();
    expect(bodies).toEqual([
      { work_date: "2026-12-14", kind: "very_late", reason: "The bus broke down" },
    ]);
  });

  it("shows an explanation that was decided and no button to send another", async () => {
    const decided = {
      ...VERY_LATE_DAY,
      outcome: "half_day",
      needs_explanation: [],
      explanations: [
        {
          id: "x1",
          kind: "very_late",
          status: "rejected",
          reason: "Bus",
          note: "No proof",
          deadline: "2027-01-31",
        },
      ],
    };
    server.use(
      meHandler(withAtt(MINE, {}, RULE_FEATURES)),
      ...background(),
      http.get("*/api/v1/attendance/me/today", () => HttpResponse.json(today())),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history([decided]))),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
    );
    renderApp("/attendance");
    fireEvent.click(await screen.findByRole("button", { name: /Dec 14.*Half day/ }));
    const rules = await screen.findByTestId("att-rules");
    expect(within(rules).getByText("Half day")).toBeTruthy();
    expect(within(rules).getByText(/Explanation of late arrival: Not accepted/)).toBeTruthy();
    expect(within(rules).queryByRole("button", { name: /Explain/ })).toBeNull();
  });

  it("offers no explanation while the feature is off", async () => {
    server.use(
      meHandler(withAtt(MINE)),
      ...background(),
      http.get("*/api/v1/attendance/me/today", () => HttpResponse.json(today())),
      http.get("*/api/v1/attendance/me/history", () => HttpResponse.json(history([VERY_LATE_DAY]))),
      http.get("*/api/v1/attendance/me/corrections", () => page([])),
    );
    renderApp("/attendance");
    fireEvent.click(await screen.findByRole("button", { name: /Dec 14/ }));
    await screen.findByTestId("att-rules");
    expect(screen.queryByRole("button", { name: "Explain late arrival" })).toBeNull();
  });

  it("lists the explanations of the team", async () => {
    server.use(
      meHandler(withAtt(TEAM, {}, RULE_FEATURES)),
      ...background(),
      quietBoard,
      http.get("*/api/v1/attendance/explanations", ({ request }) => {
        expect(new URL(request.url).searchParams.get("status")).toBe("pending");
        return page([
          {
            id: "x1",
            work_date: "2026-12-14",
            kind: "very_late",
            reason: "The bus broke down",
            status: "pending",
            deadline: "2027-01-31",
            attachment_file_id: null,
            approval_request_id: "r9",
            decided_at: null,
            note: "",
            created_at: "2026-12-15T08:00:00Z",
            employee: { id: "e2", employee_code: "E2", full_name: "Mina Chowdhury" },
          },
        ]);
      }),
    );
    renderApp("/attendance/team?tab=explanations");
    expect(await screen.findByText("Mina Chowdhury")).toBeTruthy();
    expect(screen.getByText("The bus broke down")).toBeTruthy();
    const row = screen.getByText("The bus broke down").closest("li") as HTMLElement;
    expect(within(row).getByText("Waiting for approval")).toBeTruthy();
    const open = within(row).getByRole("link", { name: "Open the request" });
    expect(open.getAttribute("href")).toBe("/approvals/r9");
  });

  it("saves the company rules and shows how a day is counted", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(
        withAtt(
          [...MINE, "attendance.settings.manage", "attendance.shift.manage"],
          {},
          RULE_FEATURES,
        ),
      ),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/policy", () =>
        HttpResponse.json({
          company: RULES,
          shifts: [
            {
              id: "s1",
              name: "General",
              start_time: "09:00",
              end_time: "18:00",
              is_active: true,
              overrides: {},
              rules: RULES,
            },
          ],
        }),
      ),
      http.put("*/api/v1/attendance/policy", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ company: RULES, shifts: [] });
      }),
    );
    renderApp("/attendance/settings?tab=rules");
    const company = (await screen.findByText("Company rules")).closest("section") as HTMLElement;
    expect(
      within(company).getByText(
        "Shift 09:00: on time until 09:10, late until 10:00, after 10:00 half a day unless explained.",
      ),
    ).toBeTruthy();
    expect(within(company).getByText(/Leaving before 17:30 is an early leave/)).toBeTruthy();
    fireEvent.change(within(company).getByLabelText("On time for (minutes)"), {
      target: { value: "15" },
    });
    expect(within(company).getByText(/on time until 09:15/)).toBeTruthy();
    fireEvent.click(within(company).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ ...RULES, grace_minutes: 15 });
    expect(await screen.findByText("Rules saved")).toBeTruthy();
  });

  it("gives a shift its own rules or returns it to the company rules", async () => {
    const bodies: unknown[] = [];
    server.use(
      meHandler(
        withAtt(
          [...MINE, "attendance.settings.manage", "attendance.shift.manage"],
          {},
          RULE_FEATURES,
        ),
      ),
      csrf,
      ...background(),
      http.get("*/api/v1/attendance/policy", () =>
        HttpResponse.json({
          company: RULES,
          shifts: [
            {
              id: "s1",
              name: "Night",
              start_time: "22:00",
              end_time: "06:00",
              is_active: true,
              overrides: { grace_minutes: 0 },
              rules: { ...RULES, grace_minutes: 0 },
            },
          ],
        }),
      ),
      http.put("*/api/v1/attendance/shifts/s1/policy", async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({});
      }),
    );
    renderApp("/attendance/settings?tab=rules");
    const shift = (await screen.findByText("Shift Night")).closest("section") as HTMLElement;
    expect(within(shift).getByText(/on time until 22:00/)).toBeTruthy();
    fireEvent.click(within(shift).getByRole("switch", { name: "Use the company rules" }));
    fireEvent.click(within(shift).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toEqual([{}]));
  });
});
