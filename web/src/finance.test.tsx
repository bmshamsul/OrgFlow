/** Finance (Phase 5): navigation, expense claims, payments, budgets, advances, categories and
 * reports, with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import { barWidth } from "./financeData";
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
  "finance.expenses",
  "finance.reimbursements",
  "finance.budgets",
  "finance.advances",
  "finance.reports",
];
const withFinance = (permissions: string[], features: string[] = FEATURES, scope = "own"): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Asha Rahman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
  permissions: Object.fromEntries(permissions.map((p) => [p, [scope]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    { key: "finance", features },
  ],
});

const PERSON = {
  id: "e1",
  employee_code: "E1",
  full_name: "Asha Rahman",
  department: { id: "d1", name: "Operations" },
  branch: null,
};
const ITEM = {
  id: "i1",
  date: "2026-12-01",
  category: { id: "c1", name: "Travel", code: "TRAVEL" },
  description: "Taxi to the client",
  amount: "120.00",
  budget_id: null,
  receipt_required: false,
  receipts: [],
};
const CLAIM = {
  id: "x1",
  number: "EXP-2026-00001",
  employee: PERSON,
  title: "Client visit",
  notes: "",
  status: "submitted",
  total: "120.00",
  netted_amount: "0.00",
  due: "120.00",
  currency: "BDT",
  department: { id: "d1", name: "Operations" },
  branch: null,
  items: [ITEM],
  over_budget: false,
  submitted_at: "2026-12-02T08:00:00Z",
  approved_at: null,
  reimbursed_at: null,
  approval_request_id: "r1",
  resubmission_of: null,
  created_at: "2026-12-02T08:00:00Z",
  can_edit: false,
  can_cancel: true,
  can_resubmit: false,
  can_pay: false,
  budget_warnings: [],
  limit_warnings: [],
  history: [
    {
      from_status: "",
      to_status: "submitted",
      note: "",
      by: "u1",
      by_name: "Asha Rahman",
      at: "2026-12-02T08:00:00Z",
    },
  ],
  payment: null,
};
const CATEGORIES = [
  {
    id: "c1",
    name: "Travel",
    code: "TRAVEL",
    is_active: true,
    requires_receipt_above: "50.00",
    daily_limit: null,
    monthly_limit: null,
    in_use: true,
  },
  {
    id: "c2",
    name: "Meals",
    code: "MEALS",
    is_active: true,
    requires_receipt_above: null,
    daily_limit: "30.00",
    monthly_limit: null,
    in_use: false,
  },
];
const categories = http.get("*/api/v1/finance/categories", () => HttpResponse.json(CATEGORIES));

const LINE = {
  id: "l1",
  category_id: "c1",
  category_name: "Travel",
  allocated: "1000.00",
  spent: "400.00",
  committed: "200.00",
  remaining: "600.00",
  percent: "40.0",
  committed_percent: "60.0",
  state: "ok",
};
const BUDGET = {
  id: "b1",
  name: "Operations 2026",
  department: { id: "d1", name: "Operations" },
  owner: null,
  currency: "BDT",
  start_date: "2026-01-01",
  end_date: "2026-12-31",
  status: "active",
  allocated: "1000.00",
  spent: "400.00",
  committed: "200.00",
  remaining: "600.00",
  percent: "40.0",
  state: "ok",
  lines: [LINE],
  created_at: "2026-01-01T00:00:00Z",
  revisions: [
    {
      id: "v1",
      category_id: "c1",
      category_name: "Travel",
      previous_amount: "800.00",
      new_amount: "1000.00",
      reason: "More site visits",
      by_name: "Jahid Hasan",
      at: "2026-06-01T08:00:00Z",
    },
  ],
};
const ADVANCE = {
  id: "a1",
  number: "ADV-2026-00001",
  employee: PERSON,
  purpose: "Site trip",
  amount: "5000.00",
  currency: "BDT",
  requested_on: "2026-12-01",
  expected_settlement_on: "2026-12-20",
  status: "paid",
  repaid: "1000.00",
  outstanding: "4000.00",
  overdue: false,
  paid_on: "2026-12-03",
  method: "bank",
  reference: "TT-77",
  approval_request_id: "r2",
  resubmission_of: null,
  created_at: "2026-12-01T08:00:00Z",
  can_cancel: false,
  can_resubmit: false,
  can_pay: false,
  can_repay: true,
  paid_by: { id: "u2", name: "Jahid Hasan" },
  repayments: [
    {
      id: "p1",
      date: "2026-12-10",
      amount: "1000.00",
      method: "cash",
      note: "Partly back",
      claim_id: null,
      claim_number: "",
      recorded_by_name: "Jahid Hasan",
    },
  ],
  history: [
    {
      from_status: "",
      to_status: "requested",
      note: "",
      by: "u1",
      by_name: "Asha Rahman",
      at: "2026-12-01T08:00:00Z",
    },
  ],
};

