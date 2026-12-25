/** Payroll endpoints for the Android tests, layered on FakeServer through its ``override`` hook
 * (install after the administration handlers). Assertions read ``fake.calls``. */
import type { FakeServer, Recorded } from "./fakeServer";

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown };

const failure = (status: number, code: string, message: string, details: Json[] = []): Reply => ({
  status,
  body: { error: { code, message, details, request_id: "r" } },
});

export const PAY_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  {
    key: "payroll",
    features: [
      "payroll.structures",
      "payroll.runs",
      "payroll.payslips",
      "payroll.imports",
      "payroll.reports",
    ],
  },
];

export const PAYSLIP_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000b1";
export const RUN_ID = "run-2026-11";

const person = (id: string, code: string, name: string): Json => ({
  id,
  employee_code: code,
  full_name: name,
  job_title: "Analyst",
  department: { id: "d1", name: "Finance" },
  branch: null,
});

export const item = (code: string, name: string, kind: string, amount: string): Json => ({
  code,
  name,
  kind,
  amount,
  basis: "",
});

export const payslip = (month: string, extra: Json = {}): Json => ({
  id: PAYSLIP_ID,
  month,
  currency: "BDT",
  employee: person("e1", "E00001", "Ana Silva"),
  gross: "56500.00",
  deductions: "5000.00",
  net: "51500.00",
  published_at: "2026-12-01T09:00:00Z",
  file_id: "0194c4a2-8b1e-7f00-8a3c-0000000000f1",
  days: { calendar: 30, employed: 30, working: 22, payable: 22, unpaid: 0, absent: 0 },
  items: [
    item("BASIC", "Basic salary", "earning", "45000.00"),
    item("HRENT", "House rent", "earning", "11500.00"),
    item("PF", "Provident fund", "deduction", "5000.00"),
  ],
  ...extra,
});

export const run = (extra: Json = {}): Json => ({
  id: RUN_ID,
  month: "2026-11",
  status: "calculated",
  stale: false,
  currency: "BDT",
  employee_count: 2,
  totals: { gross: "100000.00", deductions: "9000.00", net: "91000.00" },
  calculated_at: "2026-12-02T08:00:00Z",
  finalized_at: null,
  calculation_error: "",
  warnings: [],
  skipped: [],
  modules_used: [],
  payslips: { total: 0, published: 0, pending: 0 },
  can: { calculate: true, finalize: true, publish: false, discard: true },
  ...extra,
});

export const line = (id: string, code: string, name: string, extra: Json = {}): Json => ({
  id,
  employee: person(`emp-${code}`, code, name),
  gross: "56500.00",
  deductions: "5000.00",
  net: "51500.00",
  days: { calendar: 30, employed: 30, working: 22, payable: 22, unpaid: 0, absent: 0 },
  overtime_hours: "0.00",
  inputs: {},
  warnings: [],
  items: [
    item("BASIC", "Basic salary", "earning", "45000.00"),
    item("HRENT", "House rent", "earning", "11500.00"),
    item("PF", "Provident fund", "deduction", "5000.00"),
  ],
  ...extra,
});

export const component = (id: string, code: string, extra: Json = {}): Json => ({
  id,
  code,
  name: code === "HRENT" ? "House rent" : code,
  kind: "earning",
  calculation: code === "HRENT" ? "percent_of_basic" : "fixed",
  default_amount: code === "HRENT" ? null : "1500.00",
  default_percent: code === "HRENT" ? "50.00" : null,
  taxable: false,
  is_active: true,
  order: 10,
  ...extra,
});

export const inputRow = (code: string, name: string, extra: Json = {}): Json => ({
  employee: person(`emp-${code}`, code, name),
  by_source: { manual: { present_days: "20.00" }, attendance: { present_days: "18.00" } },
  values: { present_days: "20.00", absent_days: null },
  sources: { present_days: "manual" },
  overrides: [],
  ...extra,
});

export const salaryChange = (id: string, extra: Json = {}): Json => ({
  id,
  employee: { id: "e5", employee_code: "E00005", full_name: "Nadia Islam" },
  status: "pending",
  effective_from: "2026-12-01",
  reason: "Annual review",
  requested_by: { id: "u2", name: "Mina Hr" },
  requested_at: "2026-11-20T08:00:00Z",
  decided_by: null,
  decided_at: null,
  decision_note: "",
  current: { structure: { id: "st1", name: "Staff" }, basic: "50000.00" },
  proposed: {
    structure: { id: "st1", name: "Staff" },
    basic: "55000.00",
    effective_from: "2026-12-01",
    overrides: [],
  },
  can: { approve: true, reject: true, cancel: false },
  ...extra,
});

