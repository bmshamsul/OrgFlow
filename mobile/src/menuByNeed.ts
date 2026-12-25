/**
 * Menus by need (PO plan, 2026-12-19): a person whose rights stop at their own record gets a short
 * Me tab and no People or Organization tab. These helpers only narrow what the screens offer; the
 * server still decides what any call may do, and a direct link keeps working when it allows it.
 */
import type { Me } from "@orgflow/api-client";

import { reachBeyondOwn, reachesOthers } from "./admin/permissions";
import type { AttendanceAccess, LeaveAccess } from "./features";
import type { FinanceAccess } from "./finance/access";
import type { HrAccess } from "./hr/access";
import type { PayrollAccess } from "./payroll/access";
import type { RecruitmentAccess } from "./recruitment/access";
import type { SalesAccess } from "./sales/access";
import type { WorkAccess } from "./work/access";

/** True for someone who sees only their own things (the short menu). */
export const shortMenu = (me: Me | null): boolean => !reachBeyondOwn(me);

/**
 * A wide entry stays for a person who holds its own right beyond the "own" scope (an officer or a
 * report holder with no people view); it goes only when that right reaches nobody else.
 */
const keeps = (me: Me | null, short: boolean, flag: boolean, ...codes: string[]): boolean =>
  flag && (!short || reachesOthers(me, ...codes));

export function narrowLeave(a: LeaveAccess, me: Me | null): LeaveAccess {
  const short = shortMenu(me);
  if (!short) return a;
  const n = {
    ...a,
    team: keeps(me, short, a.team, "leave.application.view"),
    manageTypes: keeps(me, short, a.manageTypes, "leave.type.manage"),
    report: keeps(me, short, a.report, "leave.report.view"),
  };
  return { ...n, any: a.mine || a.balances || n.team || n.manageTypes || n.report };
}

export function narrowAttendance(a: AttendanceAccess, me: Me | null): AttendanceAccess {
  const short = shortMenu(me);
  if (!short) return a;
  const n = {
    ...a,
    team: keeps(me, short, a.team, "attendance.record.view"),
    teamCorrections: keeps(me, short, a.teamCorrections, "attendance.record.view"),
    shifts: keeps(me, short, a.shifts, "attendance.shift.manage"),
    settings: keeps(me, short, a.settings, "attendance.settings.manage"),
    report: keeps(me, short, a.report, "attendance.report.view"),
  };
  return { ...n, any: a.mine || n.team || n.teamCorrections || n.shifts || n.settings || n.report };
}

export function narrowPayroll(a: PayrollAccess, me: Me | null): PayrollAccess {
  const short = shortMenu(me);
  if (!short) return a;
  const n = {
    ...a,
    runs: keeps(
      me,
      short,
      a.runs,
      "payroll.run.view",
      "payroll.run.process",
      "payroll.run.finalize",
    ),
    inputs: keeps(me, short, a.inputs, "payroll.input.manage"),
    viewSetup: keeps(
      me,
      short,
      a.viewSetup,
      "payroll.component.manage",
      "payroll.structure.manage",
      "payroll.salary.manage",
      "payroll.salary.view",
      "payroll.run.process",
    ),
    imports: keeps(me, short, a.imports, "payroll.import.manage"),
  };
  const officer = n.runs || n.inputs || n.viewSetup || n.imports;
  return { ...n, officer, any: a.mine || officer };
}

