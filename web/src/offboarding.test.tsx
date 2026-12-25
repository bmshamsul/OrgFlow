/** Exits and final settlements (delivery B): the Exit tab, the settlement pages and the settings. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

startMockServer();

const HR_FEATURES = ["hr.profiles", "hr.onboarding", "hr.exits"];
const PAY_FEATURES = ["payroll.structures", "payroll.runs", "payroll.settlements"];
const meWith = (permissions: string[], over: Partial<Me> = {}): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, id: "u9", display_name: "Rina Pay" },
  employee: { id: "e1", employee_code: "E1", full_name: "Rina Pay", job_title: "Payroll officer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    { key: "hr", features: HR_FEATURES },
    { key: "payroll", features: PAY_FEATURES },
  ],
  ...over,
});

const EMPLOYEE = {
  id: "e9",
  employee_code: "E00009",
  first_name: "Nadia",
  last_name: "Islam",
  full_name: "Nadia Islam",
  job_title: "Analyst",
  work_email: "",
  work_phone: "",
  department: null,
  branch: null,
  manager: null,
  dotted_line_manager: null,
  status: "active",
  joined_on: "2020-01-01",
  left_on: null,
  reports_count: 0,
};
const TYPES = [
  { id: "t1", key: "resignation", name: "Resignation", is_active: true, order: 0 },
  { id: "t2", key: "termination", name: "Termination", is_active: true, order: 1 },
];
const EXIT = {
  id: "x1",
  employee: { id: "e9", employee_code: "E00009", full_name: "Nadia Islam" },
  status: "planned",
  exit_type: { key: "resignation", name: "Resignation" },
  notice_given_on: "2031-02-01",
  last_working_day: "2031-03-31",
  rehire_eligible: true,
  deactivate_account: true,
  ended_at: null,
  account_deactivated_at: null,
  settlement_status: null,
  checklist_id: "c1",
  can_see_private: false,
};

const profileSetup = (permissions: string[], exit: Record<string, unknown> | null) =>
  server.use(
    meHandler(meWith(["people.employee.view", ...permissions])),
    csrf,
    ...background(),
    http.get("*/api/v1/employees/e9", () => HttpResponse.json(EMPLOYEE)),
    http.get("*/api/v1/hr/exit-types", () => HttpResponse.json(TYPES)),
    http.get("*/api/v1/hr/employees/e9/exit", () =>
      HttpResponse.json(exit ?? { id: null, status: "none", can_see_private: false }),
    ),
    http.get("*/api/v1/hr/employees/e9/onboarding", () => HttpResponse.json([])),
    http.get("*/api/v1/hr/employees/e9/profile", () =>
      HttpResponse.json({
        employee: null,
        sections: [],
        completeness: {},
        completion: { complete: true, missing: [], hidden: 0, filled: 0, total: 0, percent: 100 },
        can_edit: false,
      }),
    ),
  );

