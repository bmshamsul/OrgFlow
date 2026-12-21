/** Finance endpoints for the Android tests, layered on FakeServer through its ``override`` hook
 * (install after the administration handlers). */
import type { FakeServer, Recorded } from "./fakeServer";

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown };

export const FINANCE_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "approvals", features: [] },
  {
    key: "finance",
    features: [
      "finance.expenses",
      "finance.reimbursements",
      "finance.budgets",
      "finance.advances",
      "finance.reports",
    ],
  },
];

export const person = (id: string, name: string): Json => ({
  id,
  employee_code: id.toUpperCase(),
  full_name: name,
  department: { id: "d1", name: "Sales" },
  branch: null,
});

export const category = (extra: Json = {}): Json => ({
  id: "c1",
  name: "Travel",
  code: "TRAVEL",
  is_active: true,
  requires_receipt_above: "50.00",
  daily_limit: null,
  monthly_limit: null,
  in_use: false,
  ...extra,
});

export const claim = (extra: Json = {}): Json => ({
  id: "x1",
  number: "EXP-2026-00001",
  employee: person("e1", "Ana Silva"),
  title: "Client visit",
  notes: "",
  status: "submitted",
  total: "120.00",
  netted_amount: "0.00",
  due: "120.00",
  currency: "BDT",
  department: { id: "d1", name: "Sales" },
  branch: null,
  items: [
    {
      id: "i1",
      date: "2026-12-10",
      category: { id: "c1", name: "Travel", code: "TRAVEL" },
      description: "Taxi",
      amount: "120.00",
      budget_id: null,
      receipt_required: true,
      receipts: [{ id: "00000000-0000-4000-8000-000000000001", name: "taxi.pdf", size: 1200 }],
    },
  ],
  over_budget: false,
  submitted_at: "2026-12-10T08:00:00Z",
  approved_at: null,
  reimbursed_at: null,
  approval_request_id: "r1",
  resubmission_of: null,
  created_at: "2026-12-10T08:00:00Z",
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
      by_name: "Ana",
      at: "2026-12-10T08:00:00Z",
    },
  ],
  payment: null,
  ...extra,
});

export const budget = (extra: Json = {}): Json => ({
  id: "b1",
  name: "Sales 2026",
  department: { id: "d1", name: "Sales" },
  owner: null,
  currency: "BDT",
  start_date: "2026-01-01",
  end_date: "2026-12-31",
  status: "active",
  allocated: "1000.00",
  spent: "850.00",
  committed: "100.00",
  remaining: "150.00",
  percent: "85.0",
  state: "warning",
  lines: [
    {
      id: "l1",
      category_id: "c1",
      category_name: "Travel",
      allocated: "500.00",
      spent: "520.00",
      committed: "0.00",
      remaining: "-20.00",
      percent: "104.0",
      committed_percent: "104.0",
      state: "over",
    },
    {
      id: "l2",
      category_id: "c2",
      category_name: "Meals",
      allocated: "500.00",
      spent: "330.00",
      committed: "100.00",
      remaining: "170.00",
      percent: "66.0",
      committed_percent: "86.0",
      state: "ok",
    },
  ],
  created_at: "2026-01-01T00:00:00Z",
  revisions: [],
  ...extra,
});

export const advance = (extra: Json = {}): Json => ({
  id: "a1",
  number: "ADV-2026-00001",
  employee: person("e1", "Ana Silva"),
  purpose: "Trip to Chattogram",
  amount: "500.00",
  currency: "BDT",
  requested_on: "2026-12-10",
  expected_settlement_on: "2026-12-30",
  status: "requested",
  repaid: "0.00",
  outstanding: "500.00",
  overdue: false,
  paid_on: null,
  method: "",
  reference: "",
  approval_request_id: "r2",
  resubmission_of: null,
  created_at: "2026-12-10T08:00:00Z",
  can_cancel: true,
  can_resubmit: false,
  can_pay: false,
  can_repay: false,
  paid_by: null,
  repayments: [],
  history: [
    {
      from_status: "",
      to_status: "requested",
      note: "",
      by: "u1",
      by_name: "Ana",
      at: "2026-12-10T08:00:00Z",
    },
  ],
  ...extra,
});

