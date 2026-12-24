/** Salary payment (delivery B): payment method card, banks and layouts, payment files of a run. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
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
} from "./test-utils";

startMockServer();

const FEATURES = ["payroll.structures", "payroll.runs", "payroll.payslips", "payroll.reports"];
const withPay = (permissions: string[]): Me => ({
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
    { key: "payroll", features: FEATURES },
  ],
});

const BANK = {
  id: "i1",
  kind: "bank",
  name: "Demo Bank",
  routing_number: "123456789",
  is_active: true,
  in_use: true,
};
const WALLET = { ...BANK, id: "i2", kind: "wallet", name: "bKash", routing_number: "" };
const SPEC = {
  file_type: "csv",
  separator: ",",
  quote: "minimal",
  header_row: true,
  header_text: "",
  trailer_text: "",
  line_ending: "crlf",
  encoding: "utf-8",
  date_format: "YYYY-MM-DD",
  amount: { decimals: 2, thousands: "", decimal_mark: "." },
  debit_account: "",
  filter: { kinds: ["mobile_wallet"], institution_ids: [] },
  columns: [
    {
      field: "wallet_number",
      label: "Wallet number",
      width: null,
      align: "left",
      pad: " ",
      text: "",
    },
    { field: "amount", label: "Amount", width: null, align: "right", pad: " ", text: "" },
  ],
};
const LAYOUT = {
  id: "l1",
  name: "bKash CSV",
  applies_to: "mobile_wallet",
  is_active: true,
  is_example: false,
  spec: SPEC,
};
const OPTIONS = {
  fields: [
    { code: "employee_code", label: "Employee code", for: "both" },
    { code: "amount", label: "Amount", for: "both" },
    { code: "wallet_number", label: "Wallet number (01XXXXXXXXX)", for: "wallet" },
    { code: "reference", label: "Reference text", for: "both" },
  ],
  file_types: ["csv", "fixed_width", "text_delimited"],
  date_formats: ["YYYY-MM-DD", "DD/MM/YYYY"],
  separators: [",", ";", "|", "tab"],
  file_placeholders: ["company"],
  reference_placeholders: ["run_period"],
  max_columns: 30,
};

const setup = (...extra: ReturnType<typeof http.get>[]) =>
  server.use(
    ...extra,
    csrf,
    ...background(),
    http.get("*/api/v1/payroll/payment-institutions", () => HttpResponse.json([BANK, WALLET])),
    http.get("*/api/v1/payroll/payment-layouts", () => HttpResponse.json([LAYOUT])),
    http.get("*/api/v1/payroll/payment-file-options", () => HttpResponse.json(OPTIONS)),
    http.post("*/api/v1/payroll/payment-layouts/preview", () =>
      HttpResponse.json({ lines: ["Wallet number,Amount", "01700000001,45250.50"], problems: [] }),
    ),
  );

