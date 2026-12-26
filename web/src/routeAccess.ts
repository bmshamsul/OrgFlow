import type { Me } from "@orgflow/api-client";
import { matchPath } from "react-router";

import { attendanceOn } from "./attendanceData";
import { announcementsOn, calendarOn, documentsOn, messagingOn } from "./commData";
import { hrOn } from "./hrData";
import { approvalsAvailable } from "./leaveData";
import { settlementsOn } from "./offboardingData";
import { mayViewRuns, payrollOn } from "./payrollData";
import { perfOn } from "./performanceData";
import { can, moduleOn } from "./permissions";
import { mayOpenReportsHub } from "./reportsData";
import { mayInvoices, mayParties, mayQuotations, mayReports, maySettings } from "./salesData";
import { trainOn } from "./trainingData";
import { isOn } from "./workData";

/**
 * Who may open which page (usability only; the server enforces every request).
 *
 * One table for every page route: each entry names the module, the feature and the right (or the
 * own-record rule) the backend asks for, in the same terms as the menu in `Layout.tsx`. A typed
 * address that fails the entry shows the not-allowed page. Pages open to every signed-in person
 * (home, account, notifications) are not listed. The first matching entry wins, so list specific
 * paths before the ones with a parameter.
 */
type Rule = { path: string; allowed: (me: Me) => boolean };

/** Management and setup pages answer "No access" (as they always did); the others "Page not found". */
const NO_ACCESS_PAGES: ReadonlySet<string> = new Set([
  "/settings/approvals",
  "/organization",
  "/departments/new",
  "/branches/new",
  "/org-chart",
  "/employees/new",
  "/employees/*",
  "/employees",
  "/users/new",
  "/users/*",
  "/users",
  "/roles/new",
  "/roles/*",
  "/roles",
  "/modules",
  "/audit",
  "/login-history",
  "/settings/print",
  "/settings/jobs",
  "/performance/cycles/*",
  "/performance/cycles",
  "/recruitment/openings/*",
  "/recruitment/openings",
  "/recruitment/settings",
  "/recruitment/addon",
  "/training/admin",
  "/training/report",
  "/training/courses/new",
  "/training/courses/:id/edit",
  "/training/courses/:courseId/sessions/new",
  "/training/sessions/:id/edit",
]);

const any =
  (...codes: string[]) =>
  (me: Me): boolean =>
    codes.some((code) => can(me, code));

const on =
  (module: string, feature?: string, ...codes: string[]) =>
  (me: Me): boolean =>
    isOn(me, module, feature) && (codes.length === 0 || codes.some((code) => can(me, code)));

const hasEmployee = (me: Me): boolean => Boolean(me.employee);

const payroll =
  (feature: string, ...codes: string[]) =>
  (me: Me): boolean =>
    payrollOn(me, feature) && codes.some((code) => can(me, code));

const trainingMine = (me: Me): boolean => trainOn(me, "catalogue") && hasEmployee(me);
const trainingStaff = (me: Me): boolean =>
  trainOn(me, "catalogue") && any("training.catalogue.manage", "training.enrolment.manage")(me);

const salesAny = (me: Me): boolean =>
  mayParties(me) || mayQuotations(me) || mayInvoices(me) || mayReports(me) || maySettings(me);

