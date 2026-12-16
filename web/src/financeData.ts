/** Shapes, loaders and small helpers shared by the Finance screens (expense claims, reimbursements,
 * budgets, advances, reports). The API types most nested objects as free-form maps; these are the
 * shapes it sends. Visibility helpers here are usability only; the server enforces everything. */
import { financeCategoriesList } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";

import { call } from "./api";
import type { StoredFile } from "./hrData";
import { formatMoney, useCurrency } from "./payrollData";
import { useSession } from "./session";
import { isOn } from "./workData";

export type { StoredFile };
export { as, type Page } from "./workData";

export const METHODS = ["cash", "bank", "mobile"] as const;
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
export const BUDGET_STATUSES = ["draft", "active", "closed"] as const;

export type Attachment = { id: string; name: string; size: number };
export type Ref = { id: string; name: string };
export type EmployeeBrief = {
  id: string;
  employee_code: string;
  full_name: string;
  department: Ref | null;
  branch: Ref | null;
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

export type ClaimItem = {
  id: string;
  date: string;
  category: { id: string; name: string; code: string };
  description: string;
  amount: string;
  budget_id: string | null;
  receipt_required: boolean;
  receipts: Attachment[];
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

export type HistoryRow = {
  from_status: string;
  to_status: string;
  note: string;
  by: string | null;
  by_name: string;
  at: string;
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
  partial?: boolean;
  lines?: {
    claim_id: string;
    number: string;
    title: string;
    employee_name: string;
    amount: string;
  }[];
};

export type Claim = {
  id: string;
  number: string;
  employee: EmployeeBrief;
  title: string;
  notes: string;
  status: string;
  total: string;
  netted_amount: string;
  due: string;
  currency: string;
  department: Ref | null;
  branch: Ref | null;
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
  state: string;
};

export type Budget = {
  id: string;
  name: string;
  department: Ref;
  owner: { id: string; full_name: string; employee_code: string } | null;
  currency: string;
  start_date: string;
  end_date: string;
  status: string;
  allocated: string;
  spent: string;
  committed: string;
  remaining: string;
  percent: string | null;
  state: string;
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

export type Advance = {
  id: string;
  number: string;
  employee: EmployeeBrief;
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
  repayments?: {
    id: string;
    date: string;
    amount: string;
    method: string;
    note: string;
    claim_id: string | null;
    claim_number: string;
    recorded_by_name: string;
  }[];
  history?: HistoryRow[];
};

// --- reports -------------------------------------------------------------------------------------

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
  budgets: (Omit<Budget, "department" | "owner" | "created_at"> & {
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

// --- visibility ----------------------------------------------------------------------------------

export function useFinanceOn(feature?: string): boolean {
  const { me } = useSession();
  return isOn(me, "finance", feature);
}

/** Money with the record's currency, else the organization's. */
export function useMoney(): (
  amount: string | number | null | undefined,
  currency?: string,
) => string {
  const own = useCurrency();
  return (amount, currency) => formatMoney(amount, currency || own);
}

export function useCategories(enabled = true, includeInactive = false) {
  return useQuery({
    enabled,
    queryKey: ["finance", "categories", { includeInactive }],
    queryFn: () =>
      call(
        financeCategoriesList({ query: { include_inactive: includeInactive || undefined } }),
      ).then((r) => r as unknown as Category[]),
  });
}

/** The percent of an amount, clamped to 0..100 for a bar (the number itself is shown beside it). */
export function barWidth(part: string | number | null | undefined, whole: string | number): number {
  const total = Number(whole);
  if (!total || !Number.isFinite(total)) return 0;
  return Math.max(0, Math.min(100, (Number(part ?? 0) / total) * 100));
}

/** Today (YYYY-MM-DD) in the organization's time zone, not the browser's. */
export function todayIn(zone?: string, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zone || undefined,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function useToday(): string {
  const { me } = useSession();
  return todayIn(me?.organization?.timezone);
}