describe("helpers", () => {
  it("clamps a bar between nothing and full", () => {
    expect(barWidth("50", "200")).toBe(25);
    expect(barWidth("500", "200")).toBe(100);
    expect(barWidth("-5", "200")).toBe(0);
    expect(barWidth("10", "0")).toBe(0);
    expect(barWidth(null, "100")).toBe(0);
  });
});

describe("navigation", () => {
  it("shows each Finance area only with its feature and permission", async () => {
    server.use(
      meHandler(
        reaching(
          withFinance([
            "finance.expense.create",
            "finance.advance.create",
            "finance.budget.view",
            "finance.report.view",
          ]),
        ),
      ),
      ...background(),
      http.get("*/api/v1/finance/expenses/me", () => page([])),
    );
    renderApp("/");
    const nav = await findNav();
    for (const name of ["My expenses", "My advances", "Budgets", "Finance reports", "Approvals"])
      expect(within(nav).getByRole("link", { name })).toBeTruthy();
    for (const name of ["Team expenses", "Payments", "Team advances", "Finance settings"])
      expect(within(nav).queryByRole("link", { name })).toBeNull();
  });

  it("hides what a switched-off feature covers", async () => {
    server.use(
      meHandler(
        withFinance(
          ["finance.expense.create", "finance.advance.create", "finance.reimbursement.manage"],
          ["finance.advances"],
        ),
      ),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "My advances" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "My expenses" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Payments" })).toBeNull();
  });

  it("shows nothing while the module is off", async () => {
    const me = withFinance(["finance.expense.create"]);
    me.modules = me.modules.filter((m) => m.key !== "finance");
    server.use(meHandler(me), ...background());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "My expenses" })).toBeNull();
  });

  it("answers not found without the permission", async () => {
    server.use(meHandler(withFinance([])), ...background());
    renderApp("/finance/settings");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });

  it("does not offer Finance pages to an Administrator who holds no Finance rights", async () => {
    server.use(meHandler(ADMIN), ...background());
    renderApp("/finance/budgets");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });
});