export const ROUTE_RULES: readonly Rule[] = [
  // Platform
  { path: "/approvals/*", allowed: approvalsAvailable },
  { path: "/approvals", allowed: approvalsAvailable },
  { path: "/settings/approvals", allowed: any("approvals.workflow.manage") },
  { path: "/reports/employees", allowed: any("people.report.view") },
  { path: "/reports/departments", allowed: any("organization.report.view") },
  { path: "/reports", allowed: mayOpenReportsHub },
  { path: "/settings/print", allowed: any("printing.design.manage") },
  { path: "/settings/jobs", allowed: any("jobs.failed.view") },
  { path: "/settings/hr", allowed: (me) => hrOn(me) && can(me, "hr.field.manage") },
  { path: "/my-hr", allowed: (me) => hrOn(me) && (hasEmployee(me) || hrOn(me, "onboarding")) },
  { path: "/modules", allowed: any("modules.config.manage") },
  { path: "/audit", allowed: any("audit.log.view") },
  { path: "/login-history", allowed: any("audit.login_history.view") },

  // Organization, people, accounts
  { path: "/organization", allowed: any("organization.profile.view") },
  { path: "/departments/new", allowed: any("organization.department.manage") },
  { path: "/departments/*", allowed: (me) => moduleOn(me, "organization") },
  { path: "/departments", allowed: (me) => moduleOn(me, "organization") },
  { path: "/branches/new", allowed: any("organization.branch.manage") },
  { path: "/branches/*", allowed: (me) => moduleOn(me, "organization") },
  { path: "/branches", allowed: (me) => moduleOn(me, "organization") },
  { path: "/org-chart", allowed: any("people.employee.view") },
  {
    path: "/employees/new",
    allowed: (me) => moduleOn(me, "people") && can(me, "people.employee.create"),
  },
  {
    path: "/employees/*",
    allowed: (me) => moduleOn(me, "people") && can(me, "people.employee.view"),
  },
  {
    path: "/employees",
    allowed: (me) => moduleOn(me, "people") && can(me, "people.employee.view"),
  },
  { path: "/users/new", allowed: any("accounts.user.create") },
  { path: "/users/*", allowed: any("accounts.user.view") },
  { path: "/users", allowed: any("accounts.user.view") },
  { path: "/roles/new", allowed: any("accounts.role.manage") },
  { path: "/roles/*", allowed: any("accounts.role.view") },
  { path: "/roles", allowed: any("accounts.role.view") },

  // Attendance
  {
    path: "/attendance/team",
    allowed: (me) => attendanceOn(me, "checkin") && can(me, "attendance.record.view"),
  },
  {
    path: "/attendance/report",
    allowed: (me) => attendanceOn(me, "reports") && can(me, "attendance.report.view"),
  },
  {
    path: "/attendance/settings",
    allowed: (me) =>
      attendanceOn(me) &&
      (can(me, "attendance.settings.manage") ||
        (attendanceOn(me, "shifts") && can(me, "attendance.shift.manage"))),
  },
  {
    path: "/attendance/corrections/*",
    allowed: (me) => attendanceOn(me) && (hasEmployee(me) || can(me, "attendance.record.view")),
  },
  {
    path: "/attendance",
    allowed: (me) => attendanceOn(me) && (hasEmployee(me) || can(me, "attendance.record.checkin")),
  },

  // Leave
  { path: "/leave/request", allowed: on("leave", "applications", "leave.application.apply") },
  { path: "/leave/team", allowed: on("leave", "applications", "leave.application.view") },
  { path: "/leave/report", allowed: on("leave", "reports", "leave.report.view") },
  { path: "/leave/settings", allowed: on("leave", "types", "leave.type.manage") },
  { path: "/leave/applications/*", allowed: on("leave", "applications") },
  { path: "/leave", allowed: on("leave", "applications", "leave.application.apply") },

  // Payroll
  { path: "/payroll/inputs", allowed: payroll("runs", "payroll.input.manage") },
  { path: "/payroll/imports", allowed: payroll("imports", "payroll.import.manage") },
  {
    path: "/payroll/salary-changes",
    allowed: payroll("structures", "payroll.salary.approve", "payroll.salary.manage"),
  },
  { path: "/payroll/runs/*", allowed: (me) => payrollOn(me, "runs") && mayViewRuns(me) },
  { path: "/payroll/runs", allowed: (me) => payrollOn(me, "runs") && mayViewRuns(me) },
  {
    path: "/payroll/settlements/*",
    allowed: (me) =>
      settlementsOn(me) && any("payroll.settlement.manage", "payroll.salary.approve")(me),
  },
  {
    path: "/payroll/settlements",
    allowed: (me) =>
      settlementsOn(me) && any("payroll.settlement.manage", "payroll.salary.approve")(me),
  },
  { path: "/payroll/my-settlement", allowed: (me) => settlementsOn(me) && hasEmployee(me) },
  { path: "/payroll/reports", allowed: payroll("reports", "payroll.report.view") },
  {
    path: "/payroll/settings",
    allowed: payroll("structures", "payroll.component.manage", "payroll.structure.manage"),
  },
  { path: "/payroll/payslips/*", allowed: (me) => payrollOn(me, "payslips") && hasEmployee(me) },
  { path: "/payroll/payslips", allowed: (me) => payrollOn(me, "payslips") && hasEmployee(me) },
  {
    path: "/payroll",
    allowed: (me) =>
      payrollOn(me) &&
      (mayViewRuns(me) ||
        any(
          "payroll.input.manage",
          "payroll.import.manage",
          "payroll.component.manage",
          "payroll.structure.manage",
          "payroll.salary.manage",
        )(me)),
  },

  // Requisitions
  {
    path: "/requisitions/team",
    allowed: on("requisitions", "requests", "requisitions.request.view"),
  },
  {
    path: "/requisitions/report",
    allowed: on("requisitions", "reports", "requisitions.report.view"),
  },
  {
    path: "/requisitions/settings",
    allowed: on("requisitions", "types", "requisitions.type.manage"),
  },
  {
    path: "/requisitions/new",
    allowed: on("requisitions", "requests", "requisitions.request.create"),
  },
  { path: "/requisitions/*", allowed: on("requisitions", "requests") },
  { path: "/requisitions", allowed: on("requisitions", "requests", "requisitions.request.create") },

  // Recruitment
  {
    path: "/recruitment/positions",
    allowed: on(
      "recruitment",
      "positions",
      "recruitment.position.request",
      "recruitment.hiring.manage",
    ),
  },
  {
    path: "/recruitment/openings/*",
    allowed: on("recruitment", "openings", "recruitment.hiring.manage"),
  },
  {
    path: "/recruitment/openings",
    allowed: on("recruitment", "openings", "recruitment.hiring.manage"),
  },
  {
    path: "/recruitment/candidates/*",
    allowed: on(
      "recruitment",
      "candidates",
      "recruitment.hiring.manage",
      "recruitment.interview.conduct",
    ),
  },
  {
    path: "/recruitment/candidates",
    allowed: on(
      "recruitment",
      "candidates",
      "recruitment.hiring.manage",
      "recruitment.interview.conduct",
    ),
  },
  {
    path: "/recruitment/interviews/*",
    allowed: on(
      "recruitment",
      "interviews",
      "recruitment.interview.conduct",
      "recruitment.hiring.manage",
    ),
  },
  {
    path: "/recruitment/interviews",
    allowed: on("recruitment", "interviews", "recruitment.interview.conduct"),
  },
  {
    path: "/recruitment/settings",
    allowed: on("recruitment", "openings", "recruitment.hiring.manage"),
  },
  { path: "/recruitment/addon", allowed: on("recruitment", "careers", "recruitment.addon.manage") },

  // Performance
  {
    path: "/performance/team",
    allowed: (me) =>
      perfOn(me, "cycles") && any("performance.review.conduct", "performance.review.view_all")(me),
  },
  {
    path: "/performance/cycles/*",
    allowed: (me) => perfOn(me, "cycles") && can(me, "performance.cycle.manage"),
  },
  {
    path: "/performance/cycles",
    allowed: (me) => perfOn(me, "cycles") && can(me, "performance.cycle.manage"),
  },
  { path: "/performance/reviews/*", allowed: (me) => perfOn(me, "cycles") },
  { path: "/performance", allowed: (me) => perfOn(me, "cycles") && hasEmployee(me) },

  // Training
  { path: "/training/team", allowed: (me) => trainingMine(me) || trainingStaff(me) },
  { path: "/training/admin", allowed: trainingStaff },
  {
    path: "/training/report",
    allowed: (me) => trainOn(me, "catalogue") && can(me, "training.report.view"),
  },
  { path: "/training/courses/new", allowed: trainingStaff },
  { path: "/training/courses/:id/edit", allowed: trainingStaff },
  { path: "/training/courses/:courseId/sessions/new", allowed: trainingStaff },
  { path: "/training/sessions/:id/edit", allowed: trainingStaff },
  { path: "/training/*", allowed: (me) => trainingMine(me) || trainingStaff(me) },
  { path: "/training", allowed: trainingMine },

  // Tasks and projects
  { path: "/tasks/team", allowed: on("tasks", "tasks", "tasks.task.view") },
  { path: "/tasks/report", allowed: on("tasks", "reports", "tasks.report.view") },
  { path: "/tasks/*", allowed: on("tasks", "tasks") },
  { path: "/tasks", allowed: on("tasks", "tasks", "tasks.task.create") },
  { path: "/projects/report", allowed: on("projects", "reports", "projects.report.view") },
  {
    path: "/projects/*",
    allowed: (me) =>
      isOn(me, "projects", "projects") &&
      (hasEmployee(me) ||
        any("projects.project.view", "projects.project.manage", "projects.project.create")(me)),
  },
  {
    path: "/projects",
    allowed: (me) =>
      isOn(me, "projects", "projects") &&
      (hasEmployee(me) ||
        any("projects.project.view", "projects.project.manage", "projects.project.create")(me)),
  },

  // Forms
  { path: "/forms/submissions/*", allowed: on("forms", "submissions", "forms.submission.view") },
  { path: "/forms/submissions", allowed: on("forms", "submissions", "forms.submission.view") },
  { path: "/forms/my/*", allowed: on("forms", "submissions", "forms.submission.create") },
  { path: "/forms/manage/*", allowed: on("forms", "forms", "forms.form.manage") },
  { path: "/forms/manage", allowed: on("forms", "forms", "forms.form.manage") },
  { path: "/forms/:id/fill", allowed: on("forms", "submissions", "forms.submission.create") },
  { path: "/forms", allowed: on("forms", "submissions", "forms.submission.create") },

  // Finance
  { path: "/finance/expenses/team", allowed: on("finance", "expenses", "finance.expense.view") },
  { path: "/finance/expenses/new", allowed: on("finance", "expenses", "finance.expense.create") },
  { path: "/finance/expenses/*", allowed: on("finance", "expenses") },
  { path: "/finance/expenses", allowed: on("finance", "expenses", "finance.expense.create") },
  {
    path: "/finance/reimbursements",
    allowed: on("finance", "reimbursements", "finance.reimbursement.manage"),
  },
  { path: "/finance/advances/team", allowed: on("finance", "advances", "finance.advance.view") },
  { path: "/finance/advances/*", allowed: on("finance", "advances") },
  { path: "/finance/advances", allowed: on("finance", "advances", "finance.advance.create") },
  { path: "/finance/budgets/*", allowed: on("finance", "budgets", "finance.budget.view") },
  { path: "/finance/budgets", allowed: on("finance", "budgets", "finance.budget.view") },
  { path: "/finance/reports", allowed: on("finance", "reports", "finance.report.view") },
  { path: "/finance/settings", allowed: on("finance", "expenses", "finance.category.manage") },

  // Sales
  { path: "/sales/customers/*", allowed: mayParties },
  { path: "/sales/customers", allowed: mayParties },
  { path: "/sales/quotations/*", allowed: mayQuotations },
  { path: "/sales/quotations", allowed: mayQuotations },
  { path: "/sales/invoices/*", allowed: mayInvoices },
  { path: "/sales/invoices", allowed: mayInvoices },
  { path: "/sales/reports", allowed: mayReports },
  { path: "/sales/settings", allowed: maySettings },
  { path: "/sales/*", allowed: salesAny },

  // Communication
  { path: "/announcements/*", allowed: (me) => announcementsOn(me) },
  { path: "/announcements", allowed: (me) => announcementsOn(me) },
  {
    path: "/messaging/reports",
    allowed: (me) => isOn(me, "messaging") && can(me, "messaging.admin.moderate"),
  },
  { path: "/messaging/*", allowed: (me) => messagingOn(me) },
  { path: "/messaging", allowed: (me) => messagingOn(me) },
  { path: "/documents/*", allowed: (me) => documentsOn(me) },
  { path: "/documents", allowed: (me) => documentsOn(me) },
  { path: "/calendar/*", allowed: (me) => calendarOn(me) },
  { path: "/calendar", allowed: (me) => calendarOn(me) },
];

export type Verdict = "ok" | "forbidden" | "missing";

/** What the address shows this person: the page, "No access" or "Page not found". */
export function routeVerdict(me: Me | null | undefined, pathname: string): Verdict {
  if (!me) return "missing";
  // Exact paths first; a pattern ending in /* only covers pages below that path.
  const matches = (entry: Rule) => matchPath({ path: entry.path, end: true }, pathname);
  const rule =
    ROUTE_RULES.find((entry) => !entry.path.endsWith("/*") && matches(entry)) ??
    ROUTE_RULES.find((entry) => entry.path.endsWith("/*") && matches(entry));
  if (!rule || rule.allowed(me)) return "ok";
  return NO_ACCESS_PAGES.has(rule.path) ? "forbidden" : "missing";
}

/** Whether this person may open the page at the address (true for pages with no entry). */
export function routeAllowed(me: Me | null | undefined, pathname: string): boolean {
  return routeVerdict(me, pathname) === "ok";
}
