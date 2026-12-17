/** Sales endpoints for the Android tests, layered on FakeServer through its ``override`` hook
 * (install after the administration handlers). */
import type { FakeServer, Recorded } from "./fakeServer";

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown };

export const SALES_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  {
    key: "sales",
    features: ["sales.parties", "sales.quotations", "sales.invoices", "sales.reports"],
  },
];

export const QUOTATION_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000a1";
export const INVOICE_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000b1";
export const DRAFT_INVOICE_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000b2";

export const contact = (extra: Json = {}): Json => ({
  id: "k1",
  name: "Rina Ahmed",
  title: "Buyer",
  email: "rina@acme.example",
  phone: "+8801712345678",
  is_primary: true,
  ...extra,
});

export const party = (extra: Json = {}): Json => ({
  id: "p1",
  code: "C-0001",
  name: "Acme Ltd",
  legal_name: "Acme Limited",
  is_customer: true,
  is_vendor: false,
  tax_id: "TIN-1",
  email: "info@acme.example",
  phone: "+8801700000000",
  website: "",
  country: "BD",
  default_currency: "BDT",
  payment_terms_days: 30,
  is_active: true,
  primary_contact: contact(),
  created_at: "2026-12-01T00:00:00Z",
  billing_address: "Road 1, Dhaka",
  shipping_address: "",
  notes: "",
  contacts: [contact()],
  ...extra,
});

export const line = (extra: Json = {}): Json => ({
  id: "l1",
  position: 1,
  item: null,
  description: "Consulting",
  quantity: "2.000",
  unit: "hour",
  unit_price: "100.00",
  discount_type: "percent",
  discount_value: "0.00",
  discount_amount: "0.00",
  tax_rate_id: "t1",
  tax_name: "VAT",
  tax_percent: "15.00",
  gross: "200.00",
  net: "200.00",
  document_discount_share: "0.00",
  tax_amount: "30.00",
  total: "230.00",
  ...extra,
});

const totals = {
  subtotal: "200.00",
  discount_total: "0.00",
  document_discount: "0.00",
  discount_type: "percent",
  discount_value: "0.00",
  tax_total: "30.00",
  total: "230.00",
};

export const quotation = (extra: Json = {}): Json => ({
  id: QUOTATION_ID,
  number: "QUO-2026-00001",
  status: "draft",
  party: { id: "p1", code: "C-0001", name: "Acme Ltd" },
  contact: null,
  owner: { id: "e1", code: "E00001", name: "Ana Silva" },
  department: null,
  branch: null,
  currency: "BDT",
  issue_date: "2026-12-10",
  valid_until: "2027-01-09",
  revision_of: null,
  invoice: null,
  ...totals,
  created_at: "2026-12-10T08:00:00Z",
  can_edit: false,
  can_send: false,
  can_accept: false,
  can_decline: false,
  can_cancel: false,
  can_revise: false,
  can_convert: false,
  notes: "",
  terms: "",
  lines: [line()],
  history: [],
  documents: [],
  ...extra,
});

export const invoice = (extra: Json = {}): Json => ({
  id: INVOICE_ID,
  number: "INV-2026-00001",
  status: "issued",
  stored_status: "issued",
  party: { id: "p1", code: "C-0001", name: "Acme Ltd" },
  contact: null,
  owner: { id: "e1", code: "E00001", name: "Ana Silva" },
  department: null,
  branch: null,
  currency: "BDT",
  payment_terms_days: 30,
  issue_date: "2026-12-10",
  due_date: "2027-01-09",
  source_quotation: null,
  ...totals,
  paid_total: "0.00",
  balance: "230.00",
  days_overdue: 0,
  created_at: "2026-12-10T08:00:00Z",
  can_edit: false,
  can_delete: false,
  can_copy: false,
  can_issue: false,
  can_void: false,
  can_record_payment: false,
  can_reverse_payment: false,
  notes: "",
  terms: "",
  lines: [line()],
  history: [],
  documents: [],
  payments: [],
  void_reason: "",
  ...extra,
});

