/** Payroll settings, Attendance effects tab: the rules and the live example. */
import { fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  ADMIN,
  background,
  csrf,
  meHandler,
  renderApp,
  server,
  startMockServer,
} from "./test-utils";
import { attendanceExample, INPUT_FIELDS, type AttendanceEffects } from "./payrollData";

startMockServer();

const FEATURES = ["payroll.structures", "payroll.runs", "payroll.payslips"];
const withPay = (permissions: string[]): Me => ({
  ...ADMIN,
  organization: {
    ...(ADMIN.organization as NonNullable<Me["organization"]>),
    base_currency: "BDT",
  },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app"] },
    { key: "approvals", features: [] },
    { key: "payroll", features: FEATURES },
  ],
});

const OFF: AttendanceEffects = {
  day: { basis: "basic", divisor: "fixed", fixed_days: 30 },
  late: {
    method: "off",
    leave_type_id: null,
    free: 0,
    every_n: 3,
    leftover: "carry",
    amount: "0.00",
  },
  half_day: { enabled: false },
  absence: { enabled: false },
  pf_after_deductions: false,
  gratuity_reduces: false,
  from_leave: { built: true, available: false, leave_types: [], reason: "Needs Leave" },
};

function mocks(settings: AttendanceEffects) {
  return [
    meHandler(withPay(["payroll.component.manage"])),
    csrf,
    ...background(),
    http.get("*/api/v1/payroll/components", () => HttpResponse.json([])),
    http.get("*/api/v1/payroll/settings/attendance-effects", () => HttpResponse.json(settings)),
  ];
}

describe("attendance example helper", () => {
  const rule = (over: Partial<AttendanceEffects["late"]>, day = OFF.day): AttendanceEffects => ({
    ...OFF,
    day,
    late: { ...OFF.late, ...over },
  });

  it("works one day's pay and the late charge like the server", () => {
    const every = rule({ method: "every_n" }, { basis: "basic", divisor: "fixed", fixed_days: 26 });
    expect(attendanceExample(every, "30000", 4)).toEqual({
      days: 26,
      day: "1,153.85",
      late: "1,153.85",
      carried: 1,
      late_amount: "0.00",
    });
    expect(attendanceExample(every, "30000", 6)?.late).toBe("2,307.70");
    expect(attendanceExample(every, "30000", 4, 2)?.late).toBe("2,307.70");
  });

  it("handles free lates, dropped lates and an amount per late", () => {
    expect(attendanceExample(rule({ method: "every_n", free: 2 }), "30000", 5)?.late).toBe(
      "1,000.00",
    );
    expect(
      attendanceExample(rule({ method: "every_n", leftover: "drop" }), "30000", 4),
    ).toMatchObject({
      late: "1,000.00",
      carried: 0,
    });
    expect(
      attendanceExample(rule({ method: "per_late", free: 2, amount: "50.00" }), "30000", 5)?.late,
    ).toBe("150.00");
    expect(attendanceExample(OFF, "30000", 5)?.late).toBeNull();
    expect(attendanceExample(OFF, "abc", 5)).toBeNull();
  });

  it("offers the new input fields", () => {
    expect(INPUT_FIELDS).toContain("half_days");
    expect(INPUT_FIELDS).toContain("absent_unapproved_days");
  });
});

describe("attendance effects settings", () => {
  it("offers leave first while Leave is on and sends the chosen leave type", async () => {
    let sent: { late?: Record<string, unknown> } | null = null;
    const on: AttendanceEffects = {
      ...OFF,
      from_leave: {
        built: true,
        available: true,
        leave_types: [{ id: "lt-1", name: "Casual" }],
        reason: "",
      },
    };
    server.use(
      ...mocks(on),
      http.put("*/api/v1/payroll/settings/attendance-effects", async ({ request }) => {
        sent = (await request.json()) as { late?: Record<string, unknown> };
        return HttpResponse.json(on);
      }),
    );
    renderApp("/payroll/settings?tab=attendance-effects");
    fireEvent.change(await screen.findByLabelText("When someone is late"), {
      target: { value: "leave_first" },
    });
    fireEvent.change(screen.getByLabelText("Leave type to take from"), {
      target: { value: "lt-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Saved\. Open payroll runs/)).toBeTruthy();
    expect(sent!.late).toMatchObject({ method: "leave_first", leave_type_id: "lt-1" });
  });

  it("starts with everything off", async () => {
    server.use(...mocks(OFF));
    renderApp("/payroll/settings?tab=attendance-effects");
    expect(await screen.findByText("What lateness and absence cost in pay")).toBeTruthy();
    expect((screen.getByLabelText("When someone is late") as HTMLSelectElement).value).toBe("off");
    expect((screen.getByLabelText(/A half day costs half/) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(screen.getByText(/Needs the Leave module with its balances switched on/)).toBeTruthy();
    expect(screen.queryByRole("option", { name: "From leave first, then pay" })).toBeNull();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("turns on three lates = one day and shows the live example", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      ...mocks(OFF),
      http.put("*/api/v1/payroll/settings/attendance-effects", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          ...OFF,
          late: { ...OFF.late, method: "every_n" },
          day: { ...OFF.day, fixed_days: 26 },
        });
      }),
    );
    renderApp("/payroll/settings?tab=attendance-effects");
    fireEvent.change(await screen.findByLabelText("When someone is late"), {
      target: { value: "every_n" },
    });
    fireEvent.change(screen.getByLabelText("Number of days"), { target: { value: "26" } });
    expect((await screen.findByTestId("att-example")).textContent).toBe(
      "BDT 30,000.00, 26 days: one day = BDT 1,153.85. 4 lates, 3 = 1 day: BDT 1,153.85, 1 carried to next month.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Saved\. Open payroll runs/)).toBeTruthy();
    expect(sent).toMatchObject({
      day: { basis: "basic", divisor: "fixed", fixed_days: "26" },
      late: { method: "every_n", every_n: "3", leftover: "carry" },
      half_day: { enabled: false },
    });
  });

  it("shows the server's field error", async () => {
    server.use(
      ...mocks(OFF),
      http.put("*/api/v1/payroll/settings/attendance-effects", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid",
              details: [
                {
                  field: "late.every_n",
                  code: "OUT_OF_RANGE",
                  message: "Give a whole number from 2 to 31.",
                },
              ],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/payroll/settings?tab=attendance-effects");
    fireEvent.change(await screen.findByLabelText("When someone is late"), {
      target: { value: "every_n" },
    });
    fireEvent.change(screen.getByLabelText("Lates that make one day"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Give a whole number from 2 to 31.")).toBeTruthy();
  });
});
