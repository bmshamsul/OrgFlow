/** Redesign slice 1: account menu, Home personal panel and to-dos, profile header and tabs. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  background,
  csrf,
  meHandler,
  page,
  renderApp,
  server,
  startMockServer,
  withLeave,
} from "./test-utils";

startMockServer();

const OWN = ["own"];
const STAFF: Record<string, string[]> = {
  "people.employee.view": OWN,
  "leave.application.apply": OWN,
  "attendance.record.checkin": OWN,
  "messaging.message.send": OWN,
  "tasks.task.create": OWN,
};
const ATT = ["attendance.checkin"];
const TASKS = ["tasks.tasks"];

const staff = (over: Partial<Me> = {}): Me =>
  withLeave(STAFF, {
    modules: [
      { key: "organization", features: [] },
      { key: "people", features: [] },
      { key: "accounts", features: [] },
      { key: "notifications", features: ["notifications.in-app"] },
      { key: "approvals", features: [] },
      { key: "leave", features: ["leave.applications", "leave.balances"] },
      { key: "attendance", features: ATT },
      { key: "tasks", features: TASKS },
      { key: "announcements", features: ["announcements.announcements"] },
      { key: "messaging", features: ["messaging.direct"] },
    ],
    ...over,
  });

const EMPLOYEE = {
  id: "e1",
  employee_code: "E00001",
  first_name: "Asha",
  last_name: "Rahman",
  full_name: "Asha Rahman",
  job_title: "Engineer",
  department: { id: "d1", name: "Engineering", code: "ENG" },
  branch: { id: "b1", name: "Dhaka Office", code: "DHK" },
  manager: { id: "e2", full_name: "Mina Chowdhury", employee_code: "E00002" },
  dotted_line_manager: null,
  work_email: "asha@example.test",
  work_phone: "+880 1712345678",
  status: "active",
};

const extras = (opts: { announcements?: number; messages?: number; tasks?: number } = {}) => [
  http.get("*/api/v1/employees/e1", () => HttpResponse.json(EMPLOYEE)),
  http.get("*/api/v1/announcements/summary", () =>
    HttpResponse.json({ unread: opts.announcements ?? 0, to_acknowledge: 0 }),
  ),
  http.get("*/api/v1/messaging/summary", () =>
    HttpResponse.json({ unread_messages: opts.messages ?? 0, unread_conversations: 0 }),
  ),
  http.get("*/api/v1/tasks/me", ({ request }) => {
    const view = new URL(request.url).searchParams.get("view");
    const count = view === "today" ? (opts.tasks ?? 0) : 0;
    return HttpResponse.json({ count, page: 1, page_size: 1, results: [] });
  }),
  http.get("*/api/v1/leave/me/balances", () =>
    HttpResponse.json([
      {
        leave_type: { id: "t1", name: "Annual leave" },
        entitlement: "20",
        carried: "0",
        adjusted: "0",
        used: "5",
        available: "15",
      },
    ]),
  ),
  http.get("*/api/v1/attendance/me/today", () =>
    HttpResponse.json({
      date: "2026-12-20",
      time_zone: "Asia/Dhaka",
      web_checkin_enabled: true,
      can_check_in: true,
      can_check_out: false,
      open_record: null,
      day: null,
    }),
  ),
];

describe("account menu", () => {
  it("opens with the keyboard, moves with arrows, closes with Escape and returns focus", async () => {
    server.use(meHandler(staff()), ...extras(), ...background());
    renderApp("/");
    const button = await screen.findByRole("button", { name: "Account menu" });
    button.focus();
    fireEvent.keyDown(button, { key: "ArrowDown" });
    const menu = await screen.findByRole("menu", { name: "Account menu" });
    const items = within(menu).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent?.trim())).toEqual([
      "My profile",
      "Account and password",
      "Notifications",
      "Sign out",
    ]);
    await waitFor(() => expect(document.activeElement).toBe(items[0]));
    fireEvent.keyDown(items[0] as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1] as HTMLElement, { key: "End" });
    expect(document.activeElement).toBe(items[3]);
    fireEvent.keyDown(items[3] as HTMLElement, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it("has no My profile entry for an account without an employee", async () => {
    server.use(meHandler(staff({ employee: null })), ...extras(), ...background());
    renderApp("/");
    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));
    const menu = await screen.findByRole("menu", { name: "Account menu" });
    expect(within(menu).queryByRole("menuitem", { name: "My profile" })).toBeNull();
    expect(within(menu).getByRole("menuitem", { name: "Sign out" })).toBeTruthy();
  });
});