export const payment = (extra: Json = {}): Json => ({
  id: "m1",
  paid_on: "2026-12-12",
  amount: "100.00",
  method: "bank",
  reference: "TRX-1",
  note: "",
  reverses: null,
  is_reversal: false,
  is_reversed: false,
  recorded_by: { id: "u2", name: "Pat" },
  recorded_at: "2026-12-12T08:00:00Z",
  ...extra,
});

export const taxRate = (extra: Json = {}): Json => ({
  id: "t1",
  name: "VAT",
  percent: "15.00",
  is_active: true,
  in_use: false,
  ...extra,
});

export const item = (extra: Json = {}): Json => ({
  id: "i1",
  code: "ITEM-0001",
  name: "Consulting",
  description: "",
  kind: "service",
  unit: "hour",
  unit_price: "100.00",
  default_tax: { id: "t1", name: "VAT", percent: "15.00" },
  is_active: true,
  in_use: false,
  ...extra,
});

export const settings = (extra: Json = {}): Json => ({
  quotation_prefix: "QUO",
  invoice_prefix: "INV",
  number_width: 5,
  default_valid_days: 30,
  default_payment_terms_days: 30,
  quotation_terms: "",
  invoice_terms: "",
  company_name: "Example",
  company_address: "",
  company_tax_id: "",
  company_email: "",
  company_phone: "",
  footer: "",
  example_quotation_number: "QUO-2026-00001",
  example_invoice_number: "INV-2026-00001",
  ...extra,
});

