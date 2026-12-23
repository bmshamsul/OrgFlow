/** Payroll settings, Overtime tab: the company method and the rules per job title. */
import { fireEvent, screen, within } from "@testing-library/react";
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
import { ratioRate } from "./payrollData";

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

const SETTINGS = {
  overtime_method: "none",
  overtime_hours_per_month: 208,
  overtime_multiplier: "2.00",
  overtime_rate: "0.00",
  positions: [] as Record<string, unknown>[],
};
const RULE = {
  id: "r1",
  job_title: "Service Engineer",
  rate: "200.00",
  multiplier: null,
  is_active: true,
};

function mocks(settings: Record<string, unknown>) {
  return [
    meHandler(withPay(["payroll.component.manage"])),
    csrf,
    ...background(),
    http.get("*/api/v1/payroll/components", () => HttpResponse.json([])),
    http.get("*/api/v1/payroll/settings", () => HttpResponse.json(settings)),
    http.get("*/api/v1/job-titles", () =>
      HttpResponse.json({ results: ["Service Engineer", "Accountant"] }),
    ),
  ];
}

describe("overtime rate helper", () => {
  it("works the hourly rate like the server (half up, two decimals)", () => {
    expect(ratioRate("30000", "2", "208")).toBe("288.46");
    expect(ratioRate("30000", "2.00", "208")).toBe("288.46");
    expect(ratioRate("1050", "1", "208")).toBe("5.05");
    expect(ratioRate("40000", "3", "208")).toBe("576.92");
    expect(ratioRate("30000", "2", "0")).toBeNull();
    expect(ratioRate("x", "2", "208")).toBeNull();
  });
});

describe("overtime settings", () => {
  it("shows the saved method and lets a company choose the basic salary method", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      ...mocks(SETTINGS),
      http.put("*/api/v1/payroll/settings", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...SETTINGS, overtime_method: "basic_ratio" });
      }),
    );
    renderApp("/payroll/settings?tab=overtime");
    const none = await screen.findByRole("radio", { name: /Not paid/ });
    expect((none as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText("Multiplier")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /From the basic salary/ }));
    fireEvent.change(screen.getByLabelText("Multiplier"), { target: { value: "2" } });
    expect((await screen.findByTestId("overtime-example")).textContent).toBe(
      "Example: basic BDT 30,000.00, BDT 30,000.00 / 208 x 2.00 = BDT 288.46 per hour",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save overtime method" }));
    expect(await screen.findByText("Overtime method saved")).toBeTruthy();
    expect(sent).toEqual({
      overtime_method: "basic_ratio",
      overtime_hours_per_month: 208,
      overtime_multiplier: "2",
    });
  });

  it("sends only the rate for the fixed method and shows the server's field error", async () => {
    server.use(
      ...mocks({ ...SETTINGS, overtime_method: "fixed", overtime_rate: "150.00" }),
      http.put("*/api/v1/payroll/settings", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "bad",
              details: [{ field: "overtime_rate", code: "INVALID", message: "Give an amount." }],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/payroll/settings?tab=overtime");
    const rate = await screen.findByLabelText("Amount per hour");
    expect((rate as HTMLInputElement).value).toBe("150.00");
    fireEvent.change(rate, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save overtime method" }));
    expect(await screen.findByText("Give an amount.")).toBeTruthy();
  });

  it("shows the rules but turns the add form off when overtime is not paid", async () => {
    server.use(...mocks({ ...SETTINGS, positions: [RULE] }));
    renderApp("/payroll/settings?tab=overtime");
    const positions = await screen.findByTestId("overtime-positions");
    expect(within(positions).getByText("Service Engineer")).toBeTruthy();
    expect(within(positions).getByText("BDT 200.00 per hour")).toBeTruthy();
    expect(
      within(positions).getByText(
        "Overtime is not paid, so these rules and personal rates are ignored.",
      ),
    ).toBeTruthy();
    expect(positions.className).toContain("ot-greyed");
    expect((within(positions).getByLabelText("Value") as HTMLInputElement).disabled).toBe(true);
    expect(
      (within(positions).getByRole("button", { name: "Add rule" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("adds and removes a position rule", async () => {
    let created: Record<string, unknown> | null = null;
    let removed = false;
    server.use(
      ...mocks({ ...SETTINGS, overtime_method: "fixed", positions: [RULE] }),
      http.post("*/api/v1/payroll/settings/overtime-rules", async ({ request }) => {
        created = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...RULE, id: "r2", job_title: "Accountant" }, { status: 201 });
      }),
      http.delete("*/api/v1/payroll/settings/overtime-rules/r1", () => {
        removed = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/payroll/settings?tab=overtime");
    const positions = await screen.findByTestId("overtime-positions");
    expect(within(positions).getByText("Service Engineer")).toBeTruthy();
    expect(positions.className).not.toContain("ot-greyed");

    fireEvent.change(within(positions).getByRole("combobox", { name: "Job title" }), {
      target: { value: "Accountant" },
    });
    fireEvent.click(await screen.findByRole("option", { name: "Accountant" }));
    fireEvent.change(within(positions).getByLabelText("Paid as"), {
      target: { value: "multiplier" },
    });
    fireEvent.change(within(positions).getByLabelText("Value"), { target: { value: "3" } });
    fireEvent.click(within(positions).getByRole("button", { name: "Add rule" }));
    expect(await screen.findByText("Rule added")).toBeTruthy();
    expect(created).toEqual({ job_title: "Accountant", multiplier: "3" });

    fireEvent.click(screen.getByRole("button", { name: "Remove the rule for Service Engineer" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Rule removed")).toBeTruthy();
    expect(removed).toBe(true);
  });

  it("does not offer the tab without the component permission", async () => {
    server.use(
      meHandler(withPay(["payroll.structure.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/structures", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/components", () => HttpResponse.json([])),
    );
    renderApp("/payroll/settings");
    await screen.findByRole("heading", { name: "Payroll settings" });
    expect(screen.queryByRole("tab", { name: "Overtime" })).toBeNull();
  });
});