describe("home personal panel", () => {
  it("shows who I am, time off and today when Leave and Attendance are on", async () => {
    server.use(meHandler(staff()), ...extras(), ...background());
    renderApp("/");
    const panel = await screen.findByTestId("home-personal");
    expect(await within(panel).findByText("Engineering")).toBeTruthy();
    expect(within(panel).getByText("Dhaka Office")).toBeTruthy();
    expect(within(panel).getByText("E00001")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "Mina Chowdhury" }).getAttribute("href")).toBe(
      "/employees/e2",
    );
    const timeOff = await screen.findByTestId("home-timeoff");
    expect(await within(timeOff).findByText("Annual leave")).toBeTruthy();
    expect(await screen.findByText("You have not checked in yet.")).toBeTruthy();
  });

  it("leaves out Time off and Today when those modules are off", async () => {
    const me = staff({
      modules: [
        { key: "organization", features: [] },
        { key: "people", features: [] },
        { key: "accounts", features: [] },
      ],
    });
    server.use(meHandler(me), ...extras(), ...background());
    renderApp("/");
    await screen.findByTestId("home-personal");
    expect(screen.queryByTestId("home-timeoff")).toBeNull();
    expect(screen.queryByTestId("home-today")).toBeNull();
  });
});

describe("my to-dos", () => {
  it("lists what waits with counts and links", async () => {
    server.use(
      meHandler(staff()),
      ...extras({ announcements: 2, messages: 4, tasks: 1 }),
      ...background(0, 3),
    );
    renderApp("/");
    const list = await screen.findByTestId("home-todos");
    await waitFor(() => expect(within(list).getAllByRole("link")).toHaveLength(4));
    const link = (name: RegExp) => within(list).getByRole("link", { name });
    expect(link(/Approvals waiting for you/).getAttribute("href")).toBe("/approvals");
    expect(link(/Tasks due today/).getAttribute("href")).toBe("/tasks");
    expect(link(/Unread announcements/).getAttribute("href")).toBe("/announcements");
    expect(link(/Unread messages/).getAttribute("href")).toBe("/messaging");
  });

  it("says so kindly when nothing waits", async () => {
    server.use(meHandler(staff()), ...extras(), ...background());
    renderApp("/");
    expect(await screen.findByText("You are all caught up")).toBeTruthy();
    expect(screen.queryByTestId("home-todos")).toBeNull();
  });
});

describe("profile header and tabs", () => {
  const profile = (permissions: Record<string, string[]>, over: Partial<Me> = {}) =>
    staff({ permissions: { ...STAFF, ...permissions }, ...over });

  it("shows the contact line and a tablist whose tabs follow the permissions", async () => {
    server.use(meHandler(profile({})), ...extras(), ...background(), csrf);
    renderApp("/employees/e1");
    const contact = await screen.findByTestId("profile-contact");
    expect(within(contact).getByText("Code E00001")).toBeTruthy();
    expect(within(contact).getByRole("link", { name: "asha@example.test" })).toBeTruthy();
    const tabs = within(await screen.findByRole("tablist", { name: "Profile sections" }));
    expect(tabs.getAllByRole("tab").map((x) => x.textContent)).toEqual(["Personal", "Job"]);
    expect(tabs.queryByRole("tab", { name: "Payroll" })).toBeNull();
  });

  it("offers Time off and Payroll when the permissions are held", async () => {
    server.use(
      meHandler(
        profile(
          { "leave.balance.view": OWN, "payroll.payslip.view": OWN },
          {
            modules: [
              ...(staff().modules ?? []),
              { key: "payroll", features: ["payroll.payslips"] },
            ],
          },
        ),
      ),
      ...extras(),
      ...background(),
      http.get("*/api/v1/leave/employees/e1/balances", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/employees/e1/payslips", () => page([])),
      ...extras(),
      ...background(),
    );
    renderApp("/employees/e1");
    const tablist = await screen.findByRole("tablist", { name: "Profile sections" });
    const names = within(tablist)
      .getAllByRole("tab")
      .map((x) => x.textContent);
    expect(names).toContain("Time off");
    expect(names).toContain("Payroll");
  });

  it("keeps the active tab in the URL and moves with arrow keys", async () => {
    server.use(meHandler(profile({})), ...extras(), ...background(), csrf);
    renderApp("/employees/e1?tab=job");
    const tablist = await screen.findByRole("tablist", { name: "Profile sections" });
    const [personal, job] = within(tablist).getAllByRole("tab");
    expect(job?.getAttribute("aria-selected")).toBe("true");
    expect(personal?.getAttribute("aria-selected")).toBe("false");
    (job as HTMLElement).focus();
    fireEvent.keyDown(job as HTMLElement, { key: "ArrowLeft" });
    await waitFor(() => expect(personal?.getAttribute("aria-selected")).toBe("true"));
    expect(document.activeElement).toBe(personal);
  });
});
