/** Payroll (Phase 3): one test group per page, with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";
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
import { currentMonth, recentMonths, slabTaxExample, warningText } from "./payrollData";

startMockServer();

// Pages that offer bonuses ask for the list; most tests have none.
beforeEach(() => {
  server.use(
    http.get("*/api/v1/payroll/bonus-types", () => HttpResponse.json([])),
    http.get("*/api/v1/payroll/employees/*/pf-ledger", () =>
      HttpResponse.json(
        { error: { code: "NOT_FOUND", message: "x", details: [] } },
        { status: 404 },
      ),
    ),
  );
});

const FEATURES = [
  "payroll.structures",
  "payroll.runs",
  "payroll.payslips",
  "payroll.imports",
  "payroll.reports",
];
const withPay = (permissions: string[], over: Partial<Me> = {}, features = FEATURES): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Rina Pay" },
  employee: { id: "e1", employee_code: "E1", full_name: "Rina Pay", job_title: "Payroll officer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    { key: "payroll", features },
  ],
  ...over,
});

const ALL = [
  "payroll.component.manage",
  "payroll.structure.manage",
  "payroll.salary.view",
  "payroll.salary.manage",
  "payroll.input.manage",
  "payroll.import.manage",
  "payroll.run.view",
  "payroll.run.process",
  "payroll.run.finalize",
  "payroll.payslip.view",
  "payroll.report.view",
];

const person = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  employee_code: "E00002",
  full_name: "Karim Hossain",
  job_title: "Engineer",
  department: { id: "d1", name: "Engineering" },
  branch: { id: "b1", name: "Dhaka" },
  ...over,
});
const COMPONENT = {
  id: "c1",
  code: "HRA",
  name: "House rent",
  kind: "earning",
  calculation: "percent_of_basic",
  default_amount: null,
  default_percent: "40.00",
  taxable: true,
  is_active: true,
  order: 0,
};
const TAX = {
  ...COMPONENT,
  id: "c2",
  code: "TAX",
  name: "Income tax",
  kind: "deduction",
  calculation: "fixed",
  default_amount: "500.00",
  default_percent: null,
};
const STRUCTURE = {
  id: "s1",
  name: "Staff",
  description: "All staff",
  is_active: true,
  lines: [
    {
      component: {
        id: "c1",
        code: "HRA",
        name: "House rent",
        kind: "earning",
        calculation: "percent_of_basic",
      },
      amount: null,
      percent: "40.00",
    },
    {
      component: {
        id: "c2",
        code: "TAX",
        name: "Income tax",
        kind: "deduction",
        calculation: "fixed",
      },
      amount: "500.00",
      percent: null,
    },
  ],
};
const SALARY = {
  id: "sal1",
  employee_id: "e9",
  structure: { id: "s1", name: "Staff" },
  basic: "50000.00",
  effective_from: "2026-01-01",
  effective_to: null,
  overrides: [
    { component: { id: "c2", code: "TAX", name: "Income tax" }, amount: "700.00", percent: null },
  ],
};
const run = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  month: "2026-11",
  status: "calculated",
  stale: false,
  currency: "BDT",
  employee_count: 2,
  totals: { gross: "120000.00", deductions: "3000.00", net: "117000.00" },
  calculated_at: "2026-12-01T10:00:00Z",
  finalized_at: null,
  calculation_error: "",
  warnings: [],
  skipped: [],
  modules_used: [],
  payslips: { total: 0, published: 0, pending: 0 },
  can: { calculate: true, finalize: true, publish: false, discard: true },
  ...over,
});
const line = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  employee: person(),
  gross: "70000.00",
  deductions: "1500.00",
  net: "68500.00",
  days: {
    calendar: 30,
    employed: 30,
    working: 22,
    payable: "21.00",
    unpaid: "1.00",
    absent: "0.00",
  },
  overtime_hours: "0.00",
  inputs: { values: { unpaid_leave_days: "1.00" }, sources: { unpaid_leave_days: "manual" } },
  warnings: [],
  items: [
    {
      code: "BASIC",
      name: "Basic salary",
      kind: "earning",
      amount: "50000.00",
      basis: "Basic 50,000.00",
    },
    {
      code: "HRA",
      name: "House rent",
      kind: "earning",
      amount: "20000.00",
      basis: "40% of basic 50,000.00",
    },
    {
      code: "UNPAID_LEAVE",
      name: "Unpaid leave",
      kind: "deduction",
      amount: "1500.00",
      basis: "1 unpaid days x 1,500.00 (daily rate)",
    },
  ],
  ...over,
});
const ERROR = (code: string, message: string, status = 400, details: unknown[] = []) =>
  HttpResponse.json({ error: { code, message, details, request_id: "r" } }, { status });

// --- navigation ---------------------------------------------------------------------------------

describe("navigation", () => {
  it("shows the Payroll group for what the person may use", async () => {
    server.use(
      meHandler(reaching(withPay(["payroll.run.view", "payroll.report.view"]))),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: /^Payroll$/ })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Payroll runs" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Payroll reports" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Payroll settings" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Payroll imports" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Payroll inputs" })).toBeNull();
    // Everyone linked to an employee has their own payslips.
    expect(within(nav).getByRole("link", { name: "My payslips" })).toBeTruthy();
  });

  it("shows nothing while the module is off", async () => {
    const off = withPay(ALL);
    off.modules = off.modules.filter((m) => m.key !== "payroll");
    server.use(meHandler(off), ...background());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "Payroll runs" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "My payslips" })).toBeNull();
  });

  it("hides what a turned-off feature covers", async () => {
    server.use(
      meHandler(reaching(withPay(ALL, {}, ["payroll.structures", "payroll.payslips"]))),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Payroll settings" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Payroll runs" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Payroll imports" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Payroll reports" })).toBeNull();
  });

  it("gives the Administrator no payroll pages", async () => {
    server.use(meHandler(ADMIN), ...background());
    renderApp("/payroll/runs");
    expect(await screen.findByText("Page not found")).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).queryByRole("link", { name: "Payroll runs" })).toBeNull();
  });
});

// --- home ---------------------------------------------------------------------------------------

describe("payroll home", () => {
  it("shows the state of the newest run and the next step", async () => {
    server.use(
      meHandler(withPay(ALL)),
      ...background(),
      http.get("*/api/v1/payroll/runs", () =>
        page([run({ id: "r2", month: "2026-12", status: "draft", employee_count: 0 })]),
      ),
    );
    renderApp("/payroll");
    expect(await screen.findByRole("heading", { name: "Payroll", level: 1 })).toBeTruthy();
    expect(await screen.findByText("Calculate the run for December 2026")).toBeTruthy();
    expect(screen.getAllByText("Not calculated").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "Open the run for December 2026" })).toBeTruthy();
    expect(screen.getByText("Set up components and structures")).toBeTruthy();
  });

  it("offers to start the run when there is none", async () => {
    server.use(
      meHandler(withPay(["payroll.run.process", "payroll.run.view"])),
      ...background(),
      http.get("*/api/v1/payroll/runs", () => page([])),
    );
    renderApp("/payroll");
    expect(await screen.findByText(/^Start the run for /)).toBeTruthy();
    expect(screen.getByText("No payroll runs yet")).toBeTruthy();
  });

  it("is not found without any payroll permission", async () => {
    server.use(meHandler(withPay([])), ...background());
    renderApp("/payroll");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });
});

// --- settings -----------------------------------------------------------------------------------