describe("payment method card", () => {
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
  const METHOD = {
    id: "m1",
    kind: "bank",
    kind_label: "Bank account",
    institution: { id: "i1", name: "Demo Bank" },
    branch_name: "Main",
    routing_number: "123456789",
    account_name: "Nadia Islam",
    account_number: "****1111",
    wallet_number: "",
    effective_from: "2026-01-01",
    effective_to: null,
    masked: true,
  };
  const profile = (permissions: string[], data: Record<string, unknown>) => {
    server.use(
      meHandler(withPay(["people.employee.view", ...permissions])),
      http.get("*/api/v1/employees/e9", () => HttpResponse.json(EMPLOYEE)),
      http.get("*/api/v1/payroll/employees/e9/salary", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/salary-changes", () => page([])),
      http.get("*/api/v1/payroll/employees/e9/payment-method", () => HttpResponse.json(data)),
    );
    setup();
  };

  it("shows only the last four characters to someone without the manage right", async () => {
    profile(["payroll.salary.view"], {
      employee: {},
      current: METHOD,
      history: [METHOD],
      pending: null,
      can_see_full: false,
    });
    renderApp("/employees/e9?tab=pay");
    expect(await screen.findByTestId("pf-account-number")).toHaveProperty(
      "textContent",
      "****1111",
    );
    expect(screen.getByText("You see only the last four characters.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Change payment method" })).toBeNull();
  });

  it("asks for a change with the fields of a wallet and sends it for approval", async () => {
    let sent: Record<string, unknown> | null = null;
    profile(["payroll.salary.view", "payroll.salary.manage"], {
      employee: {},
      current: METHOD,
      history: [METHOD],
      pending: null,
      can_see_full: true,
    });
    server.use(
      http.post("*/api/v1/payroll/employees/e9/payment-method", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "c1", status: "pending" }, { status: 202 });
      }),
    );
    renderApp("/employees/e9?tab=pay");
    fireEvent.click(await screen.findByRole("button", { name: "Change payment method" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Paid by"), {
      target: { value: "mobile_wallet" },
    });
    fireEvent.change(within(dialog).getByLabelText("Wallet provider"), { target: { value: "i2" } });
    fireEvent.change(within(dialog).getByLabelText("Wallet number"), {
      target: { value: "01712345678" },
    });
    fireEvent.change(within(dialog).getByLabelText("Reason"), { target: { value: "New wallet" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send for approval" }));
    expect(await screen.findByText("Sent for approval")).toBeTruthy();
    expect(sent).toMatchObject({
      kind: "mobile_wallet",
      institution_id: "i2",
      wallet_number: "01712345678",
      reason: "New wallet",
    });
  });

  it("says that a change is waiting and disables asking again", async () => {
    profile(["payroll.salary.view", "payroll.salary.manage"], {
      employee: {},
      current: METHOD,
      history: [METHOD],
      pending: {
        id: "c1",
        status: "pending",
        requested_by: { id: "u2", name: "Mina Hr" },
        proposed: {
          kind: "cash",
          institution: null,
          branch_name: "",
          account_name: "",
          account_number: "",
          wallet_number: "",
        },
      },
      can_see_full: true,
    });
    renderApp("/employees/e9?tab=pay");
    expect(await screen.findByText(/A change is waiting for approval/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change payment method" })).toHaveProperty(
      "disabled",
      true,
    );
  });
});

describe("settings: banks and payment files", () => {
  it("adds a bank", async () => {
    let sent: Record<string, unknown> | null = null;
    server.use(
      meHandler(withPay(["payroll.component.manage"])),
      http.post("*/api/v1/payroll/payment-institutions", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(BANK, { status: 201 });
      }),
    );
    setup();
    renderApp("/payroll/settings?tab=banks");
    expect(await screen.findByText("Demo Bank")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add a bank or provider" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "City Bank" } });
    fireEvent.change(within(dialog).getByLabelText("Routing number"), {
      target: { value: "111222333" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Added")).toBeTruthy();
    expect(sent).toMatchObject({ kind: "bank", name: "City Bank", routing_number: "111222333" });
  });

  it("edits a layout: reorders columns, previews and saves", async () => {
    type Saved = { spec: { columns: { field: string; width: unknown }[] } };
    let sent = null as Saved | null;
    server.use(
      meHandler(withPay(["payroll.component.manage"])),
      http.patch("*/api/v1/payroll/payment-layouts/l1", async ({ request }) => {
        sent = (await request.json()) as Saved;
        return HttpResponse.json(LAYOUT);
      }),
    );
    setup();
    renderApp("/payroll/settings?tab=payment-files");
    fireEvent.click(await screen.findByRole("button", { name: "Edit bKash CSV" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() =>
      expect(within(dialog).getByTestId("pf-preview").textContent).toContain(
        "01700000001,45250.50",
      ),
    );
    // Column 2 (amount) moves up: the first column is then the amount.
    fireEvent.click(within(dialog).getByRole("button", { name: "Move column 2 up" }));
    expect(within(dialog).getByRole("button", { name: "Move column 1 up" })).toHaveProperty(
      "disabled",
      true,
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a column" }));
    expect(within(dialog).getAllByRole("group", { name: /Column \d/ })).toHaveLength(3);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove column 3" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Layout saved")).toBeTruthy();
    expect((sent as Saved | null)?.spec.columns.map((c) => c.field)).toEqual([
      "amount",
      "wallet_number",
    ]);
  });

  it("adds the example layouts", async () => {
    server.use(
      meHandler(withPay(["payroll.component.manage"])),
      http.post("*/api/v1/payroll/payment-layouts/examples", () => HttpResponse.json({ added: 4 })),
    );
    setup();
    renderApp("/payroll/settings?tab=payment-files");
    fireEvent.click(await screen.findByRole("button", { name: "Add the example layouts" }));
    expect(await screen.findByText("4 example layouts added")).toBeTruthy();
  });
});

describe("payment files of a run", () => {
  const RUN = {
    id: "r1",
    month: "2026-11",
    status: "finalized",
    stale: false,
    currency: "BDT",
    employee_count: 3,
    totals: { gross: "120000.00", deductions: "3000.00", net: "117000.00" },
    calculated_at: "2026-12-01T10:00:00Z",
    finalized_at: "2026-12-02T10:00:00Z",
    calculation_error: "",
    warnings: [],
    skipped: [],
    modules_used: [],
    bonus_type_ids: [],
    payslips: { total: 3, published: 3, pending: 0 },
    can: { calculate: false, finalize: false, publish: false, discard: false },
  };
  const exportBody = {
    id: "x1",
    run_id: "r1",
    layout: { id: "l1", name: "bKash CSV" },
    filename: "payment-2026-11-bkash-csv.csv",
    included_count: 2,
    total: "90000.50",
    currency: "BDT",
    excluded: [
      { employee_code: "E3", employee_name: "Sara K", reason: "no_method", reason_text: "x" },
    ],
    created_at: "2026-12-03T10:00:00Z",
    created_by: { id: "u1", name: "Rina Pay" },
  };
  const open = (permissions: string[]) => {
    server.use(
      meHandler(withPay(permissions)),
      http.get("*/api/v1/payroll/runs/r1", () => HttpResponse.json(RUN)),
      http.get("*/api/v1/payroll/runs/r1/lines", () => page([])),
      http.get("*/api/v1/payroll/runs/r1/adjustments", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/bonus-types", () => HttpResponse.json([])),
      http.get("*/api/v1/payroll/runs/r1/payment-files", () => HttpResponse.json([])),
    );
    setup();
  };

  it("makes the file, shows the count, total and who was left out", async () => {
    let sent: Record<string, unknown> | null = null;
    open(["payroll.run.view", "payroll.payment_file.export"]);
    server.use(
      http.post("*/api/v1/payroll/runs/r1/payment-files", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(exportBody, { status: 201 });
      }),
    );
    renderApp("/payroll/runs/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Make file" }));
    expect(await screen.findByTestId("pf-included")).toHaveProperty("textContent", "2");
    expect(screen.getByTestId("pf-total").textContent).toBe("BDT 90,000.50");
    expect(screen.getByText(/Sara K \(E3\): No payment method recorded\./)).toBeTruthy();
    expect(sent).toEqual({ layout_id: "l1" });
    expect(
      screen.getByRole("button", { name: "Download payment-2026-11-bkash-csv.csv" }),
    ).toBeTruthy();
  });

  it("shows no payment files without the export right", async () => {
    open(["payroll.run.view"]);
    renderApp("/payroll/runs/r1");
    expect(await screen.findByText(/Payroll run for/)).toBeTruthy();
    expect(screen.queryByText("Payment files")).toBeNull();
  });

  it("lists the problems that stop a file", async () => {
    open(["payroll.run.view", "payroll.payment_file.export"]);
    server.use(
      http.post("*/api/v1/payroll/runs/r1/payment-files", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "Invalid",
              details: [
                {
                  field: "E1 Rahim / Name",
                  code: "TOO_LONG",
                  message: "Is 14 characters; the column holds 5.",
                },
              ],
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/payroll/runs/r1");
    fireEvent.click(await screen.findByRole("button", { name: "Make file" }));
    expect(await screen.findByText(/E1 Rahim \/ Name: Is 14 characters/)).toBeTruthy();
  });
});
