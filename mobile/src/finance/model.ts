/** Shapes of the Finance replies (the generated client types most of them as open records) and
 * the small pure helpers the screens share. Amounts arrive as decimal strings. */
export type Page<T> = { count: number; page: number; page_size: number; results: T[] };

export type Named = { id: string; name: string };

export type EmployeeRef = {
  id: string;
  employee_code: string;
  full_name: string;
  department: Named | null;
  branch: Named | null;
};

export type Category = {
  id: string;
  name: string;
  code: string;
  is_active: boolean;
  requires_receipt_above: string | null;
  daily_limit: string | null;
  monthly_limit: string | null;
  in_use: boolean;
};

export type Receipt = { id: string; name: string; size: number };

export type ClaimItem = {
  id: string;
  date: string;
  category: { id: string; name: string; code: string };
  description: string;
  amount: string;
  budget_id: string | null;
  receipt_required: boolean;
  receipts: Receipt[];
};

export type HistoryRow = {
  from_status: string;
  to_status: string;
  note: string;
  by: string | null;
  by_name: string;
  at: string;
};

export type BudgetWarning = {
  budget_id: string;
  budget_name: string;
  category_id: string | null;
  category_name: string | null;
  allocated: string;
  projected: string;
  over_by: string;
};

export type LimitWarning = {
  kind: "daily" | "monthly";
  category_id: string;
  category_name: string;
  period: string;
  limit: string;
  total: string;
};

export type PaymentSummary = {
  id: string;
  paid_on: string;
  method: string;
  reference: string;
  note: string;
  total: string;
  currency: string;
  paid_by: { id: string; name: string };
};

export type Claim = {
  id: string;
  number: string;
  employee: EmployeeRef;
  title: string;
  notes: string;
  status: string;
  total: string;
  netted_amount: string;
  due: string;
  currency: string;
  department: Named | null;
  branch: Named | null;
  items: ClaimItem[];
  over_budget: boolean;
  submitted_at: string | null;
  approved_at: string | null;
  reimbursed_at: string | null;
  approval_request_id: string | null;
  resubmission_of: string | null;
  created_at: string;
  can_edit: boolean;
  can_cancel: boolean;
  can_resubmit: boolean;
  can_pay: boolean;
  budget_warnings?: BudgetWarning[];
  limit_warnings?: LimitWarning[];
  history?: HistoryRow[];
  payment?: PaymentSummary | null;
};

export type Payment = PaymentSummary & {
  partial?: boolean;
  lines?: {
    claim_id: string;
    number: string;
    title: string;
    employee_name: string;
    amount: string;
  }[];
};

export type BudgetLine = {
  id: string;
  category_id: string | null;
  category_name: string | null;
  allocated: string;
  spent: string;
  committed: string;
  remaining: string;
  percent: string | null;
  committed_percent: string | null;
  state: "ok" | "warning" | "over";
};

export type Budget = {
  id: string;
  name: string;
  department: Named;
  owner: { id: string; full_name: string; employee_code: string } | null;
  currency: string;
  start_date: string;
  end_date: string;
  status: "draft" | "active" | "closed";
  allocated: string;
  spent: string;
  committed: string;
  remaining: string;
  percent: string | null;
  state: "ok" | "warning" | "over";
  lines: BudgetLine[];
  created_at: string;
  revisions?: {
    id: string;
    category_id: string | null;
    category_name: string | null;
    previous_amount: string | null;
    new_amount: string | null;
    reason: string;
    by_name: string;
    at: string;
  }[];
};

export type Repayment = {
  id: string;
  date: string;
  amount: string;
  method: string;
  note: string;
  claim_id: string | null;
  claim_number: string;
  recorded_by_name: string;
};

export type Advance = {
  id: string;
  number: string;
  employee: EmployeeRef;
  purpose: string;
  amount: string;
  currency: string;
  requested_on: string;
  expected_settlement_on: string;
  status: string;
  repaid: string;
  outstanding: string;
  overdue: boolean;
  paid_on: string | null;
  method: string;
  reference: string;
  approval_request_id: string | null;
  resubmission_of: string | null;
  created_at: string;
  can_cancel: boolean;
  can_resubmit: boolean;
  can_pay: boolean;
  can_repay: boolean;
  paid_by?: { id: string; name: string } | null;
  repayments?: Repayment[];
  history?: HistoryRow[];
};

export type ExpenseReport = {
  from: string;
  to: string;
  group: string;
  basis: string;
  rows: {
    key: string;
    label: string;
    items: number;
    claims: number;
    amount: string;
    over_budget_claims: number;
  }[];
  total_items: number;
  total_claims: number;
  total_amount: string;
};