export type SalesFake = {
  parties: Json[];
  partyDetail: Json;
  notes: Json[];
  activity: Json[];
  partyFiles: Json[];
  quotations: Json[];
  quotationDetail: Json;
  invoices: Json[];
  invoiceDetail: Json;
  taxes: Json[];
  items: Json[];
  settings: Json;
  reports: Record<string, unknown>;
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installSales(server: FakeServer): SalesFake {
  const fake: SalesFake = {
    parties: [party()],
    partyDetail: party(),
    notes: [],
    activity: [],
    partyFiles: [],
    quotations: [],
    quotationDetail: quotation(),
    invoices: [],
    invoiceDetail: invoice(),
    taxes: [taxRate()],
    items: [item()],
    settings: settings(),
    reports: {},
    fail: new Map(),
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({ count: rows.length, page: 1, page_size: 25, results: rows });
  const previous = server.override;

  server.override = (r) => {
    const path = r.path.split("?")[0] ?? "";
    const key = `${r.method} ${path}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const body = (r.body ?? {}) as Json;
    if (r.method === "POST" && path === "/api/v1/files")
      return {
        status: 201,
        body: { id: "00000000-0000-4000-8000-0000000000f1", name: "contract.pdf", size: 2048 },
      };
    const match = /^\/api\/v1\/sales\/(.*)$/.exec(path);
    if (!match) return previous?.(r);
    const parts = (match[1] ?? "").split("/").filter(Boolean);
    const area = parts[0];

    if (area === "settings") {
      if (r.method === "GET") return { status: 200, body: fake.settings };
      return {
        status: 200,
        body: { ...fake.settings, ...body, example_invoice_number: "BILL-2026-00001" },
      };
    }
    if (area === "tax-rates") {
      if (r.method === "GET") return { status: 200, body: fake.taxes };
      if (r.method === "POST") return { status: 201, body: taxRate({ id: "t9", ...body }) };
      if (r.method === "PATCH") return { status: 200, body: taxRate({ ...body }) };
      return { status: 204 };
    }
    if (area === "items") {
      if (r.method === "GET") return { status: 200, body: page(fake.items) };
      if (r.method === "POST") return { status: 201, body: item({ id: "i9", ...body }) };
      if (r.method === "PATCH") return { status: 200, body: item({ ...body }) };
      return { status: 204 };
    }
    if (area === "parties") {
      if (parts.length === 1) {
        if (r.method === "GET") return { status: 200, body: page(fake.parties) };
        return { status: 201, body: party({ id: "p9", ...body }) };
      }
      const sub = parts[2];
      if (!sub) {
        if (r.method === "GET") return { status: 200, body: fake.partyDetail };
        return { status: 200, body: { ...fake.partyDetail, ...body } };
      }
      if (sub === "contacts") {
        if (r.method === "POST") return { status: 201, body: contact({ id: "k9", ...body }) };
        if (r.method === "PATCH") return { status: 200, body: contact({ ...body }) };
        return { status: 204 };
      }
      if (sub === "notes") {
        if (r.method === "GET") return { status: 200, body: page(fake.notes) };
        return {
          status: 201,
          body: {
            id: "n9",
            body: body.body,
            author: { id: "u1", name: "Ana" },
            created_at: "2026-12-12T08:00:00Z",
          },
        };
      }
      if (sub === "activity") return { status: 200, body: fake.activity };
      if (sub === "documents") {
        if (r.method === "GET") return { status: 200, body: fake.partyFiles };
        if (r.method === "POST")
          return {
            status: 201,
            body: {
              id: "00000000-0000-4000-8000-0000000000f1",
              name: "contract.pdf",
              size: 2048,
              content_type: "application/pdf",
              uploaded_at: "2026-12-12T08:00:00Z",
            },
          };
        return { status: 204 };
      }
    }
    if (area === "quotations") {
      if (parts.length === 1) {
        if (r.method === "GET") return { status: 200, body: page(fake.quotations) };
        return { status: 201, body: quotation({ id: "q9", status: "draft", ...body }) };
      }
      const sub = parts[2];
      if (!sub) {
        if (r.method === "GET") return { status: 200, body: fake.quotationDetail };
        return { status: 200, body: { ...fake.quotationDetail, ...body } };
      }
      if (sub === "pdf") return { status: 200, body: "%PDF-1.4" };
      if (sub === "convert")
        return {
          status: 201,
          body: invoice({ id: DRAFT_INVOICE_ID, status: "draft", number: "" }),
        };
      if (sub === "revise") return { status: 201, body: quotation({ id: "q8", status: "draft" }) };
      if (sub === "documents") return { status: r.method === "POST" ? 201 : 204, body: undefined };
      const next: Record<string, string> = {
        send: "sent",
        accept: "accepted",
        decline: "declined",
        cancel: "cancelled",
      };
      return {
        status: 200,
        body: { ...fake.quotationDetail, status: next[sub ?? ""] ?? "draft" },
      };
    }
    if (area === "invoices") {
      if (parts.length === 1) {
        if (r.method === "GET") return { status: 200, body: page(fake.invoices) };
        return { status: 201, body: invoice({ id: "v9", status: "draft", number: "", ...body }) };
      }
      const sub = parts[2];
      if (!sub) {
        if (r.method === "GET") return { status: 200, body: fake.invoiceDetail };
        if (r.method === "DELETE") return { status: 204 };
        return { status: 200, body: { ...fake.invoiceDetail, ...body } };
      }
      if (sub === "pdf") return { status: 200, body: "%PDF-1.4" };
      if (sub === "copy")
        return {
          status: 201,
          body: invoice({ id: DRAFT_INVOICE_ID, status: "draft", number: "" }),
        };
      if (sub === "payments")
        return { status: parts[4] === "reverse" ? 200 : 201, body: payment({ ...body }) };
      if (sub === "documents") return { status: r.method === "POST" ? 201 : 204, body: undefined };
      if (sub === "issue")
        return {
          status: 200,
          body: { ...fake.invoiceDetail, status: "issued", number: "INV-2026-00002" },
        };
      if (sub === "void")
        return {
          status: 200,
          body: { ...fake.invoiceDetail, status: "void", void_reason: body.reason },
        };
    }
    if (area === "reports") {
      if (parts[1] === "export") return { status: 200, body: "Status,Count\n" };
      const found = fake.reports[parts[1] ?? ""];
      if (found) return { status: 200, body: found };
    }
    return previous?.(r);
  };
  return fake;
}