export type FinanceFake = {
  categories: Json[];
  myClaims: Json[];
  teamClaims: Json[];
  claimDetail: Json;
  /** The next submit of a claim is refused with this body (then it works again). */
  submitRefusal: Json | null;
  payable: Json[];
  payments: Json[];
  budgets: Json[];
  budgetDetail: Json;
  myAdvances: Json[];
  teamAdvances: Json[];
  advanceDetail: Json;
  threshold: string | null;
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installFinance(server: FakeServer): FinanceFake {
  const fake: FinanceFake = {
    categories: [category(), category({ id: "c2", name: "Meals", code: "MEALS" })],
    myClaims: [],
    teamClaims: [],
    claimDetail: claim(),
    submitRefusal: null,
    payable: [],
    payments: [],
    budgets: [],
    budgetDetail: budget(),
    myAdvances: [],
    teamAdvances: [],
    advanceDetail: advance(),
    threshold: "20000.00",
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
        body: { id: "00000000-0000-4000-8000-0000000000f1", name: "taxi.pdf", size: 2048 },
      };
    const match = /^\/api\/v1\/finance\/(.*)$/.exec(path);
    if (!match) return previous?.(r);
    const url = match[1] ?? "";
    const parts = url.split("/").filter(Boolean);
    const area = parts[0];

    if (area === "categories") {
      if (r.method === "GET") return { status: 200, body: fake.categories };
      if (r.method === "POST") return { status: 201, body: category({ id: "c9", ...body }) };
      if (r.method === "PATCH") return { status: 200, body: category({ ...body }) };
      if (r.method === "DELETE") return { status: 204 };
    }
    if (area === "settings") {
      if (r.method === "GET")
        return { status: 200, body: { large_claim_threshold: fake.threshold } };
      return { status: 200, body: { large_claim_threshold: body.large_claim_threshold ?? null } };
    }
    if (area === "expenses") {
      if (parts[1] === "me") {
        if (r.method === "GET") {
          if (parts.length === 2) return { status: 200, body: page(fake.myClaims) };
          return { status: 200, body: fake.claimDetail };
        }
        if (r.method === "POST") {
          if (parts.length === 2)
            return {
              status: 201,
              body: claim({ id: "x9", status: body.submit ? "submitted" : "draft" }),
            };
          if (parts[3] === "resubmit")
            return { status: 201, body: claim({ id: "x8", status: "draft", can_edit: true }) };
          if (fake.submitRefusal) {
            const refusal = fake.submitRefusal;
            fake.submitRefusal = null;
            return { status: 400, body: refusal };
          }
          return { status: 200, body: { ...fake.claimDetail, status: "submitted" } };
        }
        if (r.method === "PATCH")
          return { status: 200, body: { ...fake.claimDetail, id: parts[2] } };
        if (r.method === "DELETE") return { status: 204 };
      }
      if (r.method === "GET") {
        if (parts.length === 1) return { status: 200, body: page(fake.teamClaims) };
        return { status: 200, body: fake.claimDetail };
      }
    }
    if (area === "reimbursements") {
      if (parts[1] === "payable") return { status: 200, body: page(fake.payable) };
      if (r.method === "GET") return { status: 200, body: page(fake.payments) };
      if (r.method === "POST")
        return {
          status: 201,
          body: {
            id: "p9",
            paid_on: "2026-12-12",
            method: body.method,
            total: "120.00",
            currency: "BDT",
            paid_by: { id: "u2", name: "Pat" },
            reference: "",
            note: "",
          },
        };
    }
    if (area === "budgets") {
      if (r.method === "GET") {
        if (parts.length === 1) return { status: 200, body: page(fake.budgets) };
        return { status: 200, body: fake.budgetDetail };
      }
      if (r.method === "POST") {
        if (parts.length === 1) return { status: 201, body: budget({ id: "b9", name: body.name }) };
        return { status: 201, body: fake.budgetDetail };
      }
      if (r.method === "PATCH" || r.method === "DELETE")
        return { status: 200, body: { ...fake.budgetDetail, ...(parts.length === 2 ? body : {}) } };
    }
    if (area === "advances") {
      if (parts[1] === "me") {
        if (r.method === "GET") {
          if (parts.length === 2) return { status: 200, body: page(fake.myAdvances) };
          return { status: 200, body: fake.advanceDetail };
        }
        if (r.method === "POST") {
          if (parts.length === 2) return { status: 201, body: advance({ id: "a9" }) };
          if (parts[3] === "resubmit") return { status: 201, body: advance({ id: "a8" }) };
          return { status: 200, body: { ...fake.advanceDetail, status: "cancelled" } };
        }
      }
      if (r.method === "GET") {
        if (parts.length === 1) return { status: 200, body: page(fake.teamAdvances) };
        return { status: 200, body: fake.advanceDetail };
      }
      if (r.method === "POST")
        return { status: parts[2] === "repayments" ? 201 : 200, body: fake.advanceDetail };
    }
    if (area === "reports") {
      if (parts[1] === "export") return { status: 200, body: "Category,Items\n" };
      if (parts[1] === "expenses")
        return {
          status: 200,
          body: {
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
                amount: "300.00",
                over_budget_claims: 1,
              },
            ],
            total_items: 3,
            total_claims: 2,
            total_amount: "300.00",
          },
        };
      if (parts[1] === "unpaid")
        return {
          status: 200,
          body: page([
            {
              id: "x2",
              number: "EXP-2026-00002",
              employee_id: "e1",
              employee_code: "E1",
              employee_name: "Ana Silva",
              title: "Hotel",
              total: "200.00",
              netted_amount: "0.00",
              due: "200.00",
              currency: "BDT",
              approved_at: "2026-12-01T00:00:00Z",
              days_waiting: 11,
              over_budget: false,
            },
          ]),
        };
      if (parts[1] === "budgets")
        return {
          status: 200,
          body: {
            budgets: [{ ...budget(), department_id: "d1", department_name: "Sales" }],
            departments: [
              {
                department_id: "d1",
                department_name: "Sales",
                allocated: "1000.00",
                spent: "850.00",
                committed: "100.00",
                remaining: "150.00",
                percent: "85.0",
                state: "warning",
              },
            ],
          },
        };
      if (parts[1] === "advances")
        return {
          status: 200,
          body: page([
            {
              id: "a1",
              number: "ADV-2026-00001",
              employee_id: "e1",
              employee_code: "E1",
              employee_name: "Ana Silva",
              purpose: "Trip",
              amount: "500.00",
              repaid: "100.00",
              outstanding: "400.00",
              currency: "BDT",
              paid_on: "2026-12-01",
              expected_settlement_on: "2026-12-05",
              days_overdue: 7,
              status: "partly_repaid",
            },
          ]),
        };
    }
    return previous?.(r);
  };
  return fake;
}
