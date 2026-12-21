/** The Finance calls, each reply given the shape the server really sends. */
import {
  financeAdvancesGet,
  financeAdvancesList,
  financeAdvancesMyGet,
  financeAdvancesMyList,
  financeBudgetsGet,
  financeBudgetsList,
  financeCategoriesList,
  financeExpensesGet,
  financeExpensesList,
  financeExpensesMyGet,
  financeExpensesMyList,
  financeReimbursementsList,
  financeReimbursementsPayable,
  financeReportAdvances,
  financeReportBudgets,
  financeReportExpenses,
  financeReportUnpaid,
  financeSettingsGet,
} from "@orgflow/api-client";

import { call, type Outcome } from "../admin/api";
import type {
  Advance,
  Budget,
  BudgetReport,
  Category,
  Claim,
  ExpenseReport,
  OutstandingRow,
  Page,
  Payment,
  UnpaidRow,
} from "./model";

type Settled<T> = { data?: T; error?: unknown; response?: Response };

/** Runs a generated-client call and gives its reply the shape ``T``. */
export function fcall<T>(request: Promise<unknown>): Promise<Outcome<T>> {
  return call<T>(request as Promise<Settled<T>>);
}

export const PAGE_SIZE = 25;

const status = (value: string) => (value ? { status: value } : {});

export const loadMyClaims = (page: number, value: string) =>
  fcall<Page<Claim>>(
    financeExpensesMyList({ query: { page, page_size: PAGE_SIZE, ...status(value) } }),
  );

export const loadTeamClaims = (page: number, value: string, q: string) =>
  fcall<Page<Claim>>(
    financeExpensesList({
      query: { page, page_size: PAGE_SIZE, ...status(value), ...(q ? { q } : {}) },
    }),
  );

export const loadMyClaim = (id: string) =>
  fcall<Claim>(financeExpensesMyGet({ path: { claim_id: id } }));

export const loadClaim = (id: string) =>
  fcall<Claim>(financeExpensesGet({ path: { claim_id: id } }));

export const loadPayable = (page: number, q: string) =>
  fcall<Page<Claim>>(
    financeReimbursementsPayable({ query: { page, page_size: PAGE_SIZE, ...(q ? { q } : {}) } }),
  );

export const loadPayableOf = (employeeId: string) =>
  fcall<Page<Claim>>(
    financeReimbursementsPayable({ query: { employee: employeeId, page: 1, page_size: 50 } }),
  );

export const loadPayments = (page: number) =>
  fcall<Page<Payment>>(financeReimbursementsList({ query: { page, page_size: PAGE_SIZE } }));

export const loadCategories = (includeInactive = false) =>
  fcall<Category[]>(
    financeCategoriesList({ query: includeInactive ? { include_inactive: true } : {} }),
  );

export const loadSettings = () =>
  fcall<{ large_claim_threshold: string | null }>(financeSettingsGet({}));

export const loadBudgets = (page: number, value: string) =>
  fcall<Page<Budget>>(
    financeBudgetsList({ query: { page, page_size: PAGE_SIZE, ...status(value) } }),
  );

export const loadBudget = (id: string) =>
  fcall<Budget>(financeBudgetsGet({ path: { budget_id: id } }));

export const loadMyAdvances = (page: number, value: string) =>
  fcall<Page<Advance>>(
    financeAdvancesMyList({ query: { page, page_size: PAGE_SIZE, ...status(value) } }),
  );

export const loadTeamAdvances = (page: number, value: string, overdue: boolean) =>
  fcall<Page<Advance>>(
    financeAdvancesList({
      query: {
        page,
        page_size: PAGE_SIZE,
        ...status(value),
        ...(overdue ? { overdue: true } : {}),
      },
    }),
  );

export const loadMyAdvance = (id: string) =>
  fcall<Advance>(financeAdvancesMyGet({ path: { advance_id: id } }));

export const loadAdvance = (id: string) =>
  fcall<Advance>(financeAdvancesGet({ path: { advance_id: id } }));

export const loadExpenseReport = (group: string, from: string, to: string, basis: string) =>
  fcall<ExpenseReport>(financeReportExpenses({ query: { group, from, to, basis } }));

export const loadUnpaidReport = (page: number) =>
  fcall<Page<UnpaidRow>>(financeReportUnpaid({ query: { page, page_size: PAGE_SIZE } }));

export const loadBudgetReport = () => fcall<BudgetReport>(financeReportBudgets({}));

export const loadAdvanceReport = (page: number) =>
  fcall<Page<OutstandingRow>>(financeReportAdvances({ query: { page, page_size: PAGE_SIZE } }));