describe("the Exit tab", () => {
  it("starts an exit with the chosen type, dates and private notes", async () => {
    let sent: Record<string, unknown> | null = null;
    profileSetup(["hr.exit.manage", "hr.private.update", "hr.private.view"], null);
    server.use(
      http.post("*/api/v1/hr/employees/e9/exit", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(EXIT, { status: 201 });
      }),
    );
    renderApp("/employees/e9?tab=exit");
    fireEvent.click(await screen.findByRole("button", { name: "Start exit" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Resignation" });
    fireEvent.change(within(dialog).getByLabelText(/Exit type/), {
      target: { value: "resignation" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Last working day/), {
      target: { value: "2031-03-31" },
    });
    fireEvent.change(within(dialog).getByLabelText("Notice given on"), {
      target: { value: "2031-02-01" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason (private)"), {
      target: { value: "Moving abroad" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start exit" }));
    expect(await screen.findByText("Exit started.")).toBeTruthy();
    expect(sent).toMatchObject({
      exit_type: "resignation",
      last_working_day: "2031-03-31",
      notice_given_on: "2031-02-01",
      deactivate_account: true,
      reason: "Moving abroad",
    });
  });

  it("does not ask for private text without the private right", async () => {
    profileSetup(["hr.exit.manage"], null);
    renderApp("/employees/e9?tab=exit");
    fireEvent.click(await screen.findByRole("button", { name: "Start exit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByLabelText("Reason (private)")).toBeNull();
    expect(within(dialog).queryByLabelText("Exit interview notes (private)")).toBeNull();
  });

  it("names the missing exit type and last day before anything is sent", async () => {
    let posted = false;
    profileSetup(["hr.exit.manage"], null);
    server.use(
      http.post("*/api/v1/hr/employees/e9/exit", () => {
        posted = true;
        return HttpResponse.json(EXIT, { status: 201 });
      }),
    );
    renderApp("/employees/e9?tab=exit");
    fireEvent.click(await screen.findByRole("button", { name: "Start exit" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Start exit" }));
    expect(await within(dialog).findByText("Choose the exit type.")).toBeTruthy();
    expect(posted).toBe(false);
  });

  it("shows the dates, hides the private text and says so", async () => {
    profileSetup(["hr.exit.manage"], { ...EXIT, settlement_status: "submitted" });
    renderApp("/employees/e9?tab=exit");
    const details = await screen.findByTestId("exit-details");
    expect(within(details).getByText("Resignation")).toBeTruthy();
    expect(
      within(details).getByText("The reason and the interview notes are private."),
    ).toBeTruthy();
    expect(within(details).getByText("Waiting for approval")).toBeTruthy();
    expect(within(details).queryByText("Moving abroad")).toBeNull();
  });

  it("shows the private reason and notes to someone who may see them", async () => {
    profileSetup(["hr.exit.manage", "hr.private.view"], {
      ...EXIT,
      can_see_private: true,
      reason: "Moving abroad",
      interview_notes: "Liked the team",
    });
    renderApp("/employees/e9?tab=exit");
    const details = await screen.findByTestId("exit-details");
    expect(within(details).getByText("Moving abroad")).toBeTruthy();
    expect(within(details).getByText("Liked the team")).toBeTruthy();
  });

  it("has no Exit tab without the permission", async () => {
    profileSetup(["hr.onboarding.view"], null);
    renderApp("/employees/e9");
    await screen.findByRole("heading", { name: "Nadia Islam" });
    expect(screen.queryByRole("tab", { name: "Exit" })).toBeNull();
  });
});

const SETTLEMENT = {
  id: "s1",
  employee: { id: "e9", employee_code: "E00009", full_name: "Nadia Islam" },
  status: "draft",
  exit_type: { key: "resignation", name: "Resignation" },
  notice_given_on: "2031-02-01",
  last_working_day: "2031-02-14",
  currency: "BDT",
  gross: "29166.67",
  deductions: "1866.67",
  net: "27300.00",
  paid_on: null,
  paid_method: "",
  paid_reference: "",
  decision_note: "",
  lines: [
    {
      code: "BASIC",
      name: "Basic salary",
      kind: "earning",
      amount: "18666.67",
      basis: "Basic 40,000.00 x 14/30 (14 days of 30 days, to 2031-02-14)",
    },
    {
      code: "NOTICE",
      name: "Notice shortfall",
      kind: "deduction",
      amount: "1866.67",
      basis: "Notice: 30 days required, 13 given, 17 short x 1,333.33",
    },
    {
      code: "PF_EMPLOYEE",
      name: "Provident fund (employee part)",
      kind: "info",
      amount: "4000.00",
      basis: "Contributions of the finalized runs (paid through the fund)",
    },
  ],
  warnings: [],
  manual: [],
  notice_waived: false,
  frozen: false,
  can_approve: false,
  parties: { prepared_by: "Rina Pay", submitted_by: "", approved_by: "", paid_by: "" },
};

const payrollSetup = (permissions: string[], settlement: Record<string, unknown>) =>
  server.use(
    meHandler(meWith(permissions)),
    csrf,
    ...background(),
    http.get("*/api/v1/payroll/settlements", () => HttpResponse.json([settlement])),
    http.get("*/api/v1/payroll/settlements/s1", () => HttpResponse.json(settlement)),
  );

describe("final settlements", () => {
  it("lists settlements with their status", async () => {
    payrollSetup(["payroll.settlement.manage"], SETTLEMENT);
    renderApp("/payroll/settlements");
    const link = await screen.findByRole("link", { name: /Nadia Islam/ });
    expect(link.getAttribute("href")).toBe("/payroll/settlements/s1");
    expect(screen.getAllByText("Draft").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Prepare a settlement" })).toBeTruthy();
  });

  it("is not found without either right", async () => {
    server.use(meHandler(ADMIN), csrf, ...background());
    renderApp("/payroll/settlements");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });

  it("shows every line with how it was found and the notes that are not paid", async () => {
    payrollSetup(["payroll.settlement.manage"], SETTLEMENT);
    renderApp("/payroll/settlements/s1");
    expect(await screen.findByText(/Basic 40,000.00 x 14\/30/)).toBeTruthy();
    expect(screen.getByText(/30 days required, 13 given, 17 short/)).toBeTruthy();
    expect(screen.getByText("Not part of the payment")).toBeTruthy();
    expect(screen.getByText(/Provident fund \(employee part\)/)).toBeTruthy();
    expect(screen.getByTestId("settlement-net").textContent).toContain("27,300.00");
  });

  it("submits a draft for approval and offers no Approve to its preparer", async () => {
    let submitted = false;
    payrollSetup(["payroll.settlement.manage", "payroll.salary.approve"], SETTLEMENT);
    server.use(
      http.post("*/api/v1/payroll/settlements/s1/submit", () => {
        submitted = true;
        return HttpResponse.json({ ...SETTLEMENT, status: "submitted" });
      }),
    );
    renderApp("/payroll/settlements/s1");
    fireEvent.click(await screen.findByRole("button", { name: "Submit for approval" }));
    expect(await screen.findByText("Submitted.")).toBeTruthy();
    expect(submitted).toBe(true);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("lets a second person approve a submitted settlement", async () => {
    let approved = false;
    payrollSetup(["payroll.salary.approve"], {
      ...SETTLEMENT,
      status: "submitted",
      can_approve: true,
      parties: { prepared_by: "Rina Pay", submitted_by: "Rina Pay", approved_by: "", paid_by: "" },
    });
    server.use(
      http.post("*/api/v1/payroll/settlements/s1/approve", () => {
        approved = true;
        return HttpResponse.json({ ...SETTLEMENT, status: "approved" });
      }),
    );
    renderApp("/payroll/settlements/s1");
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(approved).toBe(true);
    // an approver cannot change the lines
    expect(screen.queryByRole("button", { name: "Add a line" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
  });

  it("sends a settlement back only with a reason", async () => {
    let note = "";
    payrollSetup(["payroll.salary.approve"], {
      ...SETTLEMENT,
      status: "submitted",
      can_approve: true,
    });
    server.use(
      http.post("*/api/v1/payroll/settlements/s1/reject", async ({ request }) => {
        note = ((await request.json()) as { note: string }).note;
        return HttpResponse.json({ ...SETTLEMENT, status: "draft" });
      }),
    );
    renderApp("/payroll/settlements/s1");
    fireEvent.click(await screen.findByRole("button", { name: "Send back" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Send back" }));
    expect((await within(dialog).findAllByText("Why")).length).toBeGreaterThan(1);
    expect(note).toBe("");
    fireEvent.change(within(dialog).getByLabelText(/Why/), { target: { value: "Check notice" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send back" }));
    await waitFor(() => expect(note).toBe("Check notice"));
  });

  it("records the payment of an approved settlement", async () => {
    let sent: Record<string, unknown> | null = null;
    payrollSetup(["payroll.settlement.manage"], { ...SETTLEMENT, status: "approved" });
    server.use(
      http.post("*/api/v1/payroll/settlements/s1/pay", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...SETTLEMENT, status: "paid" });
      }),
    );
    renderApp("/payroll/settlements/s1");
    fireEvent.click(await screen.findByRole("button", { name: "Mark as paid" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Paid on"), { target: { value: "2031-03-03" } });
    fireEvent.change(within(dialog).getByLabelText("Reference"), { target: { value: "TRX-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark as paid" }));
    expect(await screen.findByText("Marked as paid.")).toBeTruthy();
    expect(sent).toMatchObject({ method: "bank", paid_on: "2031-03-03", reference: "TRX-1" });
  });

  it("adds a manual line with a reason", async () => {
    let sent: Record<string, unknown> | null = null;
    payrollSetup(["payroll.settlement.manage"], SETTLEMENT);
    server.use(
      http.post("*/api/v1/payroll/settlements/s1/manual", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(SETTLEMENT);
      }),
    );
    renderApp("/payroll/settlements/s1");
    fireEvent.click(await screen.findByRole("button", { name: "Add a line" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: "Ex gratia" } });
    fireEvent.change(within(dialog).getByLabelText(/Amount/), { target: { value: "1000" } });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "Board" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a line" }));
    expect(await screen.findByText("Line added.")).toBeTruthy();
    expect(sent).toMatchObject({
      kind: "earning",
      label: "Ex gratia",
      amount: "1000",
      reason: "Board",
    });
  });

  it("warns about problems the server reports", async () => {
    payrollSetup(["payroll.settlement.manage"], {
      ...SETTLEMENT,
      warnings: ["leave_unavailable", "no_salary"],
    });
    renderApp("/payroll/settlements/s1");
    expect(
      await screen.findByText("Leave is off, so the leave balance could not be read."),
    ).toBeTruthy();
    expect(screen.getByText("No salary was found for the last working day.")).toBeTruthy();
  });

  it("shows an employee only their own approved statement", async () => {
    server.use(
      meHandler(meWith([])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/me/settlement", () =>
        HttpResponse.json({ ...SETTLEMENT, status: "approved" }),
      ),
      http.get("*/api/v1/payroll/settlements/s1", () =>
        HttpResponse.json({ ...SETTLEMENT, status: "approved" }),
      ),
    );
    renderApp("/payroll/my-settlement");
    expect(await screen.findByRole("heading", { name: "Your final settlement" })).toBeTruthy();
    expect(await screen.findByText(/Basic 40,000.00 x 14\/30/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("says page not found when the employee has no approved statement", async () => {
    server.use(
      meHandler(meWith([])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/me/settlement", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "none", details: [], request_id: "r" } },
          { status: 404 },
        ),
      ),
    );
    renderApp("/payroll/my-settlement");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });
});

const SETTINGS = {
  leave_type_ids: ["l1"],
  encash_cap_days: 0,
  encash_basis: "basic",
  encash_taxable: true,
  gratuity_exit_types: ["resignation"],
  gratuity_taxable: false,
  pf_mode: "information",
  notice_days: 30,
  notice_days_by_type: { Probation: 7 },
  notice_exit_types: ["resignation"],
  notice_deduct: true,
  advances_deduct: true,
  apply_attendance_effects: true,
  to_confirm: ["leave_type_ids", "gratuity_exit_types", "pf_mode", "notice_days"],
  leave_types: [{ id: "l1", name: "Annual leave" }],
  leave_available: true,
  advances_available: true,
  exit_types: [
    { key: "resignation", name: "Resignation" },
    { key: "termination", name: "Termination" },
  ],
};

describe("settings", () => {
  it("shows the rules with the to-confirm marks and saves a change", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(meWith(["payroll.component.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/settlement-settings", () => HttpResponse.json(SETTINGS)),
      http.patch("*/api/v1/payroll/settlement-settings", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(SETTINGS);
      }),
    );
    renderApp("/payroll/settings?tab=final-settlement");
    expect(await screen.findByText("Leave encashment")).toBeTruthy();
    expect(screen.getAllByText("To confirm").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Notice days required"), { target: { value: "45" } });
    fireEvent.click(screen.getAllByLabelText("Termination", { selector: "input" })[1]!);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Final settlement rules saved.")).toBeTruthy();
    expect(sent).toMatchObject({
      notice_days: 45,
      notice_days_by_type: { Probation: 7 },
      pf_mode: "information",
    });
  });
});