export function narrowWork(a: WorkAccess, me: Me | null): WorkAccess {
  const short = shortMenu(me);
  if (!short) return a;
  const n = {
    ...a,
    reqTeam: keeps(me, short, a.reqTeam, "requisitions.request.view"),
    reqReport: keeps(me, short, a.reqReport, "requisitions.report.view"),
    reqTypes: keeps(me, short, a.reqTypes, "requisitions.type.manage"),
    tasksTeam: keeps(me, short, a.tasksTeam, "tasks.task.view"),
    tasksReport: keeps(me, short, a.tasksReport, "tasks.report.view"),
    projectsReport: keeps(me, short, a.projectsReport, "projects.report.view"),
    formsRead: keeps(me, short, a.formsRead, "forms.submission.view"),
    formsManage: keeps(me, short, a.formsManage, "forms.form.manage"),
  };
  const admin = n.reqTypes || n.formsManage;
  return {
    ...n,
    admin,
    any:
      a.reqMine ||
      n.reqTeam ||
      n.reqReport ||
      a.tasksMine ||
      n.tasksTeam ||
      n.tasksReport ||
      a.projects ||
      n.projectsReport ||
      a.formsFill ||
      n.formsRead ||
      admin,
  };
}

export function narrowFinance(a: FinanceAccess, me: Me | null): FinanceAccess {
  const short = shortMenu(me);
  if (!short) return a;
  const n = {
    ...a,
    teamClaims: keeps(me, short, a.teamClaims, "finance.expense.view"),
    pay: keeps(me, short, a.pay, "finance.reimbursement.manage"),
    categories: keeps(me, short, a.categories, "finance.category.manage"),
    budgetsView: keeps(me, short, a.budgetsView, "finance.budget.view"),
    teamAdvances: keeps(me, short, a.teamAdvances, "finance.advance.view"),
    manageAdvances: keeps(me, short, a.manageAdvances, "finance.advance.manage"),
    reports: keeps(me, short, a.reports, "finance.report.view"),
  };
  const officer =
    n.teamClaims ||
    n.pay ||
    n.categories ||
    n.budgetsView ||
    n.teamAdvances ||
    n.manageAdvances ||
    n.reports;
  return { ...n, officer, any: a.myClaims || a.myAdvances || officer };
}

export function narrowSales(a: SalesAccess, me: Me | null): SalesAccess {
  const short = shortMenu(me);
  if (!short) return a;
  const n = {
    ...a,
    reports: keeps(me, short, a.reports, "sales.report.view"),
    settingsDocuments: keeps(me, short, a.settingsDocuments, "sales.settings.manage"),
    items: keeps(me, short, a.items, "sales.item.manage"),
    taxes: keeps(me, short, a.taxes, "sales.tax.manage"),
  };
  const settings = n.settingsDocuments || n.items || n.taxes;
  return { ...n, settings, any: a.parties || a.quotations || a.invoices || n.reports || settings };
}

export function narrowHr(a: HrAccess, me: Me | null): HrAccess {
  const short = shortMenu(me);
  if (!short) return a;
  return {
    ...a,
    viewDocuments: keeps(me, short, a.viewDocuments, "hr.document.view"),
    viewOnboarding: keeps(me, short, a.viewOnboarding, "hr.onboarding.view"),
    manageFields: keeps(me, short, a.manageFields, "hr.field.manage"),
    configure: keeps(me, short, a.configure, "hr.field.manage"),
  };
}

export type NotificationKind = "announcement" | "other";

/** Announcements and every other notification share one list; only the icon and label differ. */
export function notificationKind(kind: string): NotificationKind {
  return kind.startsWith("announcements.") ? "announcement" : "other";
}

/** Panel order: unread first, read below; within each, announcements first, then the rest
 * (newest first as the server sends them). */
export function panelOrder<T extends { kind: string; read_at: string | null }>(
  rows: readonly T[],
): T[] {
  const rank = (n: T) =>
    (n.read_at === null ? 0 : 2) + (n.kind.startsWith("announcements.") ? 0 : 1);
  return rows
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i)
    .map(({ n }) => n);
}

export function narrowRecruitment(a: RecruitmentAccess, me: Me | null): RecruitmentAccess {
  const short = shortMenu(me);
  if (!short) return a;
  const n = {
    ...a,
    openings: keeps(me, short, a.openings, "recruitment.hiring.manage"),
    candidates:
      a.candidates && (a.interviews || keeps(me, short, true, "recruitment.hiring.manage")),
  };
  return { ...n, any: n.openings || n.candidates || a.interviews };
}