export type UnpaidRow = {
  id: string;
  number: string;
  employee_name: string;
  employee_code: string;
  title: string;
  total: string;
  netted_amount: string;
  due: string;
  currency: string;
  approved_at: string | null;
  days_waiting: number;
  over_budget: boolean;
};

export type BudgetReport = {
  budgets: (Omit<Budget, "department" | "owner" | "created_at" | "revisions"> & {
    department_id: string;
    department_name: string;
  })[];
  departments: {
    department_id: string;
    department_name: string;
    allocated: string;
    spent: string;
    committed: string;
    remaining: string;
    percent: string | null;
    state: string;
  }[];
};

export type OutstandingRow = {
  id: string;
  number: string;
  employee_name: string;
  employee_code: string;
  purpose: string;
  amount: string;
  repaid: string;
  outstanding: string;
  currency: string;
  paid_on: string | null;
  expected_settlement_on: string;
  days_overdue: number;
  status: string;
};

export const CLAIM_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "rejected",
  "cancelled",
  "reimbursed",
] as const;

export const ADVANCE_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "paid",
  "partly_repaid",
  "settled",
  "cancelled",
] as const;

export const METHODS = ["cash", "bank", "mobile"] as const;

export const REPORT_KINDS = ["expenses", "unpaid", "budgets", "advances"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const EXPENSE_GROUPS = ["category", "department", "branch", "employee", "month"] as const;

/** Largest number of items a claim may hold (the server's limit). */
export const MAX_ITEMS = 50;

export const money = (amount: string | null | undefined, currency: string): string =>
  amount === null || amount === undefined || amount === ""
    ? ""
    : `${currency ? `${currency} ` : ""}${Number(amount).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A decimal string as a number (``null`` and empty give 0). */
export const num = (value: string | null | undefined): number => {
  const n = Number(value ?? "");
  return Number.isFinite(n) ? n : 0;
};

/** Valid money text: digits with at most two decimals (what the server accepts). */
export const isAmount = (value: string): boolean => /^\d{1,10}(\.\d{1,2})?$/.test(value.trim());

/** The bar fill of a utilization (0 to 100), whatever the percent says. */
export const barFill = (percent: string | null, allocated: string, spent: string): number => {
  if (percent !== null) return Math.max(0, Math.min(100, num(percent)));
  return num(allocated) === 0 && num(spent) > 0 ? 100 : 0;
};

/** A claim item while it is edited on the phone. ``receipt`` is a file uploaded now; ``kept``
 * are receipts already on a saved item; ``dropped`` says the saved receipt is removed. */
export type ItemDraft = {
  key: string;
  id: string | null;
  date: string;
  categoryId: string;
  description: string;
  amount: string;
  budgetId: string | null;
  receipt: Receipt | null;
  kept: Receipt[];
  dropped: boolean;
};

export const blankItem = (key: string, date: string): ItemDraft => ({
  key,
  id: null,
  date,
  categoryId: "",
  description: "",
  amount: "",
  budgetId: null,
  receipt: null,
  kept: [],
  dropped: false,
});

export const itemFrom = (item: ClaimItem): ItemDraft => ({
  key: item.id,
  id: item.id,
  date: item.date,
  categoryId: item.category.id,
  description: item.description,
  amount: item.amount,
  budgetId: item.budget_id,
  receipt: null,
  kept: item.receipts,
  dropped: false,
});

/** One item as the server takes it: a saved item keeps its receipt unless it was changed. */
export function itemPayload(item: ItemDraft): Record<string, unknown> {
  const body: Record<string, unknown> = {
    date: item.date,
    category_id: item.categoryId,
    description: item.description.trim(),
    amount: item.amount.trim(),
  };
  if (item.id) body.id = item.id;
  if (item.budgetId) body.budget_id = item.budgetId;
  if (item.receipt) body.receipt_file_id = item.receipt.id;
  else if (item.dropped) body.receipt_file_id = null;
  return body;
}

export const itemsTotal = (items: ItemDraft[]): number =>
  items.reduce((sum, i) => sum + (isAmount(i.amount) ? num(i.amount) : 0), 0);

/** Does the chosen category want a receipt for this amount (and has none been given)? */
export function needsReceipt(category: Category | undefined, item: ItemDraft): boolean {
  if (!category || category.requires_receipt_above === null) return false;
  if (!isAmount(item.amount) || num(item.amount) <= num(category.requires_receipt_above))
    return false;
  const has = item.receipt !== null || (item.kept.length > 0 && !item.dropped);
  return !has;
}
