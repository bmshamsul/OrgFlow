/** What the signed-in user may see and do in Finance (usability only: the server enforces every
 * call). A part shows only when the module is on, its feature is on and the permission is held.
 * A person with a linked employee and the create permission sees their own claims and advances. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type FinanceAccess = {
  /** My expense claims (finance.expense.create, a linked employee). */
  myClaims: boolean;
  /** Claims of the people in scope. */
  teamClaims: boolean;
  /** Approved claims waiting to be paid, and payments made. */
  pay: boolean;
  /** Expense categories and the large-claim amount. */
  categories: boolean;
  budgetsView: boolean;
  budgetsManage: boolean;
  myAdvances: boolean;
  teamAdvances: boolean;
  /** Pay an advance, record repayments, settle against a claim. */
  manageAdvances: boolean;
  reports: boolean;
  /** Anything under Finance on the Me tab. */
  any: boolean;
  /** Anything beyond the person's own claims and advances. */
  officer: boolean;
};

export function financeAccess(me: Me | null): FinanceAccess {
  const module = Boolean(me?.modules.some((m) => m.key === "finance"));
  const expenses = module && featureOn(me, "finance.expenses");
  const a = {
    myClaims: expenses && can(me, "finance.expense.create") && Boolean(me?.employee),
    teamClaims: expenses && can(me, "finance.expense.view"),
    pay:
      module && featureOn(me, "finance.reimbursements") && can(me, "finance.reimbursement.manage"),
    categories: expenses && can(me, "finance.category.manage"),
    budgetsView: module && featureOn(me, "finance.budgets") && can(me, "finance.budget.view"),
    budgetsManage: module && featureOn(me, "finance.budgets") && can(me, "finance.budget.manage"),
    myAdvances:
      module &&
      featureOn(me, "finance.advances") &&
      can(me, "finance.advance.create") &&
      Boolean(me?.employee),
    teamAdvances: module && featureOn(me, "finance.advances") && can(me, "finance.advance.view"),
    manageAdvances:
      module && featureOn(me, "finance.advances") && can(me, "finance.advance.manage"),
    reports: module && featureOn(me, "finance.reports") && can(me, "finance.report.view"),
  };
  const officer =
    a.teamClaims ||
    a.pay ||
    a.categories ||
    a.budgetsView ||
    a.teamAdvances ||
    a.manageAdvances ||
    a.reports;
  return { ...a, officer, any: a.myClaims || a.myAdvances || officer };
}