export const salary = (id: string, extra: Json = {}): Json => ({
  id,
  employee_id: "e5",
  structure: { id: "st1", name: "Standard" },
  basic: "45000.00",
  effective_from: "2026-01-01",
  effective_to: null,
  overrides: [],
  ...extra,
});

export type PayrollFake = {
  myPayslips: Json[];
  runs: Json[];
  runDetail: Json;
  lines: Json[];
  adjustments: Json[];
  inputs: Json[];
  /** Status of the month the inputs belong to. */
  period: string;
  salaryHistory: Json[];
  salaryChanges: Json[];
  components: Json[];
  paySettings: Json;
  attendanceEffects: Json;
  statutory: Json;
  taxYears: Json[];
  bonusTypes: Json[];
  structures: Json[];
  imports: Json[];
  employeePayslips: Json[];
  /** The signed-in person's own payment method (numbers masked by the server). */
  myMethod: Json;
  /** Payment files made from the run. */
  paymentFiles: Json[];
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installPayroll(server: FakeServer): PayrollFake {
  const fake: PayrollFake = {
    myPayslips: [],
    runs: [],
    runDetail: run(),
    lines: [],
    adjustments: [],
    inputs: [],
    period: "open",
    salaryHistory: [],
    salaryChanges: [],
    components: [],
    attendanceEffects: {
      day: { basis: "basic", divisor: "fixed", fixed_days: 26 },
      late: {
        method: "every_n",
        leave_type_id: null,
        free: 0,
        every_n: 3,
        leftover: "carry",
        amount: "0.00",
      },
      half_day: { enabled: true },
      absence: { enabled: false },
      pf_after_deductions: true,
      gratuity_reduces: false,
      from_leave: { built: true, available: false, leave_types: [], reason: "Needs Leave" },
    },
    paySettings: {
      overtime_method: "basic_ratio",
      overtime_hours_per_month: 208,
      overtime_multiplier: "2.00",
      overtime_rate: "0.00",
      positions: [
        {
          id: "r1",
          job_title: "Service Engineer",
          rate: "200.00",
          multiplier: null,
          is_active: true,
        },
        { id: "r2", job_title: "Accountant", rate: null, multiplier: "3.00", is_active: true },
      ],
    },
    statutory: {
      tax_enabled: true,
      pf: {
        enabled: true,
        employee: { mode: "percent", value: "10.00" },
        company: { mode: "fixed", value: "2500.00" },
        eligible_months: 12,
        vesting: [{ years: 3, percent: "50.00" }],
      },
      gratuity: { enabled: false, months_per_year: "1.00", min_years: 5 },
    },
    taxYears: [
      {
        id: "ty1",
        label: "2026-27",
        start_date: "2026-07-01",
        end_date: "2027-06-30",
        is_active: true,
        slabs: [
          { up_to: "350000.00", rate: "0.00" },
          { up_to: null, rate: "6.00" },
        ],
      },
    ],
    bonusTypes: [
      {
        id: "b1",
        name: "Eid-ul-Fitr bonus",
        calculation: "percent_of_basic",
        value: "100.00",
        eligible_after_months: 3,
        is_active: false,
      },
    ],
    structures: [],
    imports: [],
    employeePayslips: [],
    myMethod: { employee: {}, current: null, history: [], pending: null, can_see_full: false },
    paymentFiles: [],
    fail: new Map(),
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({ count: rows.length, page: 1, page_size: 25, results: rows });
  const previous = server.override;
  let counter = 0;

  server.override = (r) => {
    const key = `${r.method} ${r.path.split("?")[0]}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const path = r.path.split("?")[0] ?? "";
    const query = new URLSearchParams(r.path.split("?")[1]);
    const body = (r.body ?? {}) as Json;
    const url = /^\/api\/v1\/payroll\/(.*)$/.exec(path)?.[1];
    if (url === undefined) return previous?.(r);
    const parts = url.split("/");

    if (r.method === "GET") {
      if (url === "me/payslips") return { status: 200, body: page(fake.myPayslips) };
      if (url === "me/payment-method") return { status: 200, body: fake.myMethod };
      if (parts[0] === "runs" && parts[2] === "payment-files" && parts[4] === "download")
        return { status: 200, body: "Wallet number,Amount\r\n01700000001,100.00\r\n" };
      if (parts[0] === "runs" && parts[2] === "payment-files")
        return { status: 200, body: fake.paymentFiles };
      if (parts[0] === "employees" && parts[2] === "payslips")
        return { status: 200, body: page(fake.employeePayslips) };
      if (parts[0] === "employees" && parts[2] === "salary")
        return { status: 200, body: fake.salaryHistory };
      if (url === "salary-changes") return { status: 200, body: page(fake.salaryChanges) };
      if (parts[0] === "payslips" && parts[2] === "download")
        return { status: 200, body: "%PDF-1.4" };
      if (parts[0] === "payslips") {
        const found = [...fake.myPayslips, ...fake.employeePayslips].find((p) => p.id === parts[1]);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (url === "runs") return { status: 200, body: page(fake.runs) };
      if (parts[0] === "runs" && parts[2] === "lines" && parts[3]) {
        const found = fake.lines.find((l) => l.id === parts[3]);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (parts[0] === "runs" && parts[2] === "lines") {
        const q = (query.get("q") ?? "").toLowerCase();
        const only = query.get("warnings") === "true";
        const rows = fake.lines.filter((l) => {
          const e = l.employee as Json;
          const hit = !q || String(e.full_name).toLowerCase().includes(q);
          return hit && (!only || (l.warnings as unknown[]).length > 0);
        });
        return { status: 200, body: page(rows) };
      }
      if (parts[0] === "runs" && parts[2] === "adjustments")
        return { status: 200, body: fake.adjustments };
      if (parts[0] === "runs" && parts.length === 2) return { status: 200, body: fake.runDetail };
      if (parts[0] === "periods" && parts[2] === "inputs")
        return {
          status: 200,
          body: { ...page(fake.inputs), period: { month: parts[1], status: fake.period } },
        };
      if (url === "settings/attendance-effects")
        return { status: 200, body: fake.attendanceEffects };
      if (url === "settings/statutory") return { status: 200, body: fake.statutory };
      if (url === "tax-years") return { status: 200, body: fake.taxYears };
      if (url === "bonus-types") return { status: 200, body: fake.bonusTypes };
      if (url === "settings") return { status: 200, body: fake.paySettings };
      if (url === "components") return { status: 200, body: fake.components };
      if (parts[0] === "components") {
        const found = fake.components.find((c) => c.id === parts[1]);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (url === "structures") return { status: 200, body: fake.structures };
      if (parts[0] === "structures") {
        const found = fake.structures.find((c) => c.id === parts[1]);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (url === "imports") return { status: 200, body: page(fake.imports) };
    }

    if (r.method === "POST") {
      if (url === "runs") {
        const created = run({
          id: "run-new",
          month: `${body.year}-${String(body.month).padStart(2, "0")}`,
          status: "draft",
          calculated_at: null,
          can: { calculate: true, finalize: false, publish: false, discard: true },
        });
        fake.runDetail = created;
        return { status: 201, body: created };
      }
      if (parts[0] === "runs" && parts[2] === "calculate") {
        fake.runDetail = run({ ...fake.runDetail, status: "calculated" });
        return { status: 200, body: fake.runDetail };
      }
      if (parts[0] === "runs" && parts[2] === "finalize") {
        fake.runDetail = run({
          status: "finalized",
          finalized_at: "2026-12-16T08:00:00Z",
          payslips: { total: 2, published: 0, pending: 2 },
          can: { calculate: false, finalize: false, publish: true, discard: false },
        });
        return { status: 200, body: fake.runDetail };
      }
      if (parts[0] === "runs" && parts[2] === "publish")
        return { status: 202, body: fake.runDetail };
      if (parts[0] === "employees" && parts[2] === "salary") {
        counter += 1;
        return {
          status: 202,
          body: salaryChange(`change-${counter}`, { reason: body.reason }),
        };
      }
      if (parts[0] === "salary-changes") {
        const status = { approve: "approved", reject: "rejected", cancel: "cancelled" }[
          parts[2] ?? ""
        ];
        return { status: 200, body: salaryChange(String(parts[1]), { status }) };
      }
      if (url === "components") {
        counter += 1;
        return { status: 201, body: component(`c-${counter}`, String(body.code)) };
      }
      if (url === "structures") {
        counter += 1;
        return { status: 201, body: { id: `s-${counter}`, ...body } };
      }
    }

    if (r.method === "PUT" && parts[0] === "periods") return { status: 200, body: { changed: 1 } };
    if (r.method === "PATCH" && (parts[0] === "components" || parts[0] === "structures"))
      return { status: 200, body: { id: parts[1], ...body } };
    if (r.method === "DELETE" && parts[0] === "runs") return { status: 204 };
    if (r.method === "DELETE" && (parts[0] === "components" || parts[0] === "structures"))
      return { status: 204 };
    return previous?.(r);
  };
  return fake;
}
