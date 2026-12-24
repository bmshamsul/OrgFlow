/** Sales (Phase 6): the line arithmetic against the server's documented table, navigation, customers
 * and vendors, the quotation editor with live totals, quotation and invoice actions, payments,
 * void, reports and the Home cards, with the API mocked. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import {
  centsText,
  computeFigures,
  isFigures,
  parseScaled,
  type Figures,
  type LineInput,
} from "./salesData";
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

const FEATURES = ["sales.parties", "sales.quotations", "sales.invoices", "sales.reports"];
const withSales = (permissions: string[], features: string[] = FEATURES): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Rina Sultana" },
  employee: { id: "e1", employee_code: "E1", full_name: "Rina Sultana", job_title: "Sales" },
  permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    { key: "sales", features },
  ],
});

const line = (
  quantity: string,
  unit_price: string,
  tax_percent = "0",
  discount_type: "percent" | "amount" = "percent",
  discount_value = "",
): LineInput => ({ quantity, unit_price, discount_type, discount_value, tax_percent });

const figuresOf = (...args: Parameters<typeof computeFigures>): Figures => {
  const found = computeFigures(...args);
  if (!isFigures(found)) throw new Error(`no figures: ${found.field}`);
  return found;
};
const text = (f: Figures) => [
  centsText(f.subtotal),
  centsText(f.discountTotal),
  centsText(f.taxTotal),
  centsText(f.total),
];

const PARTY = {
  id: "p1",
  code: "PTY-00001",
  name: "Karim Traders",
  legal_name: "Karim Traders Ltd",
  is_customer: true,
  is_vendor: false,
  tax_id: "TIN-1",
  email: "accounts@karim.example.invalid",
  phone: "+8801712345678",
  website: "",
  country: "BD",
  default_currency: "BDT",
  payment_terms_days: 30,
  is_active: true,
  primary_contact: {
    id: "c1",
    name: "Mr Karim",
    title: "",
    email: "",
    phone: "",
    is_primary: true,
  },
  created_at: "2026-01-01T00:00:00Z",
  billing_address: "House 4, Dhaka",
  shipping_address: "",
  notes: "",
  contacts: [
    { id: "c1", name: "Mr Karim", title: "Owner", email: "", phone: "", is_primary: true },
  ],
};
const ZERO_DOC = {
  subtotal: "0.00",
  discount_total: "0.00",
  document_discount: "0.00",
  discount_type: "percent",
  discount_value: "0.00",
  tax_total: "0.00",
  total: "0.00",
};
const SAVED_LINE = {
  id: "l1",
  position: 1,
  item: null,
  description: "Consulting",
  quantity: "2.000",
  unit: "day",
  unit_price: "1000.00",
  discount_type: "percent",
  discount_value: "0.00",
  discount_amount: "0.00",
  tax_rate_id: "t1",
  tax_name: "VAT 15%",
  tax_percent: "15.00",
  gross: "2000.00",
  net: "2000.00",
  document_discount_share: "0.00",
  tax_amount: "300.00",
  total: "2300.00",
};
const QUOTATION = {
  ...ZERO_DOC,
  id: "q1",
  number: "QUO-2026-00001",
  status: "draft",
  party: { id: "p1", code: "PTY-00001", name: "Karim Traders" },
  contact: null,
  owner: { id: "e1", code: "E1", name: "Rina Sultana" },
  department: { id: "d1", name: "Sales" },
  branch: null,
  currency: "BDT",
  issue_date: "2026-12-01",
  valid_until: "2026-12-31",
  revision_of: null,
  invoice: null,
  subtotal: "2000.00",
  tax_total: "300.00",
  total: "2300.00",
  created_at: "2026-12-01T08:00:00Z",
  notes: "",
  terms: "Pay in 30 days.",
  lines: [SAVED_LINE],
  history: [
    {
      from_status: "",
      to_status: "draft",
      by: { id: "u1", name: "Rina Sultana" },
      note: "",
      at: "2026-12-01T08:00:00Z",
    },
  ],
  documents: [],
  can_edit: true,
  can_send: true,
  can_accept: false,
  can_decline: false,
  can_cancel: true,
  can_revise: false,
  can_convert: false,
};
const INVOICE = {
  ...QUOTATION,
  id: "i1",
  number: "INV-2026-00001",
  status: "issued",
  stored_status: "issued",
  payment_terms_days: 30,
  issue_date: "2026-12-01",
  due_date: "2027-12-31",
  source_quotation: { id: "q1", number: "QUO-2026-00001" },
  paid_total: "0.00",
  balance: "2300.00",
  days_overdue: 0,
  payments: [],
  void_reason: "",
  can_edit: false,
  can_delete: false,
  can_copy: true,
  can_issue: false,
  can_void: true,
  can_record_payment: true,
  can_reverse_payment: true,
};
const TAX = [
  { id: "t1", name: "VAT 15%", percent: "15.00", is_active: true, in_use: true },
  { id: "t2", name: "VAT 5%", percent: "5.00", is_active: true, in_use: false },
];
const ITEMS = [
  {
    id: "it1",
    code: "ITM-0001",
    name: "Consulting day",
    description: "",
    kind: "service",
    unit: "day",
    unit_price: "1000.00",
    default_tax: { id: "t1", name: "VAT 15%", percent: "15.00" },
    is_active: true,
    in_use: true,
  },
  {
    id: "it2",
    code: "ITM-0002",
    name: "Router",
    description: "",
    kind: "product",
    unit: "pcs",
    unit_price: "4500.00",
    default_tax: null,
    is_active: true,
    in_use: false,
  },
];

describe("line arithmetic (the server's documented table)", () => {
  it("plain line with tax", () => {
    expect(text(figuresOf([line("2", "1000", "15")], "amount", ""))).toEqual([
      "2000.00",
      "0.00",
      "300.00",
      "2300.00",
    ]);
  });

  it("rounds a percent discount and tax half up", () => {
    const f = figuresOf([line("3", "33.33", "15", "percent", "10")], "amount", "");
    expect(f.lines[0]).toMatchObject({ gross: 9999n, discount: 1000n, net: 8999n, tax: 1350n });
    expect(text(f)).toEqual(["99.99", "10.00", "13.50", "103.49"]);
  });

  it("handles a decimal quantity and a fixed discount", () => {
    const f = figuresOf([line("1.5", "10.01", "5", "amount", "0.02")], "amount", "");
    expect(text(f)).toEqual(["15.02", "0.02", "0.75", "15.75"]);
  });

  it("rounds tax per line, not on the sum", () => {
    const f = figuresOf([line("1", "0.10", "15"), line("1", "0.10", "15")], "amount", "");
    expect(text(f)).toEqual(["0.20", "0.00", "0.04", "0.24"]);
  });

  it("shares a document percent discount over the lines", () => {
    const f = figuresOf(
      [line("1", "100", "15"), line("1", "200", "15"), line("1", "300", "15")],
      "percent",
      "10",
    );
    expect(f.lines.map((l) => centsText(l.share))).toEqual(["10.00", "20.00", "30.00"]);
    expect(f.lines.map((l) => centsText(l.tax))).toEqual(["13.50", "27.00", "40.50"]);
    expect(text(f)).toEqual(["600.00", "60.00", "81.00", "621.00"]);
  });

  it("shares whole cents so the shares add up to the discount", () => {
    const f = figuresOf(
      [line("1", "33.33"), line("1", "33.33"), line("1", "33.34")],
      "amount",
      "10",
    );
    expect(f.lines.map((l) => centsText(l.share))).toEqual(["3.33", "3.33", "3.34"]);
    expect(text(f)).toEqual(["100.00", "10.00", "0.00", "90.00"]);
  });

  it("mixes a line discount, a document discount and a line without tax", () => {
    const f = figuresOf(
      [line("2", "50", "15", "percent", "20"), line("1", "100", "0")],
      "amount",
      "18",
    );
    expect(f.lines[0]).toMatchObject({ net: 8000n, share: 800n, tax: 1080n, total: 8280n });
    expect(f.lines[1]).toMatchObject({ net: 10000n, share: 1000n, total: 9000n });
    expect(text(f)).toEqual(["200.00", "38.00", "10.80", "172.80"]);
  });

  it("gives the larger remainder the extra cent and the earlier line a tie", () => {
    // 1 cent over three equal lines goes to the first.
    const f = figuresOf([line("1", "1"), line("1", "1"), line("1", "1")], "amount", "0.01");
    expect(f.lines.map((l) => l.share)).toEqual([1n, 0n, 0n]);
  });

  it("breaks a tie of remainders toward the earlier line, like the server", () => {
    const f = figuresOf(
      [line("1", "70", "50"), line("1", "40", "50"), line("1", "10", "50")],
      "amount",
      "40",
    );
    expect(f.lines.map((l) => centsText(l.share))).toEqual(["23.34", "13.33", "3.33"]);
    expect(f.lines.map((l) => centsText(l.tax))).toEqual(["23.33", "13.34", "3.34"]);
    expect(text(f)).toEqual(["120.00", "40.00", "40.01", "120.01"]);
  });

  it("waits instead of guessing when a line is not complete", () => {
    expect(computeFigures([], "amount", "")).toEqual({ field: "lines", index: null });
    expect(computeFigures([line("0", "10")], "amount", "")).toEqual({
      field: "quantity",
      index: 0,
    });
    expect(computeFigures([line("1", "")], "amount", "")).toEqual({
      field: "unit_price",
      index: 0,
    });
    expect(computeFigures([line("1", "10", "0", "amount", "11")], "amount", "")).toEqual({
      field: "discount_value",
      index: 0,
    });
    expect(computeFigures([line("1", "10")], "percent", "101")).toEqual({
      field: "discount_value",
      index: null,
    });
  });

  it("reads and writes decimals exactly", () => {
    expect(parseScaled("12.345", 2)).toBe(1235n);
    expect(parseScaled("0.005", 2)).toBe(1n);
    expect(parseScaled("0.004", 2)).toBe(0n);
    expect(parseScaled(".5", 2)).toBe(50n);
    expect(parseScaled("abc", 2)).toBeNull();
    expect(parseScaled("", 2)).toBeNull();
    expect(centsText(5n)).toBe("0.05");
    expect(centsText(123456n)).toBe("1234.56");
  });
});

describe("navigation", () => {
  it("shows each Sales area only with its feature and permission", async () => {
    server.use(
      meHandler(
        reaching(withSales(["sales.party.view", "sales.quotation.view", "sales.report.view"])),
      ),
      ...background(),
      http.get("*/api/v1/sales/quotations", () => page([])),
      http.get("*/api/v1/sales/invoices", () => page([])),
    );
    renderApp("/");
    const nav = await findNav();
    for (const name of ["Customers and vendors", "Quotations", "Sales reports"])
      expect(within(nav).getByRole("link", { name })).toBeTruthy();
    for (const name of ["Invoices", "Sales settings"])
      expect(within(nav).queryByRole("link", { name })).toBeNull();
  });

  it("hides what a switched-off feature covers", async () => {
    server.use(
      meHandler(withSales(["sales.quotation.view", "sales.invoice.view"], ["sales.quotations"])),
      ...background(),
      http.get("*/api/v1/sales/quotations", () => page([])),
    );
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Quotations" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Invoices" })).toBeNull();
  });

  it("offers no Sales page to an Administrator who holds no Sales rights", async () => {
    server.use(meHandler(ADMIN), ...background());
    renderApp("/sales/invoices");
    expect(await screen.findByText(/Page not found|not found/i)).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).queryByRole("link", { name: "Invoices" })).toBeNull();
  });

  it("shows the settings link to someone who manages only tax rates", async () => {
    server.use(meHandler(reaching(withSales(["sales.tax.manage"], []))), ...background());
    renderApp("/");
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Sales settings" })).toBeTruthy();
  });
});

