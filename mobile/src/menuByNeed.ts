/**
 * Menus by need (PO plan, 2026-12-19): a person whose rights stop at their own record gets a short
 * Me tab and no People or Organization tab. These helpers only narrow what the screens offer; the
 * server still decides what any call may do, and a direct link keeps working when it allows it.
 */
import type { Me } from "@orgflow/api-client";

import { reachBeyondOwn } from "./admin/permissions";
import type { AttendanceAccess, LeaveAccess } from "./features";
import type { FinanceAccess } from "./finance/access";
import type { HrAccess } from "./hr/access";
import type { PayrollAccess } from "./payroll/access";
import type { SalesAccess } from "./sales/access";
import type { WorkAccess } from "./work/access";

/** True for someone who sees only their own things (the short menu). */
export const shortMenu = (me: Me | null): boolean => !reachBeyondOwn(me);

export function narrowLeave(a: LeaveAccess, short: boolean): LeaveAccess {
  if (!short) return a;
  return { ...a, team: false, manageTypes: false, report: false, any: a.mine || a.balances };
}

export function narrowAttendance(a: AttendanceAccess, short: boolean): AttendanceAccess {
  if (!short) return a;
  return {
    ...a,
    team: false,
    teamCorrections: false,
    shifts: false,
    settings: false,
    report: false,
    any: a.mine,
  };
}

export function narrowPayroll(a: PayrollAccess, short: boolean): PayrollAccess {
  if (!short) return a;
  return {
    ...a,
    runs: false,
    inputs: false,
    viewSetup: false,
    imports: false,
    officer: false,
    any: a.mine,
  };
}

export function narrowWork(a: WorkAccess, short: boolean): WorkAccess {
  if (!short) return a;
  const n = {
    ...a,
    reqTeam: false,
    reqReport: false,
    reqTypes: false,
    tasksTeam: false,
    tasksReport: false,
    projectsReport: false,
    formsRead: false,
    formsManage: false,
    admin: false,
  };
  return { ...n, any: n.reqMine || n.tasksMine || n.projects || n.formsFill };
}

export function narrowFinance(a: FinanceAccess, short: boolean): FinanceAccess {
  if (!short) return a;
  return {
    ...a,
    teamClaims: false,
    pay: false,
    categories: false,
    budgetsView: false,
    teamAdvances: false,
    reports: false,
    officer: false,
    any: a.myClaims || a.myAdvances,
  };
}

export function narrowSales(a: SalesAccess, short: boolean): SalesAccess {
  if (!short) return a;
  const n = { ...a, reports: false, settings: false };
  return { ...n, any: n.parties || n.quotations || n.invoices };
}

export function narrowHr(a: HrAccess, short: boolean): HrAccess {
  if (!short) return a;
  return { ...a, viewDocuments: false, configure: false, viewOnboarding: false };
}

export type NotificationKind =
  "approval" | "leave" | "message" | "announcement" | "task" | "payslip" | "other";

/** The group a notification belongs to, from the server's kind ("announcements.published"). */
export function notificationKind(kind: string): NotificationKind {
  if (kind.startsWith("approval.")) return "approval";
  if (kind.startsWith("leave.")) return "leave";
  if (kind.startsWith("messaging.")) return "message";
  if (kind.startsWith("announcements.")) return "announcement";
  if (/^(tasks|projects|requisitions)\./.test(kind)) return "task";
  if (kind.startsWith("payroll.")) return "payslip";
  return "other";
}