describe("my expenses", () => {
  it("lists claims with number, status, an over-budget flag and the organization currency", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/me", () =>
        page([{ ...CLAIM, over_budget: true, currency: "" }]),
      ),
    );
    renderApp("/finance/expenses");
    const row = (await screen.findByRole("link", { name: "Client visit" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText("EXP-2026-00001")).toBeTruthy();
    expect(within(row).getByText("Waiting for approval")).toBeTruthy();
    expect(within(row).getByText("Over budget")).toBeTruthy();
    // The claim carries no currency: the organization's (USD) is used.
    expect(within(row).getByText(/USD\s120\.00/)).toBeTruthy();
  });

  it("tells a person with no claims how to start", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/me", () => page([])),
    );
    renderApp("/finance/expenses");
    expect(await screen.findByText("No expense claims yet")).toBeTruthy();
  });

  it("makes a claim of two expenses, sends it, and never makes a second draft when sending fails", async () => {
    let creates = 0;
    let updates = 0;
    let attempts = 0;
    const got: { body?: { items: Record<string, unknown>[]; title: string } } = {};
    let patched: { items: Record<string, unknown>[] } | undefined;
    const saved = {
      ...CLAIM,
      status: "draft",
      items: [
        { ...ITEM, receipts: [{ id: "f1", name: "taxi.pdf", size: 2048 }] },
        { ...ITEM, id: "i2", category: { id: "c2", name: "Meals", code: "MEALS" } },
      ],
    };
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      csrf,
      categories,
      http.get("*/api/v1/finance/expenses/me/x1", () => HttpResponse.json(CLAIM)),
      http.get("*/api/v1/finance/expenses/me", () => page([CLAIM])),
      http.post("*/api/v1/finance/expenses/me", async ({ request }) => {
        creates += 1;
        got.body = (await request.json()) as NonNullable<typeof got.body>;
        return HttpResponse.json(saved, { status: 201 });
      }),
      http.patch("*/api/v1/finance/expenses/me/x1", async ({ request }) => {
        updates += 1;
        patched = (await request.json()) as NonNullable<typeof patched>;
        return HttpResponse.json(saved);
      }),
      http.post("*/api/v1/finance/expenses/me/x1/submit", () => {
        attempts += 1;
        if (attempts === 1)
          return HttpResponse.json(
            {
              error: {
                code: "VALIDATION_ERROR",
                message: "Check the claim.",
                details: [
                  {
                    field: "items.1.receipt_file_id",
                    code: "REQUIRED",
                    message: "Attach a receipt: Travel above 50.00 needs one.",
                  },
                ],
              },
            },
            { status: 400 },
          );
        return HttpResponse.json(CLAIM);
      }),
    );
    renderApp("/finance/expenses/new");
    fireEvent.change(await screen.findByLabelText("What is this claim for?"), {
      target: { value: "Client visit" },
    });
    const first = await screen.findByRole("group", { name: "Expense 1" });
    await waitFor(() =>
      expect((within(first).getByLabelText("Category") as HTMLSelectElement).options.length).toBe(
        3,
      ),
    );
    fireEvent.change(within(first).getByLabelText("Date"), { target: { value: "2026-12-01" } });
    fireEvent.change(within(first).getByLabelText("Category"), { target: { value: "c1" } });
    fireEvent.change(within(first).getByLabelText("What was it?"), {
      target: { value: "Taxi" },
    });
    fireEvent.change(within(first).getByLabelText("Amount"), { target: { value: "120.00" } });
    fireEvent.click(screen.getByRole("button", { name: "Add another expense" }));
    const second = await screen.findByRole("group", { name: "Expense 2" });
    fireEvent.change(within(second).getByLabelText("Date"), { target: { value: "2026-12-02" } });
    fireEvent.change(within(second).getByLabelText("Category"), { target: { value: "c2" } });
    fireEvent.change(within(second).getByLabelText("What was it?"), {
      target: { value: "Lunch" },
    });
    fireEvent.change(within(second).getByLabelText("Amount"), { target: { value: "20.50" } });
    expect(within(first).getByText(/A receipt is needed above/)).toBeTruthy();
    expect(within(second).getByText(/Daily limit/)).toBeTruthy();
    expect(screen.getByText("USD 140.50")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(attempts).toBe(1));
    // The server's message for the second expense shows in its own group.
    // (the form restarted from the saved draft, so the group is a fresh element)
    const reloaded = await screen.findByRole("group", { name: "Expense 2" });
    expect(await within(reloaded).findByText(/Attach a receipt/)).toBeTruthy();
    expect(got.body).toMatchObject({
      title: "Client visit",
      items: [
        { date: "2026-12-01", category_id: "c1", description: "Taxi", amount: "120.00" },
        { date: "2026-12-02", category_id: "c2", description: "Lunch", amount: "20.50" },
      ],
    });
    // An untouched receipt is never sent.
    expect(got.body?.items[0]).not.toHaveProperty("receipt_file_id");
    fireEvent.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(attempts).toBe(2));
    expect(creates).toBe(1);
    expect(updates).toBe(1);
    // The second press starts from the saved draft: items carry their ids and the receipt that is
    // already linked is not sent again (it would be refused as used).
    expect(patched?.items.map((i) => i.id)).toEqual(["i1", "i2"]);
    for (const item of patched?.items ?? []) expect(item).not.toHaveProperty("receipt_file_id");
  });

  it("opens a claim with its items, history and the approval link", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/me/x1", () =>
        HttpResponse.json({
          ...CLAIM,
          items: [
            { ...ITEM, receipts: [{ id: "f1", name: "taxi.pdf", size: 2048 }] },
            { ...ITEM, id: "i2", description: "Hotel", amount: "300.00", receipt_required: true },
          ],
          total: "420.00",
        }),
      ),
    );
    renderApp("/finance/expenses/x1");
    expect(await screen.findByRole("heading", { name: "Client visit", level: 1 })).toBeTruthy();
    expect(screen.getByText("Taxi to the client")).toBeTruthy();
    expect(screen.getByText("taxi.pdf")).toBeTruthy();
    expect(screen.getByText("Receipt needed")).toBeTruthy();
    expect(screen.getAllByText("BDT 420.00").length).toBeGreaterThan(0);
    expect(screen.getByRole("link", { name: "See the approval and its comments" })).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Status history" })).getByText("Asha Rahman"),
    ).toBeTruthy();
  });

  it("flags an over-budget claim, still lets it be sent, and names the budget", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/me/x1", () =>
        HttpResponse.json({
          ...CLAIM,
          status: "draft",
          can_edit: true,
          can_cancel: true,
          over_budget: true,
          budget_warnings: [
            {
              budget_id: "b1",
              budget_name: "Operations 2026",
              category_id: "c1",
              category_name: "Travel",
              allocated: "1000.00",
              projected: "1100.00",
              over_by: "100.00",
            },
          ],
        }),
      ),
    );
    renderApp("/finance/expenses/x1");
    expect(await screen.findByText(/Operations 2026, Travel: BDT 100\.00 over/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send for approval" })).toBeTruthy();
  });

  it("cancels a waiting claim after a confirmation", async () => {
    let cancelled = false;
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/finance/expenses/me/x1", () => HttpResponse.json(CLAIM)),
      http.post("*/api/v1/finance/expenses/me/x1/cancel", () => {
        cancelled = true;
        return HttpResponse.json({ ...CLAIM, status: "cancelled", can_cancel: false });
      }),
    );
    renderApp("/finance/expenses/x1");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel claim" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel claim" }));
    await waitFor(() => expect(cancelled).toBe(true));
  });

  it("applies again after a rejection and opens the new draft", async () => {
    let again = false;
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      csrf,
      categories,
      http.get("*/api/v1/finance/expenses/me/x1", () =>
        HttpResponse.json({ ...CLAIM, status: "rejected", can_cancel: false, can_resubmit: true }),
      ),
      http.get("*/api/v1/finance/expenses/me/x2", () =>
        HttpResponse.json({ ...CLAIM, id: "x2", status: "draft", can_edit: true, number: "" }),
      ),
      http.post("*/api/v1/finance/expenses/me/x1/resubmit", () => {
        again = true;
        return HttpResponse.json(
          { ...CLAIM, id: "x2", status: "draft", can_edit: true, number: "" },
          { status: 201 },
        );
      }),
    );
    renderApp("/finance/expenses/x1");
    expect(await screen.findByText(/Receipts are not copied/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply again" }));
    await waitFor(() => expect(again).toBe(true));
    expect(await screen.findByRole("heading", { name: "Edit claim" })).toBeTruthy();
  });
});