describe("customers and vendors", () => {
  it("lists them with a role filter that asks the server", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withSales(["sales.party.view", "sales.party.manage"])),
      ...background(),
      http.get("*/api/v1/sales/parties", ({ request }) => {
        asked.push(new URL(request.url).search);
        return page([
          PARTY,
          {
            ...PARTY,
            id: "p2",
            code: "PTY-00002",
            name: "Rahim Supplies",
            is_customer: false,
            is_vendor: true,
          },
        ]);
      }),
    );
    renderApp("/sales/customers");
    expect(await screen.findByRole("link", { name: "Karim Traders" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Rahim Supplies" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "New customer or vendor" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Filter by kind"), { target: { value: "vendor" } });
    await waitFor(() => expect(asked.some((q) => q.includes("role=vendor"))).toBe(true));
  });

  it("hides the add button without the manage permission", async () => {
    server.use(
      meHandler(withSales(["sales.party.view"])),
      ...background(),
      http.get("*/api/v1/sales/parties", () => page([PARTY])),
    );
    renderApp("/sales/customers");
    await screen.findByRole("link", { name: "Karim Traders" });
    expect(screen.queryByRole("button", { name: "New customer or vendor" })).toBeNull();
  });

  it("opens a customer with contacts and what they owe, in their currencies", async () => {
    server.use(
      meHandler(
        withSales([
          "sales.party.view",
          "sales.party.manage",
          "sales.quotation.view",
          "sales.invoice.view",
        ]),
      ),
      ...background(),
      http.get("*/api/v1/sales/parties/p1", () => HttpResponse.json(PARTY)),
      http.get("*/api/v1/sales/quotations", () => page([QUOTATION])),
      http.get("*/api/v1/sales/invoices", () =>
        page([
          { ...INVOICE, status: "overdue", days_overdue: 12 },
          { ...INVOICE, id: "i2", number: "INV-2026-00002", currency: "USD", balance: "100.00" },
          { ...INVOICE, id: "i3", number: "INV-2026-00003", status: "paid", balance: "0.00" },
        ]),
      ),
    );
    renderApp("/sales/customers/p1");
    expect(await screen.findByRole("heading", { name: "Karim Traders", level: 1 })).toBeTruthy();
    expect(screen.getAllByText("Mr Karim").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("tab", { name: "Quotations and invoices" }));
    expect((await screen.findAllByText("BDT 2,300.00")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("USD 100.00").length).toBeGreaterThan(0);
    expect(screen.getByText("Owed in BDT")).toBeTruthy();
    expect(screen.getByText("Owed in USD")).toBeTruthy();
  });

  it("saves a new customer and opens it", async () => {
    let sent: Record<string, unknown> = {};
    server.use(
      meHandler(withSales(["sales.party.view", "sales.party.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/parties", () => page([])),
      http.get("*/api/v1/sales/parties/p9", () =>
        HttpResponse.json({ ...PARTY, id: "p9", name: "Nila Foods" }),
      ),
      http.post("*/api/v1/sales/parties", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...PARTY, id: "p9", name: "Nila Foods" }, { status: 201 });
      }),
    );
    renderApp("/sales/customers");
    fireEvent.click(await screen.findByRole("button", { name: "New customer or vendor" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Nila Foods" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Nila Foods", level: 1 })).toBeTruthy();
    expect(sent["name"]).toBe("Nila Foods");
    expect(sent["is_customer"]).toBe(true);
  });

  it("shows a field problem from the server beside the field", async () => {
    server.use(
      meHandler(withSales(["sales.party.view", "sales.party.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/parties", () => page([])),
      http.post("*/api/v1/sales/parties", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "x",
              details: [{ field: "name", code: "REQUIRED", message: "Enter a name." }],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/sales/customers");
    fireEvent.click(await screen.findByRole("button", { name: "New customer or vendor" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Enter a name.")).toBeTruthy();
  });

  it("keeps a note as written (no edit or delete) and adds a new one", async () => {
    let body = "";
    server.use(
      meHandler(withSales(["sales.party.view", "sales.party.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/parties/p1", () => HttpResponse.json(PARTY)),
      http.get("*/api/v1/sales/parties/p1/notes", () =>
        page([
          {
            id: "n1",
            body: "Prefers email",
            author: { id: "u1", name: "Rina Sultana" },
            created_at: "2026-12-02T08:00:00Z",
          },
        ]),
      ),
      http.post("*/api/v1/sales/parties/p1/notes", async ({ request }) => {
        body = ((await request.json()) as { body: string }).body;
        return HttpResponse.json({ id: "n2" }, { status: 201 });
      }),
    );
    renderApp("/sales/customers/p1");
    fireEvent.click(await screen.findByRole("tab", { name: "Notes" }));
    expect(await screen.findByText("Prefers email")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Delete|Edit note/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Add a note"), { target: { value: "Called today" } });
    fireEvent.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(body).toBe("Called today"));
  });

  it("shows the activity timeline", async () => {
    server.use(
      meHandler(withSales(["sales.party.view"])),
      ...background(),
      http.get("*/api/v1/sales/parties/p1", () => HttpResponse.json(PARTY)),
      http.get("*/api/v1/sales/parties/p1/activity", () =>
        HttpResponse.json([
          {
            at: "2026-12-02T08:00:00Z",
            kind: "quotation.sent",
            title: "Quotation QUO-2026-00001: sent",
            actor: "Rina Sultana",
            ref: { type: "quotation", id: "q1", number: "QUO-2026-00001" },
          },
        ]),
      ),
    );
    renderApp("/sales/customers/p1");
    fireEvent.click(await screen.findByRole("tab", { name: "Activity" }));
    expect(await screen.findByText("Quotation QUO-2026-00001: sent")).toBeTruthy();
  });
});

describe("quotations", () => {
  const common = [
    ...background(),
    csrf,
    http.get("*/api/v1/sales/tax-rates", () => HttpResponse.json(TAX)),
    http.get("*/api/v1/sales/items", () => page(ITEMS)),
    http.get("*/api/v1/sales/parties", () => page([PARTY])),
    http.get("*/api/v1/sales/parties/p1", () => HttpResponse.json(PARTY)),
  ];
  const editor = withSales(["sales.quotation.view", "sales.quotation.manage", "sales.party.view"]);

  it("lists quotations with a status filter that asks the server", async () => {
    const asked: string[] = [];
    server.use(
      meHandler(withSales(["sales.quotation.view", "sales.quotation.manage"])),
      ...background(),
      http.get("*/api/v1/sales/quotations", ({ request }) => {
        asked.push(new URL(request.url).search);
        return page([QUOTATION]);
      }),
    );
    renderApp("/sales/quotations");
    expect(await screen.findByRole("link", { name: "QUO-2026-00001" })).toBeTruthy();
    expect(screen.getAllByText("BDT 2,300.00").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Filter by status"), { target: { value: "sent" } });
    await waitFor(() => expect(asked.some((q) => q.includes("status=sent"))).toBe(true));
  });

  it("works out the totals while a quotation is edited and sends the lines as typed", async () => {
    let sent: Record<string, unknown> = {};
    server.use(
      meHandler(editor),
      ...common,
      http.get("*/api/v1/sales/quotations/q9", () =>
        HttpResponse.json({ ...QUOTATION, id: "q9", number: "QUO-2026-00009" }),
      ),
      http.post("*/api/v1/sales/quotations", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(
          { ...QUOTATION, id: "q9", number: "QUO-2026-00009" },
          { status: 201 },
        );
      }),
    );
    renderApp("/sales/quotations/new?party=p1");
    const first = await screen.findByRole("group", { name: "Line 1" });
    // The customer comes from the link.
    expect(screen.getByRole("combobox", { name: "Customer" })).toBeTruthy();
    fireEvent.change(within(first).getByLabelText("Description"), { target: { value: "Design" } });
    fireEvent.change(within(first).getByLabelText("Quantity"), { target: { value: "3" } });
    fireEvent.change(within(first).getByLabelText("Unit price"), { target: { value: "33.33" } });
    fireEvent.change(within(first).getByLabelText("Discount"), { target: { value: "10" } });
    fireEvent.change(within(first).getByLabelText("Tax"), { target: { value: "t1" } });
    await waitFor(() =>
      expect(within(first).getByLabelText("Total of line 1").textContent).toBe("BDT 103.49"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    const second = await screen.findByRole("group", { name: "Line 2" });
    fireEvent.change(within(second).getByLabelText("Description"), { target: { value: "Build" } });
    fireEvent.change(within(second).getByLabelText("Unit price"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    const third = await screen.findByRole("group", { name: "Line 3" });
    fireEvent.change(within(third).getByLabelText("Description"), { target: { value: "Test" } });
    fireEvent.change(within(third).getByLabelText("Unit price"), { target: { value: "100" } });
    fireEvent.change(screen.getByLabelText("Whole-document discount"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("Whole-document discount is a"), {
      target: { value: "amount" },
    });
    const totals = screen.getByRole("group", { hidden: true, name: "Line 1" });
    expect(totals).toBeTruthy();
    const block = await screen.findByLabelText("Totals while you edit");
    // lines: 99.99 / 200 / 100 gross; discount 10.00 + 30.00; tax on 89.99 less its share.
    await waitFor(() => expect(within(block).getByText("BDT 399.99")).toBeTruthy());
    expect(within(block).getByText("BDT 40.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("heading", { name: "QUO-2026-00009", level: 1 })).toBeTruthy();
    const lines = sent["lines"] as {
      description: string;
      quantity: string;
      tax_rate_id: string | null;
    }[];
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ description: "Design", quantity: "3", tax_rate_id: "t1" });
    expect(sent["party_id"]).toBe("p1");
    expect(sent["discount_type"]).toBe("amount");
    expect(sent["discount_value"]).toBe("30");
  });

  it("fills a line from an item and keeps the item's tax", async () => {
    server.use(meHandler(editor), ...common);
    renderApp("/sales/quotations/new?party=p1");
    const first = await screen.findByRole("group", { name: "Line 1" });
    fireEvent.click(within(first).getByRole("combobox", { name: "Item" }));
    fireEvent.click(await screen.findByRole("option", { name: /Consulting day/ }));
    await waitFor(() =>
      expect((within(first).getByLabelText("Description") as HTMLInputElement).value).toBe(
        "Consulting day",
      ),
    );
    expect((within(first).getByLabelText("Unit price") as HTMLInputElement).value).toBe("1000.00");
    expect((within(first).getByLabelText("Tax") as HTMLSelectElement).value).toBe("t1");
    expect(within(first).getByLabelText("Total of line 1").textContent).toBe("BDT 1,150.00");
  });

  it("shows the server's message beside the line field and keeps what was typed", async () => {
    server.use(
      meHandler(editor),
      ...common,
      http.post("*/api/v1/sales/quotations", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "x",
              details: [
                {
                  field: "lines[0].quantity",
                  code: "INVALID",
                  message: "Use a quantity above zero.",
                },
              ],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/sales/quotations/new?party=p1");
    const first = await screen.findByRole("group", { name: "Line 1" });
    fireEvent.change(within(first).getByLabelText("Description"), { target: { value: "Design" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await within(first).findByText("Use a quantity above zero.")).toBeTruthy();
    expect((within(first).getByLabelText("Description") as HTMLInputElement).value).toBe("Design");
  });

  it("opens an existing draft, shows the saved total beside the live one", async () => {
    server.use(
      meHandler(editor),
      ...common,
      http.get("*/api/v1/sales/quotations/q1", () => HttpResponse.json(QUOTATION)),
    );
    renderApp("/sales/quotations/q1/edit");
    const first = await screen.findByRole("group", { name: "Line 1" });
    expect((within(first).getByLabelText("Description") as HTMLInputElement).value).toBe(
      "Consulting",
    );
    expect(await screen.findByText("Saved total: BDT 2,300.00")).toBeTruthy();
    expect(within(first).getByLabelText("Total of line 1").textContent).toBe("BDT 2,300.00");
  });

  it("sends an empty price as empty so the server can ask for it", async () => {
    let sent: Record<string, unknown> = {};
    server.use(
      meHandler(editor),
      ...common,
      http.post("*/api/v1/sales/quotations", async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...QUOTATION, id: "q9" }, { status: 201 });
      }),
      http.get("*/api/v1/sales/quotations/q9", () => HttpResponse.json({ ...QUOTATION, id: "q9" })),
    );
    renderApp("/sales/quotations/new?party=p1");
    const first = await screen.findByRole("group", { name: "Line 1" });
    fireEvent.change(within(first).getByLabelText("Description"), {
      target: { value: "Free text" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(Object.keys(sent).length).toBeGreaterThan(0));
    const lines = sent["lines"] as { unit_price: string }[];
    expect(lines[0]?.unit_price).toBe("");
  });

  it("uses the tax rate's current percent for a saved line, as the server will", async () => {
    server.use(
      meHandler(editor),
      ...common,
      // The saved line carries 5.00 but the rate is 15.00 now.
      http.get("*/api/v1/sales/quotations/q1", () =>
        HttpResponse.json({
          ...QUOTATION,
          lines: [
            {
              ...QUOTATION.lines[0],
              quantity: "1",
              unit_price: "1000.00",
              discount_type: "amount",
              discount_value: "0",
              tax_rate_id: "t1",
              tax_name: "VAT 15%",
              tax_percent: "5.00",
            },
          ],
        }),
      ),
    );
    renderApp("/sales/quotations/q1/edit");
    const first = await screen.findByRole("group", { name: "Line 1" });
    await waitFor(() =>
      expect(within(first).getByLabelText("Total of line 1").textContent).toBe("BDT 1,150.00"),
    );
  });

  it("answers not found for a quotation that can no longer be edited", async () => {
    server.use(
      meHandler(editor),
      ...common,
      http.get("*/api/v1/sales/quotations/q1", () =>
        HttpResponse.json({ ...QUOTATION, status: "sent", can_edit: false }),
      ),
    );
    renderApp("/sales/quotations/q1/edit");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });

  it("offers only the actions the server allows, and sends a draft", async () => {
    let sent = false;
    server.use(
      meHandler(withSales(["sales.quotation.view", "sales.quotation.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/quotations/q1", () => HttpResponse.json(QUOTATION)),
      http.post("*/api/v1/sales/quotations/q1/send", () => {
        sent = true;
        return HttpResponse.json({ ...QUOTATION, status: "sent" });
      }),
    );
    renderApp("/sales/quotations/q1");
    expect(await screen.findByRole("heading", { name: "QUO-2026-00001", level: 1 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record acceptance" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Convert to invoice" })).toBeNull();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sent).toBe(true));
  });

  it("records an acceptance after a confirmation and converts to an invoice", async () => {
    let accepted = false;
    let converted = false;
    server.use(
      meHandler(
        withSales([
          "sales.quotation.view",
          "sales.quotation.manage",
          "sales.invoice.view",
          "sales.invoice.manage",
        ]),
      ),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/quotations/q1", () =>
        HttpResponse.json({
          ...QUOTATION,
          status: converted ? "converted" : accepted ? "accepted" : "sent",
          can_edit: false,
          can_send: false,
          can_accept: !accepted,
          can_decline: !accepted,
          can_convert: accepted && !converted,
        }),
      ),
      http.post("*/api/v1/sales/quotations/q1/accept", () => {
        accepted = true;
        return HttpResponse.json({ ...QUOTATION, status: "accepted" });
      }),
      http.post("*/api/v1/sales/quotations/q1/convert", () => {
        converted = true;
        return HttpResponse.json(
          { ...INVOICE, id: "i7", number: "", status: "draft", balance: null },
          { status: 201 },
        );
      }),
      http.get("*/api/v1/sales/invoices/i7", () =>
        HttpResponse.json({ ...INVOICE, id: "i7", number: "", status: "draft", balance: null }),
      ),
    );
    renderApp("/sales/quotations/q1");
    fireEvent.click(await screen.findByRole("button", { name: "Record acceptance" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Record acceptance" }));
    await waitFor(() => expect(accepted).toBe(true));
    fireEvent.click(await screen.findByRole("button", { name: "Convert to invoice" }));
    await waitFor(() => expect(converted).toBe(true));
    expect(await screen.findByRole("heading", { name: "Draft invoice", level: 1 })).toBeTruthy();
  });

  it("asks before cancelling and sends the optional note", async () => {
    let note: string | undefined;
    server.use(
      meHandler(withSales(["sales.quotation.view", "sales.quotation.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/quotations/q1", () => HttpResponse.json(QUOTATION)),
      http.post("*/api/v1/sales/quotations/q1/cancel", async ({ request }) => {
        note = ((await request.json()) as { note: string }).note;
        return HttpResponse.json({ ...QUOTATION, status: "cancelled" });
      }),
    );
    renderApp("/sales/quotations/q1");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel quotation" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Note (optional)"), {
      target: { value: "Customer went elsewhere" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel quotation" }));
    await waitFor(() => expect(note).toBe("Customer went elsewhere"));
  });

  it("shows the lines, the saved totals and the history", async () => {
    server.use(
      meHandler(withSales(["sales.quotation.view"])),
      ...background(),
      http.get("*/api/v1/sales/quotations/q1", () => HttpResponse.json(QUOTATION)),
    );
    renderApp("/sales/quotations/q1");
    const lines = await screen.findByRole("region", { name: "Document lines" });
    expect(within(lines).getByText("Consulting")).toBeTruthy();
    const totals = screen.getByLabelText("Totals as saved");
    expect(within(totals).getByText("BDT 2,300.00")).toBeTruthy();
    expect(within(totals).getByText("BDT 300.00")).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "History" })).getByText("Rina Sultana"),
    ).toBeTruthy();
  });
});

describe("invoices", () => {
  const manager = withSales([
    "sales.invoice.view",
    "sales.invoice.manage",
    "sales.invoice.issue",
    "sales.invoice.void",
    "sales.payment.record",
  ]);

  it("lists invoices with the status, the balance and how late an overdue one is", async () => {
    server.use(
      meHandler(manager),
      ...background(),
      http.get("*/api/v1/sales/invoices", () =>
        page([
          { ...INVOICE, status: "overdue", days_overdue: 12 },
          { ...INVOICE, id: "i2", number: "", status: "draft", balance: null },
        ]),
      ),
    );
    renderApp("/sales/invoices");
    expect(await screen.findByText("Overdue · 12 days late")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Draft" })).toBeTruthy();
    expect(screen.getAllByText("BDT 2,300.00").length).toBeGreaterThan(0);
  });

  it("issues a draft after a confirmation", async () => {
    let issued = false;
    server.use(
      meHandler(manager),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/invoices/i1", () =>
        HttpResponse.json(
          issued
            ? INVOICE
            : {
                ...INVOICE,
                number: "",
                status: "draft",
                balance: null,
                can_issue: true,
                can_edit: true,
                can_delete: true,
                can_void: false,
                can_record_payment: false,
              },
        ),
      ),
      http.post("*/api/v1/sales/invoices/i1/issue", () => {
        issued = true;
        return HttpResponse.json(INVOICE);
      }),
    );
    renderApp("/sales/invoices/i1");
    expect(await screen.findByRole("heading", { name: "Draft invoice", level: 1 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Issue" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/cannot be changed/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Issue" }));
    expect(await screen.findByRole("heading", { name: "INV-2026-00001", level: 1 })).toBeTruthy();
  });

  it("records a partial payment, offering the balance and sending the amount as typed", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      meHandler(manager),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/invoices/i1", () => HttpResponse.json(INVOICE)),
      http.post("*/api/v1/sales/invoices/i1/payments", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "pay1" }, { status: 201 });
      }),
    );
    renderApp("/sales/invoices/i1");
    fireEvent.click(await screen.findByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Balance due: BDT 2,300\.00/)).toBeTruthy();
    expect((within(dialog).getByLabelText("Amount") as HTMLInputElement).value).toBe("2300.00");
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "1000" } });
    fireEvent.change(within(dialog).getByLabelText("Reference"), { target: { value: "TT-1" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save payment" }));
    await waitFor(() => expect(body["amount"]).toBe("1000"));
    expect(body["method"]).toBe("bank");
    expect(body["reference"]).toBe("TT-1");
  });

  it("shows the server's overpayment message beside the amount", async () => {
    server.use(
      meHandler(manager),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/invoices/i1", () => HttpResponse.json(INVOICE)),
      http.post("*/api/v1/sales/invoices/i1/payments", () =>
        HttpResponse.json(
          {
            error: {
              code: "VALIDATION_ERROR",
              message: "x",
              details: [
                { field: "amount", code: "OVERPAYMENT", message: "The balance is 2300.00." },
              ],
              request_id: "r",
            },
          },
          { status: 400 },
        ),
      ),
    );
    renderApp("/sales/invoices/i1");
    fireEvent.click(await screen.findByRole("button", { name: "Record payment" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Amount"), { target: { value: "9999" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save payment" }));
    expect(await within(dialog).findByText("The balance is 2300.00.")).toBeTruthy();
  });

  it("lists payments, marks a reversal and reverses with a reason", async () => {
    let reason = "";
    server.use(
      meHandler(manager),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/invoices/i1", () =>
        HttpResponse.json({
          ...INVOICE,
          status: "partly_paid",
          paid_total: "1000.00",
          balance: "1300.00",
          payments: [
            {
              id: "pay1",
              paid_on: "2026-12-05",
              amount: "1000.00",
              method: "bank",
              reference: "TT-1",
              note: "",
              reverses: null,
              is_reversal: false,
              is_reversed: false,
              recorded_by: { id: "u1", name: "Rina Sultana" },
              recorded_at: "2026-12-05T08:00:00Z",
            },
            {
              id: "pay0",
              paid_on: "2026-12-04",
              amount: "-200.00",
              method: "cash",
              reference: "",
              note: "",
              reverses: "payx",
              is_reversal: true,
              is_reversed: false,
              recorded_by: { id: "u1", name: "Rina Sultana" },
              recorded_at: "2026-12-04T08:00:00Z",
            },
          ],
        }),
      ),
      http.post("*/api/v1/sales/invoices/i1/payments/pay1/reverse", async ({ request }) => {
        reason = ((await request.json()) as { reason: string }).reason;
        return HttpResponse.json({ id: "pay2" }, { status: 201 });
      }),
    );
    renderApp("/sales/invoices/i1");
    expect(await screen.findByText("Reversal")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Reverse/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /^Reverse/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Cheque bounced" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reverse" }));
    await waitFor(() => expect(reason).toBe("Cheque bounced"));
  });

  it("voids with a reason and shows the void banner after", async () => {
    let reason = "";
    let voided = false;
    server.use(
      meHandler(manager),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/invoices/i1", () =>
        HttpResponse.json(
          voided
            ? {
                ...INVOICE,
                status: "void",
                void_reason: "Wrong customer",
                can_void: false,
                can_record_payment: false,
                balance: null,
              }
            : INVOICE,
        ),
      ),
      http.post("*/api/v1/sales/invoices/i1/void", async ({ request }) => {
        reason = ((await request.json()) as { reason: string }).reason;
        voided = true;
        return HttpResponse.json({ ...INVOICE, status: "void" });
      }),
    );
    renderApp("/sales/invoices/i1");
    fireEvent.click(await screen.findByRole("button", { name: "Void invoice" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: "Wrong customer" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Void invoice" }));
    await waitFor(() => expect(reason).toBe("Wrong customer"));
    expect(await screen.findByText(/This invoice is void\. Wrong customer/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record payment" })).toBeNull();
  });

  it("offers neither void nor payment where the server allows neither", async () => {
    server.use(
      meHandler(withSales(["sales.invoice.view"])),
      ...background(),
      http.get("*/api/v1/sales/invoices/i1", () =>
        HttpResponse.json({
          ...INVOICE,
          can_void: false,
          can_record_payment: false,
          can_copy: false,
          can_reverse_payment: false,
        }),
      ),
    );
    renderApp("/sales/invoices/i1");
    await screen.findByRole("heading", { name: "INV-2026-00001", level: 1 });
    for (const name of ["Void invoice", "Record payment", "Copy as new draft", "Issue"])
      expect(screen.queryByRole("button", { name })).toBeNull();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy();
  });

  it("deletes a draft after a confirmation", async () => {
    let deleted = false;
    server.use(
      meHandler(manager),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/invoices", () => page([])),
      http.get("*/api/v1/sales/invoices/i1", () =>
        HttpResponse.json({
          ...INVOICE,
          number: "",
          status: "draft",
          balance: null,
          can_delete: true,
          can_edit: true,
          can_issue: true,
          can_void: false,
          can_record_payment: false,
        }),
      ),
      http.delete("*/api/v1/sales/invoices/i1", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/sales/invoices/i1");
    fireEvent.click(await screen.findByRole("button", { name: "Delete draft" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete draft" }));
    await waitFor(() => expect(deleted).toBe(true));
    expect(await screen.findByText("No invoices yet")).toBeTruthy();
  });
});

describe("settings", () => {
  const SETTINGS = {
    quotation_prefix: "QUO",
    invoice_prefix: "INV",
    number_width: 5,
    default_valid_days: 30,
    default_payment_terms_days: 30,
    quotation_terms: "",
    invoice_terms: "",
    company_name: "ZOJE Group",
    company_address: "",
    company_tax_id: "",
    company_email: "",
    company_phone: "",
    footer: "",
    example_quotation_number: "QUO-2026-00001",
    example_invoice_number: "INV-2026-00001",
  };

  it("shows each tab only with its permission", async () => {
    server.use(
      meHandler(withSales(["sales.item.manage"])),
      ...background(),
      http.get("*/api/v1/sales/items", () => page(ITEMS)),
      http.get("*/api/v1/sales/tax-rates", () => HttpResponse.json(TAX)),
    );
    renderApp("/sales/settings");
    expect(await screen.findByRole("tab", { name: "Items" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Tax rates" })).toBeNull();
    expect(screen.queryByRole("tab", { name: "Documents" })).toBeNull();
  });

  it("saves numbering and company details", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      meHandler(withSales(["sales.settings.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/settings", () => HttpResponse.json(SETTINGS)),
      http.patch("*/api/v1/sales/settings", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...SETTINGS, invoice_prefix: "TAX" });
      }),
    );
    renderApp("/sales/settings");
    expect(await screen.findByTestId("number-example")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Invoice prefix"), { target: { value: "TAX" } });
    fireEvent.change(screen.getByLabelText("Company name"), { target: { value: "ZOJE Ltd" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body["invoice_prefix"]).toBe("TAX"));
    expect(body["company_name"]).toBe("ZOJE Ltd");
    expect(body["number_width"]).toBe(5);
  });

  it("adds a tax rate and only offers removal for one that is not used", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      meHandler(withSales(["sales.tax.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/tax-rates", () => HttpResponse.json(TAX)),
      http.post("*/api/v1/sales/tax-rates", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "t3" }, { status: 201 });
      }),
    );
    renderApp("/sales/settings");
    expect((await screen.findAllByText("VAT 15%")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Remove\s*VAT 15%/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Remove\s*VAT 5%/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add tax rate" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "VAT 7.5%" } });
    fireEvent.change(within(dialog).getByLabelText("Percent"), { target: { value: "7.5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(body["percent"]).toBe("7.5"));
    expect(body["name"]).toBe("VAT 7.5%");
  });
});

describe("reports", () => {
  const reporter = withSales(["sales.report.view"]);
  const AGING = {
    as_of: "2026-12-17",
    buckets: [],
    customers: [
      {
        party: { id: "p1", name: "Karim Traders", code: "PTY-00001" },
        currency: "BDT",
        invoices: 1,
        current: "0.00",
        d1_30: "2300.00",
        d31_60: "0.00",
        d61_90: "0.00",
        d90_plus: "0.00",
        total: "2300.00",
      },
    ],
    totals: [
      {
        currency: "BDT",
        invoices: 1,
        current: "0.00",
        d1_30: "2300.00",
        d31_60: "0.00",
        d61_90: "0.00",
        d90_plus: "0.00",
        total: "2300.00",
      },
    ],
  };

  it("shows the aging report with the overdue customer and its bucket", async () => {
    server.use(
      meHandler(reporter),
      ...background(),
      http.get("*/api/v1/sales/reports/quotations", () =>
        HttpResponse.json({
          group: "status",
          rows: [],
          totals: [],
          summary: {
            count: 0,
            sent: 0,
            accepted: 0,
            converted: 0,
            acceptance_rate: "0.0",
            conversion_rate: "0.0",
          },
        }),
      ),
      http.get("*/api/v1/sales/reports/aging", () => HttpResponse.json(AGING)),
    );
    renderApp("/sales/reports");
    fireEvent.click(await screen.findByRole("tab", { name: "Receivables by age" }));
    const table = await screen.findByRole("region", { name: "Receivables by age" });
    expect(within(table).getByRole("link", { name: "Karim Traders" })).toBeTruthy();
    expect(within(table).getAllByText("BDT 2,300.00").length).toBeGreaterThan(0);
    expect(within(table).getByRole("columnheader", { name: "1-30 days" })).toBeTruthy();
  });

  it("shows the quotation rates and keeps currencies in separate total rows", async () => {
    server.use(
      meHandler(reporter),
      ...background(),
      http.get("*/api/v1/sales/reports/quotations", () =>
        HttpResponse.json({
          group: "status",
          rows: [
            { key: "sent", label: "sent", currency: "BDT", count: 2, total: "5000.00" },
            { key: "converted", label: "converted", currency: "USD", count: 1, total: "100.00" },
          ],
          totals: [
            { currency: "BDT", count: 2, total: "5000.00" },
            { currency: "USD", count: 1, total: "100.00" },
          ],
          summary: {
            count: 3,
            sent: 3,
            accepted: 1,
            converted: 1,
            acceptance_rate: "33.3",
            conversion_rate: "33.3",
          },
        }),
      ),
    );
    renderApp("/sales/reports");
    expect(await screen.findAllByText("33.3%")).toHaveLength(2);
    const table = screen.getByRole("region", { name: "Quotations" });
    expect(within(table).getAllByText("BDT 5,000.00").length).toBe(2);
    expect(within(table).getAllByText("USD 100.00").length).toBe(2);
    expect(within(table).getByText("Invoiced")).toBeTruthy();
  });

  it("offers no report to someone without the permission", async () => {
    server.use(meHandler(withSales(["sales.quotation.view"])), ...background());
    renderApp("/sales/reports");
    expect(await screen.findByText(/not found/i)).toBeTruthy();
  });
});

describe("home cards", () => {
  it("shows overdue invoices and open quotations only while something waits", async () => {
    server.use(
      meHandler(withSales(["sales.invoice.view", "sales.quotation.view"])),
      ...background(),
      http.get("*/api/v1/sales/invoices", ({ request }) => {
        const status = new URL(request.url).searchParams.get("status");
        return status === "overdue"
          ? page([{ ...INVOICE, status: "overdue", days_overdue: 9 }], 3)
          : page([]);
      }),
      http.get("*/api/v1/sales/quotations", () => page([])),
    );
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Overdue invoices" })).toBeTruthy();
    expect(screen.getByText(/INV-2026-00001 · Karim Traders · BDT 2,300\.00/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "See all invoices (3 overdue)" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Open quotations" })).toBeNull();
  });

  it("shows no Sales card without the permission", async () => {
    server.use(meHandler(withSales(["sales.party.view"])), ...background());
    renderApp("/");
    await findNav();
    expect(screen.queryByRole("heading", { name: "Overdue invoices" })).toBeNull();
  });
});

describe("removing a customer contact", () => {
  it("asks first, names the contact, and deletes only after confirming", async () => {
    let deleted = 0;
    server.use(
      meHandler(withSales(["sales.party.view", "sales.party.manage"])),
      ...background(),
      csrf,
      http.get("*/api/v1/sales/parties/p1", () => HttpResponse.json(PARTY)),
      http.delete("*/api/v1/sales/parties/p1/contacts/c1", () => {
        deleted += 1;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/sales/customers/p1");
    fireEvent.click(await screen.findByRole("button", { name: /Remove\s*Mr Karim/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Remove contact Mr Karim?")).toBeTruthy();
    expect(deleted).toBe(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(deleted).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /Remove\s*Mr Karim/ }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Remove" }),
    );
    await waitFor(() => expect(deleted).toBe(1));
  });
});