describe("settings", () => {
  it("adds a percent component with a percentage and no amount", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(withPay(["payroll.component.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/components", () => HttpResponse.json([TAX])),
      http.post("*/api/v1/payroll/components", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(COMPONENT, { status: 201 });
      }),
    );
    renderApp("/payroll/settings");
    // the component list (its row also reads "Income tax", like the new tab of that name)
    expect(await screen.findByText("USD 500.00")).toBeTruthy();
    expect(screen.getAllByText("Income tax").length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole("button", { name: "Add a component" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "House rent" } });
    fireEvent.change(within(dialog).getByLabelText("Code"), { target: { value: "hra" } });
    fireEvent.change(within(dialog).getByLabelText("Calculation"), {
      target: { value: "percent_of_basic" },
    });
    expect(within(dialog).queryByLabelText("Default amount")).toBeNull();
    fireEvent.change(within(dialog).getByLabelText("Default percent of basic"), {
      target: { value: "40" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Component added")).toBeTruthy();
    expect(sent).toMatchObject({
      code: "hra",
      name: "House rent",
      kind: "earning",
      calculation: "percent_of_basic",
      default_amount: null,
      default_percent: "40",
      // A new pay item starts as not taxable (PO 2026-12-24); payroll ticks it when it is.
      taxable: false,
    });
    expect(
      (within(dialog).queryByRole("checkbox", { name: /Taxable/ }) as HTMLInputElement | null)
        ?.checked ?? false,
    ).toBe(false);
  });

  it("shows a field error from the server", async () => {
    server.use(
      meHandler(withPay(["payroll.component.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/components", () => HttpResponse.json([])),
      http.post("*/api/v1/payroll/components", () =>
        ERROR("VALIDATION_ERROR", "bad", 400, [
          { field: "code", code: "INVALID", message: "Use letters, digits, - or _." },
        ]),
      ),
    );
    renderApp("/payroll/settings");
    expect(await screen.findByText("No components yet")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Add a component" })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Use letters, digits, - or _.")).toBeTruthy();
  });

  it("builds a structure from components", async () => {
    let sent: { lines: Record<string, unknown>[] } | null = null;
    server.use(
      meHandler(withPay(["payroll.structure.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/components", () => HttpResponse.json([COMPONENT, TAX])),
      http.get("*/api/v1/payroll/structures", () => HttpResponse.json([])),
      http.post("*/api/v1/payroll/structures", async ({ request }) => {
        sent = (await request.json()) as { lines: Record<string, unknown>[] };
        return HttpResponse.json(STRUCTURE, { status: 201 });
      }),
    );
    renderApp("/payroll/settings");
    expect(await screen.findByText("No structures yet")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Add a structure" })[0]!);
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Staff" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a component" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a component" }));
    fireEvent.change(within(dialog).getByLabelText("Amount of line 2"), {
      target: { value: "500" },
    });
    expect(within(dialog).getByLabelText("Percent of line 1")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Structure added")).toBeTruthy();
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent!.lines).toEqual([
      { component_id: "c1", amount: null, percent: null },
      { component_id: "c2", amount: "500", percent: null },
    ]);
  });

  it("is not found without a settings permission", async () => {
    server.use(meHandler(withPay(["payroll.run.view"])), ...background());
    renderApp("/payroll/settings");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });
});

// --- pay tab ------------------------------------------------------------------------------------

const EMPLOYEE = {
  id: "e9",
  employee_code: "E00009",
  first_name: "Nadia",
  last_name: "Islam",
  full_name: "Nadia Islam",
  job_title: "Analyst",
  department: null,
  branch: null,
  manager: null,
  status: "active",
};

function profile(permissions: string[], handlers: ReturnType<typeof http.get>[] = []) {
  server.use(
    meHandler(withPay(["people.employee.view", ...permissions])),
    csrf,
    ...background(),
    http.get("*/api/v1/employees/e9", () => HttpResponse.json(EMPLOYEE)),
    ...handlers,
    http.get("*/api/v1/payroll/salary-changes", () => page([])),
  );
}

const CHANGE = {
  id: "ch1",
  employee: person({ id: "e9", full_name: "Nadia Islam", employee_code: "E00009" }),
  status: "pending",
  effective_from: "2026-12-01",
  reason: "Annual review",
  requested_by: { id: "u2", name: "Mina Hr" },
  requested_at: "2026-11-20T08:00:00Z",
  decided_by: null,
  decided_at: null,
  decision_note: "",
  current: { structure: { id: "s1", name: "Staff" }, basic: "50000.00" },
  proposed: {
    structure: { id: "s1", name: "Staff" },
    basic: "55000.00",
    effective_from: "2026-12-01",
    overrides: [],
  },
  can: { approve: true, reject: true, cancel: false },
};

describe("pay tab", () => {
  it("shows the salary, the history and the payslips", async () => {
    profile(
      ["payroll.salary.view", "payroll.payslip.view"],
      [
        http.get("*/api/v1/payroll/employees/e9/salary", () =>
          HttpResponse.json([
            SALARY,
            {
              ...SALARY,
              id: "sal0",
              basic: "40000.00",
              effective_from: "2025-01-01",
              effective_to: "2025-12-31",
              overrides: [],
            },
          ]),
        ),
        http.get("*/api/v1/payroll/employees/e9/payslips", () =>
          page([
            {
              id: "ps1",
              month: "2026-11",
              currency: "BDT",
              net: "68500.00",
              employee: person(),
              items: [],
              days: {},
            },
          ]),
        ),
      ],
    );
    renderApp("/employees/e9?tab=pay");
    expect(await screen.findByText("Staff", { selector: "dd" })).toBeTruthy();
    expect(screen.getAllByText("USD 50,000.00").length).toBeGreaterThan(0);
    expect(screen.getByText("Income tax USD 700.00", { selector: "dd" })).toBeTruthy();
    expect(screen.getByText("USD 40,000.00")).toBeTruthy();
    expect(screen.getByText("Ongoing")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download payslip for November 2026" })).toBeTruthy();
    // Without the manage permission nothing can be changed.
    expect(screen.queryByRole("button", { name: "Change salary" })).toBeNull();
  });

  it("is offered for the payslip right alone and shows no salary section", async () => {
    profile(
      ["payroll.payslip.view"],
      [
        http.get("*/api/v1/payroll/employees/e9/payslips", () =>
          page([
            {
              id: "ps1",
              month: "2026-11",
              currency: "BDT",
              net: "68500.00",
              employee: person(),
              items: [],
              days: {},
            },
          ]),
        ),
      ],
    );
    renderApp("/employees/e9?tab=pay");
    expect(
      await screen.findByRole("button", { name: "Download payslip for November 2026" }),
    ).toBeTruthy();
    expect(screen.queryByText("Salary", { selector: "h2, h3" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign a salary" })).toBeNull();
  });

  it("is not offered without payroll.salary.view", async () => {
    profile([]);
    renderApp("/employees/e9");
    expect(await screen.findByRole("tab", { name: "Personal" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Pay" })).toBeNull();
  });

  it("assigns a salary with an override", async () => {
    let sent: Record<string, unknown> | null = null;
    profile(
      ["payroll.salary.view", "payroll.salary.manage"],
      [
        http.get("*/api/v1/payroll/employees/e9/salary", () => HttpResponse.json([])),
        http.get("*/api/v1/payroll/structures", () => HttpResponse.json([STRUCTURE])),
        http.post("*/api/v1/payroll/employees/e9/salary", async ({ request }) => {
          sent = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json(CHANGE, { status: 202 });
        }),
      ],
    );
    renderApp("/employees/e9?tab=pay");
    expect(await screen.findByText("No salary yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Assign a salary" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Staff" });
    fireEvent.change(within(dialog).getByLabelText("Structure"), { target: { value: "s1" } });
    fireEvent.change(within(dialog).getByLabelText("Basic salary"), {
      target: { value: "50000" },
    });
    fireEvent.change(within(dialog).getByLabelText("Effective from"), {
      target: { value: "2026-12-01" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason for the change"), {
      target: { value: "Annual review" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add an override" }));
    fireEvent.change(within(dialog).getByLabelText("Override value of line 1"), {
      target: { value: "20" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Sent for approval/)).toBeTruthy();
    expect(sent).toEqual({
      structure_id: "s1",
      basic: "50000",
      effective_from: "2026-12-01",
      reason: "Annual review",
      overrides: [{ component_id: "c1", amount: null, percent: "20" }],
    });
  });
});

describe("salary changes", () => {
  it("shows a waiting change on the Pay tab and blocks a second request", async () => {
    profile(
      ["payroll.salary.view", "payroll.salary.manage"],
      [
        http.get("*/api/v1/payroll/employees/e9/salary", () => HttpResponse.json([SALARY])),
        http.get("*/api/v1/payroll/salary-changes", () => page([CHANGE])),
      ],
    );
    renderApp("/employees/e9?tab=pay");
    expect(await screen.findByText(/A salary change is waiting for approval/)).toBeTruthy();
    expect(screen.getByText("Staff · USD 55,000.00", { exact: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change salary" })).toHaveProperty("disabled", true);
  });

  it("offers no salary change on your own record (the server says OWN_SALARY)", async () => {
    server.use(
      meHandler(
        withPay(["people.employee.view", "payroll.salary.view", "payroll.salary.manage"], {
          employee: {
            id: "e9",
            employee_code: "E00009",
            full_name: "Nadia Islam",
            job_title: "Staff",
          },
        }),
      ),
      csrf,
      ...background(),
      http.get("*/api/v1/employees/e9", () => HttpResponse.json(EMPLOYEE)),
      http.get("*/api/v1/payroll/employees/e9/salary", () => HttpResponse.json([SALARY])),
      http.get("*/api/v1/payroll/salary-changes", () => page([])),
    );
    renderApp("/employees/e9?tab=pay");
    expect(await screen.findByText("Staff", { selector: "dd" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change salary" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Assign a salary" })).toBeNull();
  });

  it("shows the status only when the server hides the amounts", async () => {
    server.use(
      meHandler(withPay(["payroll.salary.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/salary-changes", () =>
        page([
          {
            ...CHANGE,
            amounts_visible: false,
            current: {},
            proposed: {
              structure: null,
              basic: "",
              effective_from: CHANGE.effective_from,
              overrides: [],
            },
            can: { approve: false, reject: false, cancel: false },
          },
        ]),
      ),
    );
    renderApp("/payroll/salary-changes");
    expect(await screen.findByText("Nadia Islam (E00009)")).toBeTruthy();
    // The filter and the status pill both say Waiting.
    expect(screen.getAllByText("Waiting").length).toBeGreaterThan(1);
    expect(screen.getByText(/Not shown to you/)).toBeTruthy();
    expect(screen.queryByText("Now")).toBeNull();
    expect(screen.queryByText(/USD/)).toBeNull();
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it("lets an approver approve and reject with a note", async () => {
    const decisions: string[] = [];
    server.use(
      meHandler(withPay(["payroll.salary.approve"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/salary-changes", () => page([CHANGE])),
      http.post("*/api/v1/payroll/salary-changes/ch1/approve", () => {
        decisions.push("approve");
        return HttpResponse.json({ ...CHANGE, status: "approved" });
      }),
      http.post("*/api/v1/payroll/salary-changes/ch1/reject", async ({ request }) => {
        decisions.push(`reject:${((await request.json()) as { note: string }).note}`);
        return HttpResponse.json({ ...CHANGE, status: "rejected" });
      }),
    );
    renderApp("/payroll/salary-changes");
    expect(await screen.findByText("Nadia Islam (E00009)")).toBeTruthy();
    expect(screen.getByText("Asked by Mina Hr", { exact: false })).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Reject the salary change for Nadia Islam" }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Note"), { target: { value: "Over budget" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(decisions).toEqual(["reject:Over budget"]));
    fireEvent.click(
      screen.getByRole("button", { name: "Approve the salary change for Nadia Islam" }),
    );
    await waitFor(() => expect(decisions).toEqual(["reject:Over budget", "approve"]));
  });

  it("is hidden from someone with no salary right", async () => {
    server.use(meHandler(withPay(["payroll.run.view"])), csrf, ...background());
    renderApp("/payroll/salary-changes");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });
});

// --- inputs -------------------------------------------------------------------------------------

const INPUT_ROW = {
  employee: person(),
  by_source: {
    attendance: { present_days: "20.00", absent_days: "1.00" },
    import: { present_days: "21.00" },
    manual: { unpaid_leave_days: "1.00" },
  },
  values: { present_days: "21.00", absent_days: "1.00", unpaid_leave_days: "1.00" },
  sources: { present_days: "import", absent_days: "attendance", unpaid_leave_days: "manual" },
  overrides: [],
};
const gridHandler = (status = "open") =>
  http.get("*/api/v1/payroll/periods/:month/inputs", () =>
    HttpResponse.json({
      count: 1,
      page: 1,
      page_size: 20,
      results: [INPUT_ROW],
      period: { month: "2026-12", status },
    }),
  );

describe("inputs", () => {
  it("shows each value with its source and explains the precedence", async () => {
    server.use(meHandler(withPay(["payroll.input.manage"])), ...background(), gridHandler());
    renderApp("/payroll/inputs");
    expect(await screen.findByText("Karim Hossain")).toBeTruthy();
    expect(screen.getByText(/a manual entry beats an import/i)).toBeTruthy();
    const row = screen.getByRole("row", { name: /Karim Hossain/ });
    expect(within(row).getByText("Manual entry")).toBeTruthy();
    expect(within(row).getByText("Import")).toBeTruthy();
    expect(within(row).getByText("OrgFlow modules")).toBeTruthy();
  });

  it("saves only what was changed and sends null to clear", async () => {
    let sent: { rows: Record<string, unknown>[] } | null = null;
    server.use(
      meHandler(withPay(["payroll.input.manage"])),
      csrf,
      ...background(),
      gridHandler(),
      http.put("*/api/v1/payroll/periods/:month/inputs", async ({ request }) => {
        sent = (await request.json()) as { rows: Record<string, unknown>[] };
        return HttpResponse.json({ changed: 1 });
      }),
    );
    renderApp("/payroll/inputs");
    fireEvent.click(await screen.findByRole("button", { name: "Edit inputs of Karim Hossain" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Import: 21/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Overtime hours"), { target: { value: "4" } });
    fireEvent.change(within(dialog).getByLabelText("Unpaid leave days"), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Inputs saved")).toBeTruthy();
    expect(sent!.rows).toEqual([
      { employee_id: "p1", overtime_hours: "4", unpaid_leave_days: null },
    ]);
  });

  it("cannot be edited once the month is final", async () => {
    server.use(
      meHandler(withPay(["payroll.input.manage"])),
      ...background(),
      gridHandler("finalized"),
    );
    renderApp("/payroll/inputs");
    expect(await screen.findByText(/This month is finalized/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit inputs of/ })).toBeNull();
  });

  it("is not found without payroll.input.manage", async () => {
    server.use(meHandler(withPay(["payroll.run.view"])), ...background());
    renderApp("/payroll/inputs");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });
});

// --- imports ------------------------------------------------------------------------------------

const FIELDS = [
  { field: "employee_code", label: "Employee code", required: true },
  { field: "present_days", label: "Days present", required: false },
  { field: "unpaid_leave_days", label: "Unpaid leave days", required: false },
];
const batch = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  kind: "attendance",
  month: "2026-12",
  status: "uploaded",
  file_name: "inputs.csv",
  file_type: "csv",
  sheet_name: "",
  has_header: true,
  mapping: {},
  columns: ["employee_code", "Days present", "Unpaid leave days"],
  template: null,
  total_rows: 2,
  valid_rows: 0,
  error_rows: 0,
  imported_rows: 0,
  errors: [],
  preview: [],
  fields: FIELDS,
  uploaded_at: "2026-12-15T08:00:00Z",
  committed_at: null,
  ...over,
});

describe("imports", () => {
  function importHandlers(
    checked: Record<string, unknown>,
    extra: ReturnType<typeof http.get>[] = [],
  ) {
    server.use(
      meHandler(withPay(["payroll.import.manage"])),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/import-templates", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/imports", () =>
        HttpResponse.json({ count: 0, page: 1, page_size: 10, results: [] }),
      ),
      http.post("*/api/v1/payroll/imports", () => HttpResponse.json(batch(), { status: 201 })),
      http.post("*/api/v1/payroll/imports/b1/validate", () => HttpResponse.json(checked)),
      ...extra,
    );
  }
  const upload = async () => {
    renderApp("/payroll/imports");
    const input = await screen.findByLabelText("File");
    fireEvent.change(input, {
      target: { files: [new File(["employee_code\nE1"], "inputs.csv", { type: "text/csv" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload and continue" }));
    expect(await screen.findByText("Match columns")).toBeTruthy();
  };

  it("downloads a sample file for the chosen kind, office and department", async () => {
    const asked: string[] = [];
    importHandlers(batch(), [
      http.get("*/api/v1/branches", () =>
        HttpResponse.json({
          count: 1,
          page: 1,
          page_size: 100,
          results: [{ id: "b-dhk", name: "Dhaka Office", is_active: true }],
        }),
      ),
      http.get("*/api/v1/payroll/imports/sample", ({ request }) => {
        asked.push(new URL(request.url).search);
        return new HttpResponse("\ufeffEmployee code\r\n", {
          headers: { "content-type": "text/csv" },
        });
      }),
    ]);
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => undefined;
    renderApp("/payroll/imports");
    expect(await screen.findByText("1. Download a sample file")).toBeTruthy();
    expect(
      screen.getByText(
        "The sample lists your employees with empty columns. Fill in the values, save, and upload it below.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download sample" }));
    await waitFor(() => expect(asked.length).toBe(1));
    expect(asked[0]).toMatch(/^\?kind=attendance&month=\d{4}-\d{2}$/);
    await screen.findByRole("option", { name: "Dhaka Office" });
    fireEvent.change(screen.getByLabelText("Office"), { target: { value: "b-dhk" } });
    fireEvent.click(screen.getByRole("radio", { name: "Adjustments" }));
    fireEvent.click(screen.getByRole("button", { name: "Download sample" }));
    await waitFor(() => expect(asked.length).toBe(2));
    expect(asked[1]).toContain("kind=adjustments");
    expect(asked[1]).toContain("branch=b-dhk");
  });

  it("matches columns by name, shows the row problems and holds the import back", async () => {
    let mapping: Record<string, unknown> | null = null;
    importHandlers(
      batch({
        status: "validated",
        mapping: { employee_code: "employee_code" },
        total_rows: 2,
        valid_rows: 1,
        error_rows: 1,
        errors: [
          {
            row: 3,
            errors: [
              {
                field: "employee_code",
                code: "EMPLOYEE_NOT_FOUND",
                message: "No employee 'E999' was employed in this month.",
              },
            ],
          },
        ],
        preview: [
          { row: 2, values: ["E00002", "21", "1"], errors: [] },
          { row: 3, values: ["E999", "20", ""], errors: [{ message: "x" }] },
        ],
      }),
    );
    server.use(
      http.post("*/api/v1/payroll/imports/b1/validate", async ({ request }) => {
        mapping = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          batch({
            status: "validated",
            valid_rows: 1,
            error_rows: 1,
            errors: [
              {
                row: 3,
                errors: [
                  {
                    field: "employee_code",
                    code: "X",
                    message: "No employee 'E999' was employed in this month.",
                  },
                ],
              },
            ],
            preview: [{ row: 3, values: ["E999", "20", ""], errors: [{ message: "x" }] }],
          }),
        );
      }),
    );
    await upload();
    // The names of the columns suggest the mapping.
    expect((screen.getByLabelText("Employee code (required)") as HTMLSelectElement).value).toBe(
      "employee_code",
    );
    expect((screen.getByLabelText("Days present") as HTMLSelectElement).value).toBe("Days present");
    fireEvent.click(screen.getByRole("button", { name: "Check the file" }));
    expect(await screen.findByText("No employee 'E999' was employed in this month.")).toBeTruthy();
    expect(mapping).toMatchObject({
      has_header: true,
      mapping: {
        employee_code: "employee_code",
        present_days: "Days present",
        unpaid_leave_days: "Unpaid leave days",
      },
    });
    const commit = screen.getByRole("button", { name: "Import" }) as HTMLButtonElement;
    expect(commit.disabled).toBe(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Import only the rows without problems" }),
    );
    expect(commit.disabled).toBe(false);
  });

  it("shows the numbers that will be saved next to the cells of the file", async () => {
    importHandlers(
      batch({
        status: "validated",
        mapping: { employee_code: "employee_code", absent_days: "Days present" },
        total_rows: 1,
        valid_rows: 1,
        preview: [
          {
            row: 2,
            values: ["E00002", "5,000", "1"],
            parsed: { absent_days: "5000.00" },
            errors: [],
          },
        ],
      }),
    );
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "Check the file" }));
    expect(await screen.findByRole("columnheader", { name: "Will be saved as" })).toBeTruthy();
    expect(screen.getByText(/5000\.00/)).toBeTruthy();
  });

  it("commits a clean file and says how many rows went in", async () => {
    let skip: unknown = "unset";
    importHandlers(
      batch({
        status: "validated",
        valid_rows: 2,
        error_rows: 0,
        preview: [{ row: 2, values: ["E1", "21", ""], errors: [] }],
      }),
      [
        http.post("*/api/v1/payroll/imports/b1/commit", async ({ request }) => {
          skip = ((await request.json()) as { skip_invalid: boolean }).skip_invalid;
          return HttpResponse.json(batch({ status: "committed", valid_rows: 2, imported_rows: 2 }));
        }),
      ],
    );
    await upload();
    fireEvent.click(screen.getByRole("button", { name: "Check the file" }));
    expect(await screen.findByText("Every row can be imported.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Import another file")).toBeTruthy();
    expect(screen.getAllByText("2 rows imported.").length).toBeGreaterThan(0);
    expect(skip).toBe(false);
  });

  it("asks for a file before uploading", async () => {
    importHandlers(batch());
    renderApp("/payroll/imports");
    fireEvent.click(await screen.findByRole("button", { name: "Upload and continue" }));
    expect(await screen.findByText("Choose a file to upload.")).toBeTruthy();
  });

  it("lists earlier imports", async () => {
    server.use(
      meHandler(withPay(["payroll.import.manage"])),
      ...background(),
      http.get("*/api/v1/payroll/import-templates", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/imports", () =>
        HttpResponse.json({
          count: 1,
          page: 1,
          page_size: 10,
          results: [batch({ status: "committed", imported_rows: 2 })],
        }),
      ),
    );
    renderApp("/payroll/imports");
    expect(await screen.findByRole("cell", { name: "inputs.csv" })).toBeTruthy();
    expect(screen.getByText("Imported")).toBeTruthy();
  });
});

// --- runs ---------------------------------------------------------------------------------------

describe("runs", () => {
  it("lists runs with their figures and starts a new one", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(withPay(ALL)),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/runs", () => page([run()])),
      http.post("*/api/v1/payroll/runs", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(run({ id: "r9", status: "draft" }), { status: 201 });
      }),
      http.get("*/api/v1/payroll/runs/r9", () =>
        HttpResponse.json(run({ id: "r9", status: "draft" })),
      ),
    );
    renderApp("/payroll/runs");
    expect(await screen.findByRole("link", { name: "November 2026" })).toBeTruthy();
    expect(screen.getByText("BDT 117,000.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start a run" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Month"), { target: { value: "2026-12" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Start a run" }));
    expect(
      await screen.findByRole("heading", { name: "Payroll run for November 2026" }),
    ).toBeTruthy();
    expect(sent).toEqual({ year: 2026, month: 12 });
  });

  it("does not offer to start a run to someone who may only look", async () => {
    server.use(
      meHandler(withPay(["payroll.run.view"])),
      ...background(),
      http.get("*/api/v1/payroll/runs", () => page([run()])),
    );
    renderApp("/payroll/runs");
    expect(await screen.findByRole("link", { name: "November 2026" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start a run" })).toBeNull();
  });

  function runPage(status: Record<string, unknown>, extra: ReturnType<typeof http.get>[] = []) {
    server.use(
      ...extra,
      meHandler(withPay(ALL)),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/runs/r1", () => HttpResponse.json(run(status))),
      http.get("*/api/v1/payroll/runs/r1/lines", () => page([line()])),
      http.get("*/api/v1/payroll/runs/r1/adjustments", () => HttpResponse.json([])),
    );
  }

  it("shows the totals and drills into the items of a line", async () => {
    runPage({});
    renderApp("/payroll/runs/r1");
    expect(await screen.findByText("Karim Hossain")).toBeTruthy();
    expect(screen.getByText("BDT 70,000.00")).toBeTruthy();
    expect(screen.getAllByText("BDT 117,000.00").length).toBeGreaterThan(0);
    expect(screen.getByText("21 / 22")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Details of Karim Hossain" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Unpaid leave")).toBeTruthy();
    expect(within(dialog).getByText("1 unpaid days x 1,500.00 (daily rate)")).toBeTruthy();
    expect(within(dialog).getByText("BDT 68,500.00")).toBeTruthy();
  });

  it("calculates a draft and shows progress while a job works", async () => {
    let state = "draft";
    runPage({}, [
      http.get("*/api/v1/payroll/runs/r1", () => HttpResponse.json(run({ status: state }))),
      http.post("*/api/v1/payroll/runs/r1/calculate", () => {
        state = "calculating";
        return HttpResponse.json(run({ status: "calculating" }), { status: 202 });
      }),
    ]);
    renderApp("/payroll/runs/r1");
    expect(await screen.findByText("Not calculated yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    expect(
      await screen.findByText("Calculating the run. This page updates by itself."),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Recalculate" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("blocks finalizing a stale run on the page and asks to recalculate", async () => {
    runPage({
      stale: true,
      can: { calculate: true, finalize: false, publish: false, discard: true },
    });
    renderApp("/payroll/runs/r1");
    expect(await screen.findByText(/changed after this calculation/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Finalize run" })).toBeNull();
    expect(screen.getByRole("button", { name: "Recalculate" })).toBeTruthy();
  });

  it("adds a bonus as an adjustment", async () => {
    let sent: Record<string, unknown> | null = null;
    runPage({}, [
      http.get("*/api/v1/payroll/components", () => HttpResponse.json([COMPONENT])),
      http.get("*/api/v1/employees", () =>
        page([{ ...EMPLOYEE, id: "p1", full_name: "Karim Hossain", employee_code: "E00002" }]),
      ),
      http.post("*/api/v1/payroll/runs/r1/adjustments", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1" }, { status: 201 });
      }),
    ]);
    renderApp("/payroll/runs/r1");
    fireEvent.click(await screen.findByRole("tab", { name: "Adjustments" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add an adjustment" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Employee" }));
    fireEvent.click(await screen.findByRole("option", { name: /Karim Hossain/ }));
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "Eid bonus" } });
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "5000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add an adjustment" }));
    expect(await screen.findByText("Adjustment added")).toBeTruthy();
    expect(sent).toEqual({
      employee_id: "p1",
      kind: "earning",
      label: "Eid bonus",
      amount: "5000",
    });
  });

  it("tells the person typing a note that the employee sees it", async () => {
    runPage({}, [http.get("*/api/v1/payroll/components", () => HttpResponse.json([COMPONENT]))]);
    renderApp("/payroll/runs/r1");
    fireEvent.click(await screen.findByRole("tab", { name: "Adjustments" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add an adjustment" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("The employee sees this note on their payslip.")).toBeTruthy();
  });

  it("finalizes after a confirmation", async () => {
    let finalized: unknown = null;
    runPage({}, [
      http.post("*/api/v1/payroll/runs/r1/finalize", async ({ request }) => {
        finalized = await request.json();
        return HttpResponse.json(run({ status: "finalized" }));
      }),
    ]);
    renderApp("/payroll/runs/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Finalize run" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Finalizing locks this run/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Finalize run" }));
    expect(await screen.findByText("Run finalized")).toBeTruthy();
    expect(finalized).toEqual({});
  });

  it("asks for the separation-of-duties confirmation when the user's own line is in the run", async () => {
    let body: unknown = null;
    runPage({}, [
      http.get("*/api/v1/payroll/runs/r1/lines", () =>
        page([
          line({
            id: "own",
            employee: person({ id: "e1", employee_code: "E1", full_name: "Rina Pay" }),
          }),
        ]),
      ),
      http.post("*/api/v1/payroll/runs/r1/finalize", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(run({ status: "finalized" }));
      }),
    ]);
    renderApp("/payroll/runs/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Finalize run" }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("This run includes your own pay line.")).toBeTruthy();
    const confirm = within(dialog).getByRole("button", {
      name: "Finalize run",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: /my own pay line is in this run/ }),
    );
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(await screen.findByText("Run finalized")).toBeTruthy();
    expect(body).toEqual({ confirm_own_line: true });
  });

  it("falls back to the server's SELF_PAYROLL answer", async () => {
    let calls = 0;
    runPage({}, [
      http.post("*/api/v1/payroll/runs/r1/finalize", () => {
        calls += 1;
        return calls === 1
          ? ERROR("SELF_PAYROLL", "x", 403)
          : HttpResponse.json(run({ status: "finalized" }));
      }),
    ]);
    renderApp("/payroll/runs/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Finalize run" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Finalize run" }));
    expect(await within(dialog).findByText("This run includes your own pay line.")).toBeTruthy();
    fireEvent.click(
      within(dialog).getByRole("checkbox", { name: /my own pay line is in this run/ }),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Finalize run" }));
    expect(await screen.findByText("Run finalized")).toBeTruthy();
  });

  it("publishes the payslips of a final run and shows the progress", async () => {
    let published = 0;
    runPage({}, [
      http.get("*/api/v1/payroll/runs/r1", () =>
        HttpResponse.json(
          run({
            status: "finalized",
            can: { calculate: false, finalize: false, publish: true, discard: false },
            payslips: { total: 2, published, pending: 2 - published },
          }),
        ),
      ),
      http.post("*/api/v1/payroll/runs/r1/publish", () => {
        published = 2;
        return HttpResponse.json(run({ status: "finalized" }), { status: 202 });
      }),
    ]);
    renderApp("/payroll/runs/r1");
    expect(await screen.findByText(/Payslips are not published yet/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Publish payslips" }));
    expect(await screen.findByText(/Publishing payslips/)).toBeTruthy();
    expect(
      await screen.findByText(/All 2 payslips are published/, {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish payslips" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Recalculate" })).toBeNull();
  });

  it("does not let someone who may only view change a run", async () => {
    server.use(
      meHandler(withPay(["payroll.run.view"])),
      ...background(),
      http.get("*/api/v1/payroll/runs/r1", () => HttpResponse.json(run())),
      http.get("*/api/v1/payroll/runs/r1/lines", () => page([line()])),
      http.get("*/api/v1/payroll/runs/r1/adjustments", () => HttpResponse.json([])),
    );
    renderApp("/payroll/runs/r1");
    expect(await screen.findByText("Karim Hossain")).toBeTruthy();
    for (const name of ["Recalculate", "Finalize run", "Discard run"])
      expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("shows warnings and the people left out", async () => {
    runPage({
      warnings: ["month_not_finished", "no_amount:HRA"],
      skipped: [{ employee_id: "x", code: "E00077", reason: "no_salary" }],
    });
    renderApp("/payroll/runs/r1");
    expect(
      await screen.findByText("The month is not over yet. Inputs may still change."),
    ).toBeTruthy();
    expect(screen.getByText(/HRA has no amount/)).toBeTruthy();
    expect(screen.getByText(/E00077 \(no salary\)/)).toBeTruthy();
  });

  it("explains the warning for a person with no attendance found", () => {
    expect(warningText("no_attendance_records")).toMatch(/no attendance/);
  });

  it("counts the current month in the organization's time zone", () => {
    const late = new Date("2031-02-28T20:00:00Z"); // already 1 March in Dhaka (UTC+6)
    expect(currentMonth("Asia/Dhaka", late)).toBe("2031-03");
    expect(currentMonth("UTC", late)).toBe("2031-02");
    expect(currentMonth("Not/AZone", late)).toMatch(/^\d{4}-\d{2}$/);
  });
});

// --- reports ------------------------------------------------------------------------------------

describe("reports", () => {
  it("shows totals by department, by component and month over month", async () => {
    server.use(
      meHandler(withPay(["payroll.report.view", "payroll.run.view"])),
      ...background(),
      http.get("*/api/v1/payroll/runs", () => page([run({ status: "finalized" })])),
      http.get("*/api/v1/payroll/reports/run-summary", () =>
        HttpResponse.json({
          report: "run-summary",
          month: "2026-11",
          currency: "BDT",
          group: "department",
          rows: [
            {
              group: { id: "d1", name: "Engineering" },
              employees: 2,
              gross: "120000.00",
              deductions: "3000.00",
              net: "117000.00",
            },
          ],
          totals: { employees: 2, gross: "120000.00", deductions: "3000.00", net: "117000.00" },
        }),
      ),
      http.get("*/api/v1/payroll/reports/components", () =>
        HttpResponse.json({
          report: "components",
          month: "2026-11",
          currency: "BDT",
          rows: [
            { code: "HRA", name: "House rent", kind: "earning", employees: 2, total: "40000.00" },
          ],
        }),
      ),
      http.get("*/api/v1/payroll/reports/month-over-month", () =>
        HttpResponse.json({
          report: "month-over-month",
          rows: [
            {
              month: "2026-10",
              status: "finalized",
              employees: 2,
              gross: "100000.00",
              deductions: "0.00",
              net: "100000.00",
              net_change: null,
              net_change_percent: null,
            },
            {
              month: "2026-11",
              status: "finalized",
              employees: 2,
              gross: "120000.00",
              deductions: "3000.00",
              net: "117000.00",
              net_change: "17000.00",
              net_change_percent: "17.00",
            },
          ],
        }),
      ),
    );
    renderApp("/payroll/reports");
    expect(await screen.findByRole("cell", { name: "Engineering" })).toBeTruthy();
    expect(await screen.findByRole("cell", { name: "House rent" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download Totals by group as CSV" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Month over month" }));
    expect(await screen.findByText("BDT 17,000.00 (17%)")).toBeTruthy();
  });

  it("is not found without payroll.report.view", async () => {
    server.use(meHandler(withPay(["payroll.run.view"])), ...background());
    renderApp("/payroll/reports");
    expect(await screen.findByText("Page not found")).toBeTruthy();
  });
});

// --- payslips -----------------------------------------------------------------------------------

const PAYSLIP = {
  id: "ps1",
  month: "2026-11",
  currency: "BDT",
  employee: person({ id: "e1", employee_code: "E1", full_name: "Rina Pay" }),
  gross: "70000.00",
  deductions: "1500.00",
  net: "68500.00",
  published_at: "2026-12-02T08:00:00Z",
  file_id: "f1",
  days: {
    calendar: 30,
    employed: 30,
    working: 22,
    payable: "21.00",
    unpaid: "1.00",
    absent: "0.00",
  },
  items: line().items,
};

describe("my payslips", () => {
  it("lists the person's own payslips without any payroll permission", async () => {
    server.use(
      meHandler(withPay([])),
      ...background(),
      http.get("*/api/v1/payroll/me/payslips", () => page([{ ...PAYSLIP, items: [] }])),
    );
    renderApp("/payroll/payslips");
    expect(await screen.findByRole("link", { name: "November 2026" })).toBeTruthy();
    expect(screen.getByText("BDT 68,500.00")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download payslip for November 2026" })).toBeTruthy();
  });

  it("says when nothing is published yet", async () => {
    server.use(
      meHandler(withPay([])),
      ...background(),
      http.get("*/api/v1/payroll/me/payslips", () => page([])),
    );
    renderApp("/payroll/payslips");
    expect(await screen.findByText("No payslips yet")).toBeTruthy();
  });

  it("opens one payslip from a notification link and downloads the PDF", async () => {
    let downloaded = false;
    server.use(
      meHandler(withPay([])),
      ...background(),
      http.get("*/api/v1/payroll/payslips/ps1", () => HttpResponse.json(PAYSLIP)),
      http.get("*/api/v1/payroll/payslips/ps1/download", () => {
        downloaded = true;
        return new HttpResponse("%PDF-1.4", { headers: { "content-type": "application/pdf" } });
      }),
    );
    URL.createObjectURL = () => "blob:x";
    URL.revokeObjectURL = () => undefined;
    renderApp("/payroll/payslips/ps1");
    expect(await screen.findByRole("heading", { name: "Payslip for November 2026" })).toBeTruthy();
    expect(screen.getByText("Basic salary")).toBeTruthy();
    expect(screen.getAllByText("BDT 1,500.00").length).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Download payslip for November 2026" }));
    await waitFor(() => expect(downloaded).toBe(true));
  });

  it("is not found for someone else's payslip", async () => {
    server.use(
      meHandler(withPay([])),
      ...background(),
      http.get("*/api/v1/payroll/payslips/other", () => ERROR("NOT_FOUND", "no", 404)),
    );
    renderApp("/payroll/payslips/other");
    expect(await screen.findByText("Not found, or not available to you.")).toBeTruthy();
  });
});

describe("month chooser in the organization's time zone", () => {
  it("starts at the organization's month, not the browser's", () => {
    // 2031-03-31 20:00 UTC is already April in Dhaka (UTC+6) and still March in UTC.
    const now = new Date("2031-03-31T20:00:00Z");
    expect(recentMonths(2, "Asia/Dhaka", now)[0]?.value).toBe("2031-04");
    expect(recentMonths(2, "UTC", now).map((m) => m.value)).toEqual(["2031-03", "2031-02"]);
    expect(
      recentMonths(3, "Asia/Dhaka", new Date("2031-01-31T20:00:00Z")).map((m) => m.value),
    ).toEqual(["2031-02", "2031-01", "2030-12"]);
  });
});

// --- statutory items: income tax, provident fund, gratuity, bonuses ----------------------------

const STATUTORY = {
  tax_enabled: true,
  pf: {
    enabled: true,
    employee: { mode: "percent", value: "10.00" },
    company: { mode: "fixed", value: "2500.00" },
    eligible_months: 12,
    vesting: [{ years: 3, percent: "50.00" }],
  },
  gratuity: { enabled: true, months_per_year: "1.00", min_years: 5 },
};
const TAX_YEAR = {
  id: "ty1",
  label: "2026-27",
  start_date: "2026-07-01",
  end_date: "2027-06-30",
  is_active: true,
  slabs: [
    { up_to: "350000.00", rate: "0.00" },
    { up_to: null, rate: "6.00" },
  ],
  minimum_tax: "0.00",
  rebate_percent: "15.00",
  rebate_cap_percent: "3.00",
  rebate_cap_amount: null,
  exemptions: [],
};
const BONUS = {
  id: "b1",
  name: "Eid-ul-Fitr bonus",
  calculation: "percent_of_basic",
  value: "100.00",
  eligible_after_months: 3,
  pro_rata: true,
  taxable: true,
  is_active: true,
};

function statutoryPage(
  over: Record<string, unknown> = {},
  extra: ReturnType<typeof http.get>[] = [],
) {
  server.use(
    ...extra,
    meHandler(withPay(["payroll.component.manage", "payroll.run.view"])),
    csrf,
    ...background(),
    http.get("*/api/v1/payroll/settings/statutory", () =>
      HttpResponse.json({ ...STATUTORY, ...over }),
    ),
    http.get("*/api/v1/payroll/tax-years", () => HttpResponse.json([TAX_YEAR])),
    http.get("*/api/v1/payroll/components", () => HttpResponse.json([COMPONENT])),
    http.get("*/api/v1/payroll/bonus-types", () => HttpResponse.json([BONUS])),
  );
}

describe("statutory arithmetic of the settings example", () => {
  const slabs = [
    { up_to: "350000", rate: "0" },
    { up_to: "", rate: "6" },
  ];
  it("works out the yearly tax and the month like the server", () => {
    expect(slabTaxExample(slabs, "600000", "0")).toEqual({ tax: "15000.00", monthly: "1250.00" });
    expect(slabTaxExample(slabs, "350000", "0")).toEqual({ tax: "0.00", monthly: "0.00" });
    expect(slabTaxExample(slabs, "350001", "0")).toEqual({ tax: "0.06", monthly: "0.01" });
    expect(slabTaxExample(slabs, "400000", "5000")).toEqual({ tax: "5000.00", monthly: "416.67" });
    expect(slabTaxExample(slabs, "300000", "5000")).toEqual({ tax: "0.00", monthly: "0.00" });
  });
  it("matches the server's bands, edges and rounding", () => {
    const bd = [
      { up_to: "350000", rate: "0" },
      { up_to: "450000", rate: "5" },
      { up_to: "750000", rate: "10" },
      { up_to: "", rate: "25" },
    ];
    expect(slabTaxExample(bd, "450000", "0")?.tax).toBe("5000.00");
    expect(slabTaxExample(bd, "600000", "0")?.tax).toBe("20000.00");
    expect(slabTaxExample(bd, "450001", "0")?.tax).toBe("5000.10");
    expect(slabTaxExample(bd, "1,000,000", "0")?.tax).toBe("97500.00");
  });
  it("gives nothing for input that is not an amount", () => {
    expect(slabTaxExample(slabs, "abc", "0")).toBeNull();
    expect(
      slabTaxExample(
        [
          { up_to: "x", rate: "1" },
          { up_to: "", rate: "2" },
        ],
        "5",
        "0",
      ),
    ).toBeNull();
    expect(slabTaxExample([], "5", "0")).toBeNull();
  });
});

describe("statutory settings", () => {
  it("adds a tax year with two slabs and shows the live example", async () => {
    let sent: Record<string, unknown> | null = null;
    statutoryPage({}, [
      http.post("*/api/v1/payroll/tax-years", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(TAX_YEAR, { status: 201 });
      }),
    ]);
    renderApp("/payroll/settings?tab=tax");
    expect(await screen.findByText("2026-27")).toBeTruthy();
    expect(screen.getByText(/to confirm/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add tax year" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "2027-28" } });
    fireEvent.change(within(dialog).getByLabelText("First day"), {
      target: { value: "2027-07-01" },
    });
    fireEvent.change(within(dialog).getByLabelText("Last day"), {
      target: { value: "2028-06-30" },
    });
    fireEvent.change(within(dialog).getAllByLabelText("Up to")[0]!, {
      target: { value: "350000" },
    });
    fireEvent.change(within(dialog).getAllByLabelText("Rate (%)")[1]!, { target: { value: "6" } });
    expect(
      within(dialog).getByText(
        "Yearly taxable USD 600,000.00 → tax USD 15,000.00 → monthly USD 1,250.00",
      ),
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      label: "2027-28",
      start_date: "2027-07-01",
      end_date: "2028-06-30",
      is_active: true,
      slabs: [
        { up_to: "350000", rate: "0" },
        { up_to: null, rate: "6" },
      ],
    });
  });

  it("switches income tax on or off", async () => {
    let sent: Record<string, unknown> | null = null;
    statutoryPage({ tax_enabled: false }, [
      http.put("*/api/v1/payroll/settings/statutory", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...STATUTORY, tax_enabled: true });
      }),
    ]);
    renderApp("/payroll/settings?tab=tax");
    fireEvent.click(
      await screen.findByRole("switch", { name: "Withhold income tax from salaries" }),
    );
    await waitFor(() => expect(sent).toEqual({ tax_enabled: true }));
  });

  it("saves the provident fund settings", async () => {
    let sent: Record<string, unknown> | null = null;
    statutoryPage({}, [
      http.put("*/api/v1/payroll/settings/statutory", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(STATUTORY);
      }),
    ]);
    renderApp("/payroll/settings?tab=pf");
    expect(await screen.findByText("Employee contribution")).toBeTruthy();
    const values = screen.getAllByLabelText("Value");
    fireEvent.change(values[0]!, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      pf: {
        enabled: true,
        employee: { mode: "percent", value: "12" },
        company: { mode: "fixed", value: "2500.00" },
        eligible_months: "12",
        vesting: [{ years: "3", percent: "50.00" }],
      },
    });
  });

  it("shows the gratuity accrual of each employee", async () => {
    statutoryPage({}, [
      http.get("*/api/v1/payroll/gratuity", () =>
        page([
          {
            employee: person(),
            gratuity: {
              enabled: true,
              service_months: 74,
              service_years: 6,
              entitled: true,
              amount: "240000.00",
              basic: "40000.00",
              months_per_year: "1.00",
              min_years: 5,
              eligible_on: "2030-01-01",
            },
          },
        ]),
      ),
    ]);
    renderApp("/payroll/settings?tab=gratuity");
    expect(await screen.findByText("Karim Hossain")).toBeTruthy();
    expect(screen.getByText("USD 240,000.00")).toBeTruthy();
  });

  it("lists bonus types and adds one", async () => {
    let sent: Record<string, unknown> | null = null;
    statutoryPage({}, [
      http.post("*/api/v1/payroll/bonus-types", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(BONUS, { status: 201 });
      }),
    ]);
    renderApp("/payroll/settings?tab=bonuses");
    expect(await screen.findByText("Eid-ul-Fitr bonus")).toBeTruthy();
    expect(screen.getByText("100% of basic")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add bonus type" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Festival" } });
    // A new bonus type starts as not taxable (PO 2026-12-24 20:21).
    expect(
      (within(dialog).getByLabelText("Counts as taxable income") as HTMLInputElement).checked,
    ).toBe(false);
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "fixed" } });
    fireEvent.change(within(dialog).getByLabelText("Percent or amount"), {
      target: { value: "5000" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      name: "Festival",
      calculation: "fixed",
      value: "5000",
      eligible_after_months: 0,
      pro_rata: true,
      taxable: false,
    });
  });

  it("is hidden from someone without the settings permission", async () => {
    server.use(meHandler(withPay(["payroll.structure.manage"])), csrf, ...background());
    renderApp("/payroll/settings");
    await screen.findByRole("heading", { name: "Payroll settings" });
    expect(screen.queryByRole("tab", { name: "Income tax" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Provident fund" })).toBeNull();
  });
});

describe("statutory items on runs, payslips and the pay tab", () => {
  it("chooses the bonuses of a run and sends them with Calculate", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(withPay(ALL)),
      csrf,
      ...background(),
      http.get("*/api/v1/payroll/runs/r1", () =>
        HttpResponse.json(run({ status: "draft", bonus_type_ids: [] })),
      ),
      http.get("*/api/v1/payroll/runs/r1/lines", () => page([])),
      http.get("*/api/v1/payroll/runs/r1/adjustments", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/bonus-types", () => HttpResponse.json([BONUS])),
      http.post("*/api/v1/payroll/runs/r1/calculate", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(run({ bonus_type_ids: ["b1"] }));
      }),
    );
    renderApp("/payroll/runs/r1");
    expect(await screen.findByRole("heading", { name: "Bonuses in this run" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Eid-ul-Fitr bonus" }));
    fireEvent.click(screen.getByRole("button", { name: "Calculate" }));
    await waitFor(() => expect(sent).toEqual({ bonus_type_ids: ["b1"] }));
  });

  it("shows the company's fund part on a payslip as information", async () => {
    server.use(
      meHandler(withPay([])),
      ...background(),
      http.get("*/api/v1/payroll/payslips/ps1", () =>
        HttpResponse.json({
          ...PAYSLIP,
          info: [
            {
              code: "PF_CO",
              name: "Provident fund (company)",
              kind: "earning",
              amount: "4000.00",
              basis: "10% of basic 40,000.00, 50% vested, not paid out",
            },
          ],
        }),
      ),
    );
    renderApp("/payroll/payslips/ps1");
    expect(await screen.findByText("Employer contributions (not paid out)")).toBeTruthy();
    expect(screen.getByText("Provident fund (company)")).toBeTruthy();
    expect(screen.getByText("BDT 4,000.00")).toBeTruthy();
    // the pay above does not include it
    expect(screen.getByText("BDT 70,000.00")).toBeTruthy();
  });

  it("shows own provident fund balance on My payslips", async () => {
    server.use(
      meHandler(withPay([])),
      ...background(),
      http.get("*/api/v1/payroll/me/payslips", () => page([PAYSLIP])),
      http.get("*/api/v1/payroll/employees/e1/pf-ledger", () =>
        HttpResponse.json({
          enabled: true,
          employee_total: "4000.00",
          company_total: "2500.00",
          balance: "6500.00",
          vested_percent: "50",
          vested_company: "1250.00",
          payable_now: "5250.00",
          entries: [
            { month: "2026-11", employee: "4000.00", company: "2500.00", balance: "6500.00" },
          ],
        }),
      ),
    );
    renderApp("/payroll/payslips");
    expect(await screen.findByText("Provident fund balance")).toBeTruthy();
    expect(screen.getByText("USD 5,250.00")).toBeTruthy();
    expect(screen.getByText("50%")).toBeTruthy();
  });

  it("shows nothing about the fund when it is not used", async () => {
    server.use(
      meHandler(withPay([])),
      ...background(),
      http.get("*/api/v1/payroll/me/payslips", () => page([PAYSLIP])),
      http.get("*/api/v1/payroll/employees/e1/pf-ledger", () =>
        HttpResponse.json({
          enabled: false,
          employee_total: "0.00",
          company_total: "0.00",
          balance: "0.00",
          vested_percent: "100",
          vested_company: "0.00",
          payable_now: "0.00",
          entries: [],
        }),
      ),
    );
    renderApp("/payroll/payslips");
    await screen.findByText("My payslips", { selector: "h1" });
    expect(screen.queryByText("Provident fund balance")).toBeNull();
  });

  it("saves a tax declaration and shows fund and gratuity on the Pay tab", async () => {
    let sent: Record<string, unknown> | null = null;
    profile(
      ["payroll.salary.view", "payroll.component.manage", "payroll.run.view"],
      [
        http.get("*/api/v1/payroll/employees/e9/salary", () => HttpResponse.json([])),
        http.get("*/api/v1/payroll/employees/e9/tax-declarations", () =>
          HttpResponse.json([
            {
              tax_year: {
                id: "ty1",
                label: "2026-27",
                start_date: "2026-07-01",
                end_date: "2027-06-30",
              },
              investment: "0.00",
              other_income: "0.00",
              tax_paid_elsewhere: "0.00",
              note: "",
              declared: false,
            },
          ]),
        ),
        http.put("*/api/v1/payroll/employees/e9/tax-declarations/ty1", async ({ request }) => {
          sent = (await request.json()) as Record<string, unknown>;
          return HttpResponse.json({});
        }),
        http.get("*/api/v1/payroll/employees/e9/pf-ledger", () =>
          HttpResponse.json({
            enabled: true,
            employee_total: "4000.00",
            company_total: "2500.00",
            balance: "6500.00",
            vested_percent: "0",
            vested_company: "0.00",
            payable_now: "4000.00",
            entries: [],
          }),
        ),
        http.get("*/api/v1/payroll/employees/e9/gratuity", () =>
          HttpResponse.json({
            enabled: true,
            service_months: 74,
            service_years: 6,
            entitled: true,
            amount: "240000.00",
            basic: "40000.00",
            months_per_year: "1.00",
            min_years: 5,
            eligible_on: "2030-01-01",
          }),
        ),
      ],
    );
    renderApp("/employees/e9?tab=pay");
    expect(await screen.findByText("Tax declaration")).toBeTruthy();
    expect(await screen.findByText("USD 6,500.00")).toBeTruthy();
    expect(await screen.findByText("USD 240,000.00")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Investment (for the rebate)"), {
      target: { value: "40000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save declaration" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({ investment: "40000", other_income: "0.00" });
  });
});