describe("team claims and payments", () => {
  it("shows the people's claims to someone who may see them", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.view"], FEATURES, "organization")),
      ...background(),
      http.get("*/api/v1/departments", () => page([])),
      http.get("*/api/v1/branches", () => page([])),
      http.get("*/api/v1/finance/expenses", () =>
        page([{ ...CLAIM, employee: { ...PERSON, full_name: "Mina Chowdhury" } }]),
      ),
    );
    renderApp("/finance/expenses/team");
    const row = (await screen.findByRole("link", { name: "Client visit" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText("Mina Chowdhury")).toBeTruthy();
  });

  it("pays the selected claims with a method, reference and date, never one's own", async () => {
    let paid: Record<string, unknown> | null = null;
    const mine = {
      ...CLAIM,
      id: "x9",
      number: "EXP-2026-00009",
      can_pay: false,
      status: "approved",
    };
    server.use(
      meHandler(withFinance(["finance.reimbursement.manage"], FEATURES, "organization")),
      ...background(),
      csrf,
      http.get("*/api/v1/finance/reimbursements/payable", () =>
        page([
          { ...CLAIM, status: "approved", can_pay: true },
          { ...CLAIM, id: "x2", number: "EXP-2026-00002", status: "approved", can_pay: true },
          mine,
        ]),
      ),
      http.post("*/api/v1/finance/reimbursements", async ({ request }) => {
        paid = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "p1" }, { status: 201 });
      }),
    );
    renderApp("/finance/reimbursements");
    const own = await screen.findByRole("checkbox", { name: "Select EXP-2026-00009" });
    expect((own as HTMLInputElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Pay selected (0)" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all on this page" }));
    fireEvent.click(screen.getByRole("button", { name: "Pay selected (2)" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/2 claim\(s\), BDT 240\.00/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("How was it paid?"), {
      target: { value: "mobile" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reference (optional)"), {
      target: { value: "BK-1" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Mark as paid" }));
    await waitFor(() => expect(paid).not.toBeNull());
    expect(paid).toMatchObject({ claim_ids: ["x1", "x2"], method: "mobile", reference: "BK-1" });
    expect(typeof (paid as { paid_on?: string } | null)?.paid_on).toBe("string");
  });

  it("offers Pay on a claim page only when the claim may be paid by this person", async () => {
    server.use(
      meHandler(withFinance(["finance.reimbursement.manage", "finance.expense.view"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/x1", () =>
        HttpResponse.json({
          ...CLAIM,
          employee: { ...PERSON, id: "e7", full_name: "Mina Chowdhury" },
          status: "approved",
          can_pay: true,
          can_cancel: false,
        }),
      ),
    );
    renderApp("/finance/expenses/x1");
    expect(await screen.findByRole("button", { name: "Pay" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel claim" })).toBeNull();
  });
});

describe("budgets", () => {
  it("lists budgets with a bar that carries its figures in words", async () => {
    server.use(
      meHandler(withFinance(["finance.budget.view"])),
      ...background(),
      http.get("*/api/v1/finance/budgets", () => page([BUDGET])),
    );
    renderApp("/finance/budgets");
    expect(await screen.findByRole("link", { name: "Operations 2026" })).toBeTruthy();
    expect(
      screen.getByRole("img", {
        name: "Operations 2026: BDT 400.00 spent and BDT 200.00 waiting of BDT 1,000.00",
      }),
    ).toBeTruthy();
    expect(screen.getByText("Within budget")).toBeTruthy();
    // A person who cannot manage budgets gets no create button.
    expect(screen.queryByRole("button", { name: "New budget" })).toBeNull();
  });

  it("shows allocations, used, waiting and revisions on a budget", async () => {
    server.use(
      meHandler(withFinance(["finance.budget.view"])),
      ...background(),
      http.get("*/api/v1/finance/budgets/b1", () => HttpResponse.json(BUDGET)),
    );
    renderApp("/finance/budgets/b1");
    expect(await screen.findByRole("heading", { name: "Operations 2026", level: 1 })).toBeTruthy();
    expect(screen.getByText("40.0% used")).toBeTruthy();
    expect(screen.getByText(/Travel: BDT 800\.00 to BDT 1,000\.00/)).toBeTruthy();
    expect(screen.getByText(/More site visits/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Change allocation/ })).toBeNull();
  });

  it("creates a budget for a department with a starting allocation", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      meHandler(withFinance(["finance.budget.view", "finance.budget.manage"])),
      http.get("*/api/v1/employees", () =>
        page([{ id: "e9", employee_code: "E0009", full_name: "Maya Rahman" }]),
      ),
      ...background(),
      csrf,
      http.get("*/api/v1/departments", () =>
        page([{ id: "d1", name: "Operations", code: "OPS", parent: null, is_active: true }]),
      ),
      http.get("*/api/v1/finance/budgets", () => page([])),
      http.post("*/api/v1/finance/budgets", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(BUDGET, { status: 201 });
      }),
    );
    renderApp("/finance/budgets");
    fireEvent.click(await screen.findByRole("button", { name: "New budget" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Ops" } });
    await waitFor(() =>
      expect(
        (within(dialog).getByLabelText("Department") as HTMLSelectElement).options.length,
      ).toBe(2),
    );
    fireEvent.change(within(dialog).getByLabelText("Department"), { target: { value: "d1" } });
    fireEvent.focus(within(dialog).getByRole("combobox", { name: /Owner/ }));
    fireEvent.click(await screen.findByRole("option", { name: /Maya Rahman/ }));
    fireEvent.change(within(dialog).getByLabelText("Starting allocation (optional)"), {
      target: { value: "5000" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({
      name: "Ops",
      department_id: "d1",
      owner_id: "e9",
      lines: [{ category_id: null, allocated: "5000" }],
    });
  });

  it("revises an allocation with a reason and removes one with a reason", async () => {
    let revised: Record<string, unknown> | null = null;
    let removed: unknown = null;
    server.use(
      meHandler(withFinance(["finance.budget.view", "finance.budget.manage"])),
      ...background(),
      csrf,
      categories,
      http.get("*/api/v1/finance/budgets/b1", () => HttpResponse.json(BUDGET)),
      http.patch("*/api/v1/finance/budgets/b1/lines/l1", async ({ request }) => {
        revised = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(BUDGET);
      }),
      http.delete("*/api/v1/finance/budgets/b1/lines/l1", async ({ request }) => {
        removed = await request.json();
        return HttpResponse.json(BUDGET);
      }),
    );
    renderApp("/finance/budgets/b1");
    fireEvent.click(await screen.findByRole("button", { name: /Change allocation/ }));
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Allocation"), { target: { value: "1500" } });
    fireEvent.change(within(dialog).getByLabelText("Reason for the change"), {
      target: { value: "New route" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(revised).toEqual({ allocated: "1500", reason: "New route" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /Remove allocation/ }));
    dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for the change"), {
      target: { value: "Merged" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove allocation" }));
    await waitFor(() => expect(removed).toEqual({ reason: "Merged" }));
  });

  it("activates a draft budget", async () => {
    let body: unknown = null;
    server.use(
      meHandler(withFinance(["finance.budget.view", "finance.budget.manage"])),
      ...background(),
      csrf,
      categories,
      http.get("*/api/v1/finance/budgets/b1", () =>
        HttpResponse.json({ ...BUDGET, status: "draft" }),
      ),
      http.patch("*/api/v1/finance/budgets/b1", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(BUDGET);
      }),
    );
    renderApp("/finance/budgets/b1");
    fireEvent.click(await screen.findByRole("button", { name: "Activate" }));
    await waitFor(() => expect(body).toEqual({ status: "active" }));
  });
});

describe("advances", () => {
  it("lists my advances with what is still owed", async () => {
    server.use(
      meHandler(withFinance(["finance.advance.create"])),
      ...background(),
      http.get("*/api/v1/finance/advances/me", () =>
        page([ADVANCE, { ...ADVANCE, id: "a2", purpose: "Late one", overdue: true }]),
      ),
    );
    renderApp("/finance/advances");
    const row = (await screen.findByRole("link", { name: "Site trip" })).closest(
      "tr",
    ) as HTMLElement;
    expect(within(row).getByText("BDT 4,000.00")).toBeTruthy();
    expect(within(row).getByText("Paid")).toBeTruthy();
    const late = screen.getByRole("link", { name: "Late one" }).closest("tr") as HTMLElement;
    expect(within(late).getByText("Overdue")).toBeTruthy();
  });

  it("asks for an advance with a purpose, an amount and a settlement date", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      meHandler(withFinance(["finance.advance.create"])),
      ...background(),
      csrf,
      http.get("*/api/v1/finance/advances/me", () => page([])),
      http.post("*/api/v1/finance/advances/me", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...ADVANCE, status: "requested" }, { status: 201 });
      }),
    );
    renderApp("/finance/advances");
    fireEvent.click(await screen.findByRole("button", { name: "Ask for an advance" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Purpose"), { target: { value: "Site trip" } });
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "5000" } });
    fireEvent.change(within(dialog).getByLabelText("To be settled by"), {
      target: { value: "2099-01-31" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    await waitFor(() =>
      expect(body).toEqual({
        purpose: "Site trip",
        amount: "5000",
        expected_settlement_on: "2099-01-31",
      }),
    );
  });

  it("shows what was repaid and records a repayment", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      meHandler(
        withFinance(["finance.advance.view", "finance.advance.manage"], FEATURES, "organization"),
      ),
      ...background(),
      csrf,
      http.get("*/api/v1/finance/advances/a1", () =>
        HttpResponse.json({ ...ADVANCE, employee: { ...PERSON, id: "e7", full_name: "Mina" } }),
      ),
      http.post("*/api/v1/finance/advances/a1/repayments", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(ADVANCE, { status: 201 });
      }),
    );
    renderApp("/finance/advances/a1");
    expect(await screen.findByText("Partly back")).toBeTruthy();
    expect(screen.getAllByText("BDT 4,000.00").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Record a repayment" }));
    const dialog = await screen.findByRole("dialog");
    // The amount starts at what is still owed.
    expect((within(dialog).getByLabelText("Amount repaid") as HTMLInputElement).value).toBe(
      "4000.00",
    );
    fireEvent.change(within(dialog).getByLabelText("Amount repaid"), { target: { value: "1500" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record a repayment" }));
    await waitFor(() => expect(body).not.toBeNull());
    expect(body).toMatchObject({ amount: "1500", method: "cash" });
  });

  it("settles an advance against an approved claim of the same person", async () => {
    let body: unknown = null;
    server.use(
      meHandler(
        withFinance(
          ["finance.advance.view", "finance.advance.manage", "finance.expense.view"],
          FEATURES,
          "organization",
        ),
      ),
      ...background(),
      csrf,
      http.get("*/api/v1/finance/advances/a1", () =>
        HttpResponse.json({ ...ADVANCE, employee: { ...PERSON, id: "e7", full_name: "Mina" } }),
      ),
      http.get("*/api/v1/finance/expenses", () =>
        page([{ ...CLAIM, status: "approved", can_pay: true }]),
      ),
      http.post("*/api/v1/finance/advances/a1/settle", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(ADVANCE);
      }),
    );
    renderApp("/finance/advances/a1");
    fireEvent.click(await screen.findByRole("button", { name: "Settle against a claim" }));
    const dialog = await screen.findByRole("dialog");
    const select = (await within(dialog).findByLabelText("Claim")) as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(2));
    fireEvent.change(select, { target: { value: "x1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Settle against a claim" }));
    await waitFor(() => expect(body).toEqual({ claim_id: "x1" }));
  });

  it("offers no money actions to the person who asked for the advance", async () => {
    server.use(
      meHandler(withFinance(["finance.advance.create"])),
      ...background(),
      http.get("*/api/v1/finance/advances/me/a1", () =>
        HttpResponse.json({ ...ADVANCE, can_repay: false, can_pay: false }),
      ),
    );
    renderApp("/finance/advances/a1");
    expect(await screen.findByRole("heading", { name: "Site trip", level: 1 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record a repayment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark as paid" })).toBeNull();
  });
});

describe("settings", () => {
  it("adds a category and saves the large-claim amount", async () => {
    let category: Record<string, unknown> | null = null;
    let threshold: unknown = null;
    server.use(
      meHandler(withFinance(["finance.category.manage"], FEATURES, "organization")),
      ...background(),
      csrf,
      categories,
      http.get("*/api/v1/finance/settings", () =>
        HttpResponse.json({ large_claim_threshold: "20000.00" }),
      ),
      http.post("*/api/v1/finance/categories", async ({ request }) => {
        category = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(CATEGORIES[0], { status: 201 });
      }),
      http.patch("*/api/v1/finance/settings", async ({ request }) => {
        threshold = await request.json();
        return HttpResponse.json({ large_claim_threshold: "25000" });
      }),
    );
    renderApp("/finance/settings");
    const row = (await screen.findByRole("rowheader", { name: "Travel" })).closest(
      "tr",
    ) as HTMLElement;
    // A used category cannot be deleted, only edited.
    expect(within(row).queryByRole("button", { name: /Delete/ })).toBeNull();
    const meals = screen.getByRole("rowheader", { name: "Meals" }).closest("tr") as HTMLElement;
    expect(within(meals).getByRole("button", { name: /Delete/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Add a category" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Phone" } });
    fireEvent.change(within(dialog).getByLabelText("Code"), { target: { value: "phone" } });
    fireEvent.change(within(dialog).getByLabelText("Receipt needed above (optional)"), {
      target: { value: "100" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(category).not.toBeNull());
    expect(category).toMatchObject({
      name: "Phone",
      code: "PHONE",
      requires_receipt_above: "100",
      daily_limit: null,
      is_active: true,
    });

    const field = await screen.findByLabelText(
      "Amount above which the department head also approves",
    );
    await waitFor(() => expect((field as HTMLInputElement).value).toBe("20000.00"));
    fireEvent.change(field, { target: { value: "25000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(threshold).toEqual({ large_claim_threshold: "25000" }));
  });
});

describe("reports", () => {
  it("shows expenses grouped, with totals and a CSV button", async () => {
    server.use(
      meHandler(withFinance(["finance.report.view"], FEATURES, "organization")),
      ...background(),
      http.get("*/api/v1/finance/reports/expenses", () =>
        HttpResponse.json({
          from: "2026-01-01",
          to: "2026-12-31",
          group: "category",
          basis: "approved",
          rows: [
            {
              key: "c1",
              label: "Travel",
              items: 3,
              claims: 2,
              amount: "900.00",
              over_budget_claims: 1,
            },
          ],
          total_items: 3,
          total_claims: 2,
          total_amount: "900.00",
        }),
      ),
    );
    renderApp("/finance/reports");
    expect(await screen.findByRole("rowheader", { name: "Travel" })).toBeTruthy();
    expect(screen.getAllByText("USD 900.00").length).toBe(2);
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Unpaid claims" })).toBeTruthy();
  });

  it("answers a report with no rows in words", async () => {
    server.use(
      meHandler(withFinance(["finance.report.view"], FEATURES, "organization")),
      ...background(),
      http.get("*/api/v1/finance/reports/expenses", () =>
        HttpResponse.json({
          from: "2026-01-01",
          to: "2026-12-31",
          group: "category",
          basis: "approved",
          rows: [],
          total_items: 0,
          total_claims: 0,
          total_amount: "0.00",
        }),
      ),
    );
    renderApp("/finance/reports");
    expect(await screen.findByText("Nothing in this period")).toBeTruthy();
  });
});

describe("approvals of claims and advances", () => {
  const REQUEST = {
    id: "r1",
    subject_module: "finance",
    subject_type: "finance.expense_claim",
    subject_id: "x1",
    title: "Expense claim from Mina",
    summary: "Client visit, BDT 120.00",
    status: "pending",
    current_level: 1,
    levels: [{ order: 1, name: "Line manager", rule: "line_manager" }],
    requested_by: { id: "u9", name: "Mina Chowdhury" },
    created_at: "2026-12-10T08:00:00Z",
    decided_at: null,
    resubmission_of: null,
    is_requester: false,
    can_decide: true,
    can_cancel: false,
    steps: [],
    comments: [],
    subject: {
      fields: [
        { key: "number", label: "Number", value: "EXP-2026-00001" },
        { key: "total", label: "Total", value: "120.00 BDT" },
        { key: "item_1", label: "Expense 1", value: "2026-12-01, Travel: Taxi (120.00 BDT)" },
        { key: "budget_1", label: "Over budget", value: "Operations 2026 (Travel): 100.00 over" },
      ],
      attachments: [{ id: "f1", name: "taxi.pdf", size: 2048 }],
    },
  };

  it("shows items, receipts, the over-budget flag and a link to the claim", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.view"], FEATURES, "reports")),
      ...background(0, 1),
      http.get("*/api/v1/approvals/requests/r1", () => HttpResponse.json(REQUEST)),
    );
    renderApp("/approvals/r1");
    expect(await screen.findByText("Expense 1")).toBeTruthy();
    expect(screen.getByText("taxi.pdf")).toBeTruthy();
    expect(screen.getByText(/takes a budget past its allocation/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the expense claim" }).getAttribute("href")).toBe(
      "/finance/expenses/x1",
    );
  });

  it("links an advance request to the advance", async () => {
    server.use(
      meHandler(withFinance(["finance.advance.view"], FEATURES, "reports")),
      ...background(0, 1),
      http.get("*/api/v1/approvals/requests/r1", () =>
        HttpResponse.json({
          ...REQUEST,
          subject_type: "finance.advance",
          subject_id: "a1",
          title: "Advance for Mina",
          subject: {
            fields: [{ key: "amount", label: "Amount", value: "5,000.00 BDT" }],
            attachments: [],
          },
        }),
      ),
    );
    renderApp("/approvals/r1");
    expect(await screen.findByText("5,000.00 BDT")).toBeTruthy();
    expect(screen.queryByText(/takes a budget past/)).toBeNull();
    expect(screen.getByRole("link", { name: "Open the advance" }).getAttribute("href")).toBe(
      "/finance/advances/a1",
    );
  });

  it("opens Approvals for a person while only Finance can send requests", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"], ["finance.advances"])),
      ...background(),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Approvals" })).toBeTruthy();
  });
});

describe("home", () => {
  it("shows open claims, and no card when nothing is open", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/me", ({ request }) =>
        new URL(request.url).searchParams.get("status") === "submitted" ? page([CLAIM]) : page([]),
      ),
    );
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "My open claims" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Client visit/ })).toBeTruthy();
  });

  it("shows no card when nothing is open", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/me", () => page([])),
    );
    renderApp("/");
    await findNav();
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "My open claims" })).toBeNull(),
    );
  });
});

describe("print / PDF", () => {
  it("opens my claim as a PDF in the viewer", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.create"])),
      ...background(),
      http.get("*/api/v1/finance/expenses/me/x1", () => HttpResponse.json(CLAIM)),
    );
    renderApp("/finance/expenses/x1");
    fireEvent.click(await screen.findByRole("button", { name: "Print / PDF" }));
    const frame = await screen.findByTitle("expense-claim-EXP-2026-00001.pdf");
    expect(frame.getAttribute("src")).toBe("/api/v1/finance/expenses/me/x1/pdf");
    expect(screen.getByRole("button", { name: /^Download expense-claim/ })).toBeTruthy();
  });

  it("prints a claim of someone else through the route of the viewing right", async () => {
    server.use(
      meHandler(withFinance(["finance.expense.view"], FEATURES, "organization")),
      ...background(),
      http.get("*/api/v1/finance/expenses/x1", () =>
        HttpResponse.json({ ...CLAIM, employee: { ...PERSON, id: "e9" } }),
      ),
    );
    renderApp("/finance/expenses/x1");
    fireEvent.click(await screen.findByRole("button", { name: "Print / PDF" }));
    expect((await screen.findByTitle(/^expense-claim-.*\.pdf$/)).getAttribute("src")).toBe(
      "/api/v1/finance/expenses/x1/pdf",
    );
  });

  it("prints an advance and a payment voucher", async () => {
    server.use(
      meHandler(withFinance(["finance.advance.create"])),
      ...background(),
      http.get("*/api/v1/finance/advances/me/a1", () => HttpResponse.json(ADVANCE)),
    );
    renderApp("/finance/advances/a1");
    fireEvent.click(await screen.findByRole("button", { name: "Print / PDF" }));
    expect((await screen.findByTitle(/^cash-advance-/)).getAttribute("src")).toBe(
      "/api/v1/finance/advances/me/a1/pdf",
    );
  });

  it("offers a voucher for every payment on the paid list", async () => {
    server.use(
      meHandler(withFinance(["finance.reimbursement.manage"], FEATURES, "organization")),
      ...background(),
      http.get("*/api/v1/finance/reimbursements/payable", () => page([])),
      http.get("*/api/v1/finance/reimbursements", () =>
        page([
          {
            id: "p1",
            paid_on: "2026-12-05",
            method: "bank",
            reference: "TRX-1",
            note: "",
            total: "120.00",
            currency: "BDT",
            paid_by: { id: "u2", name: "Nasrin" },
            lines: [{ claim_id: "x1", number: "EXP-2026-00001", employee_name: "Asha Rahman" }],
          },
        ]),
      ),
    );
    renderApp("/finance/reimbursements");
    fireEvent.click(await screen.findByRole("tab", { name: /Paid/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Print \/ PDF: / }));
    expect((await screen.findByTitle("payment-voucher-2026-12-05.pdf")).getAttribute("src")).toBe(
      "/api/v1/finance/reimbursements/p1/pdf",
    );
  });
});
