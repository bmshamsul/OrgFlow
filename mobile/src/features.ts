/** What the signed-in user may see of notifications, approvals and leave (usability only: the server
 * enforces every call). A feature shows only when its module is on, the feature is on and, where
 * the screen needs one, the permission is held. ``me.permissions`` already leaves out disabled
 * modules; the feature checks here cover a single feature switched off inside an enabled module. */
import type { Me } from "@orgflow/api-client";

import { can } from "./session";

export function featureOn(me: Me | null, feature: string): boolean {
  const module = feature.split(".")[0];
  return Boolean(me?.modules.find((m) => m.key === module)?.features.includes(feature));
}

export const pushFeatureOn = (me: Me | null): boolean => featureOn(me, "notifications.push");

export const notificationsOn = (me: Me | null): boolean => featureOn(me, "notifications.in-app");

/** Approvals exist for a user when the module is on and a consumer (Leave applications, attendance
 * corrections) has its feature on. */
export const approvalsOn = (me: Me | null): boolean =>
  Boolean(me?.modules.some((m) => m.key === "approvals")) &&
  (featureOn(me, "leave.applications") ||
    featureOn(me, "attendance.corrections") ||
    featureOn(me, "requisitions.requests") ||
    featureOn(me, "forms.submissions") ||
    featureOn(me, "finance.expenses") ||
    featureOn(me, "finance.advances") ||
    featureOn(me, "recruitment.positions"));

export type LeaveAccess = {
  /** My leave: balances and applications (leave.application.apply). */
  mine: boolean;
  /** The request form needs the type list as well. */
  request: boolean;
  balances: boolean;
  /** Team calendar and team applications (leave.application.view). */
  team: boolean;
  /** Leave types and holidays. */
  manageTypes: boolean;
  /** Balances of an employee (profile Leave section). */
  viewBalances: boolean;
  adjust: boolean;
  report: boolean;
  /** Anything at all to open from the Leave screen. */
  any: boolean;
};

export function leaveAccess(me: Me | null): LeaveAccess {
  const applications = featureOn(me, "leave.applications");
  const types = featureOn(me, "leave.types");
  const balancesOn = featureOn(me, "leave.balances");
  const a: Omit<LeaveAccess, "any"> = {
    mine: applications && can(me, "leave.application.apply"),
    request: applications && types && can(me, "leave.application.apply"),
    balances: balancesOn && can(me, "leave.application.apply"),
    team: applications && can(me, "leave.application.view"),
    manageTypes: types && can(me, "leave.type.manage"),
    viewBalances: balancesOn && can(me, "leave.balance.view"),
    adjust: balancesOn && can(me, "leave.balance.adjust"),
    report: featureOn(me, "leave.reports") && can(me, "leave.report.view"),
  };
  return { ...a, any: a.mine || a.balances || a.team };
}

/** Workflow settings (approvals.workflow.manage) make sense while a consumer is enabled. */
export const canManageWorkflows = (me: Me | null): boolean =>
  approvalsOn(me) && can(me, "approvals.workflow.manage");

/** The mobile screen for a link the server put in a notification (web paths). */
export function routeForLink(link: string): string | null {
  const approval = /^\/approvals\/([^/?#]+)$/.exec(link);
  if (approval) return `/approval/${approval[1]}`;
  const leave = /^\/leave\/applications\/([^/?#]+)$/.exec(link);
  if (leave) return `/leave/application/${leave[1]}`;
  if (link === "/settings/approvals") return "/admin/workflows";
  // Attendance: a correction (the person's own or one in their scope) and the attendance page.
  const correction = /^\/attendance\/corrections\/([^/?#]+)$/.exec(link);
  if (correction) return `/attendance/correction/${correction[1]}`;
  if (link === "/attendance") return "/attendance";
  // Onboarding (HR): assignees open their tasks, HR opens the employee's onboarding tab.
  const myHr = /^\/my-hr(?:\?tab=([a-z]+))?$/.exec(link);
  if (myHr) return myHr[1] ? `/hr/me?tab=${myHr[1]}` : "/hr/me";
  const onboarding = /^\/employees\/([^/?#]+)\?tab=(onboarding|documents)$/.exec(link);
  if (onboarding) return `/employee/${onboarding[1]}?tab=${onboarding[2]}`;
  // Payroll: "your payslip is ready" opens the payslip.
  if (link === "/payroll/my-settlement") return "/payroll/my-settlement";
  const settlement = /^\/payroll\/settlements\/([^/?#]+)$/.exec(link);
  if (settlement) return `/payroll/settlement/${settlement[1]}`;
  const payslip = /^\/payroll\/payslips\/([^/?#]+)$/.exec(link);
  if (payslip) return `/payroll/payslip/${payslip[1]}`;
  // Recruitment: the candidate and the opening an HR person is told about.
  const candidate = /^\/recruitment\/candidates\/([^/?#]+)$/.exec(link);
  if (candidate) return `/recruitment/candidate/${candidate[1]}`;
  const opening = /^\/recruitment\/openings\/([^/?#]+)$/.exec(link);
  if (opening) return `/recruitment/opening/${opening[1]}`;
  // An interview: the interviewer's scorecard (also the link of its calendar event).
  const interview = /^\/recruitment\/interviews\/([^/?#]+)$/.exec(link);
  if (interview) return `/recruitment/scorecard/${interview[1]}`;
  // Performance: a review (the employee's own and a reviewer's open the same screen).
  const review = /^\/performance\/reviews\/([^/?#]+)$/.exec(link);
  if (review) return `/performance/review/${review[1]}`;
  // Training: a session (its notifications and calendar event), a request, my certificates.
  const trainingSession = /^\/training\/sessions\/([^/?#]+)$/.exec(link);
  if (trainingSession) return `/training/session/${trainingSession[1]}`;
  if (/^\/training\/requests\/[^/?#]+$/.test(link)) return "/training/catalogue?tab=requests";
  if (link === "/training/certificates") return "/training/mine?tab=certificates";
  // Phase 4: a requisition, a task, a project (links the server puts in notifications).
  const requisition = /^\/requisitions\/([^/?#]+)$/.exec(link);
  if (requisition) return `/requisition/${requisition[1]}`;
  const task = /^\/tasks\/([^/?#]+)$/.exec(link);
  if (task) return `/task/${task[1]}`;
  const project = /^\/projects\/([^/?#]+)$/.exec(link);
  if (project) return `/project/${project[1]}`;
  // Finance: a claim, an advance, a budget, the claims waiting for payment.
  const claim = /^\/finance\/expenses\/([^/?#]+)$/.exec(link);
  if (claim) return `/finance/expense/${claim[1]}`;
  const advance = /^\/finance\/advances\/([^/?#]+)$/.exec(link);
  if (advance) return `/finance/advance/${advance[1]}`;
  const budget = /^\/finance\/budgets\/([^/?#]+)$/.exec(link);
  if (budget) return `/finance/budget/${budget[1]}`;
  if (link === "/finance/reimbursements") return "/finance/payable";
  // Sales: a quotation, an invoice, a customer.
  const quotation = /^\/sales\/quotations\/([^/?#]+)$/.exec(link);
  if (quotation) return `/sales/quotation/${quotation[1]}`;
  const invoice = /^\/sales\/invoices\/([^/?#]+)$/.exec(link);
  if (invoice) return `/sales/invoice/${invoice[1]}`;
  const customer = /^\/sales\/customers\/([^/?#]+)$/.exec(link);
  if (customer) return `/sales/customer/${customer[1]}`;
  // Phase 7: an announcement, a conversation, a document or folder, an event.
  const announcement = /^\/announcements\/([^/?#]+)$/.exec(link);
  if (announcement) return `/announcement/${announcement[1]}`;
  const conversation = /^\/messaging\/([^/?#]+)$/.exec(link);
  if (conversation) return `/messages/${conversation[1]}`;
  const event = /^\/calendar\/events\/([^/?#]+)$/.exec(link);
  if (event) return `/calendar/event/${event[1]}`;
  const document = /^\/documents\/documents\/([^/?#]+)$/.exec(link);
  if (document) return `/documents/document/${document[1]}`;
  const folder = /^\/documents\/folders\/([^/?#]+)$/.exec(link);
  if (folder) return `/documents/folder/${folder[1]}`;
  return null;
}

export type AttendanceAccess = {
  /** Check in and out for yourself (Home card): needs a linked employee. */
  checkin: boolean;
  /** Ask for a correction of your own day. */
  correct: boolean;
  /** Explain a very late arrival or an early leave of your own. */
  explain: boolean;
  /** The "My attendance" screen. */
  mine: boolean;
  /** The daily board and the month of a person in scope. */
  team: boolean;
  /** Correction requests of people in scope. */
  teamCorrections: boolean;
  /** Add a record or ask for a correction for someone in scope. */
  manage: boolean;
  manageCorrections: boolean;
  shifts: boolean;
  settings: boolean;
  report: boolean;
  /** Anything under Attendance on the Me tab. */
  any: boolean;
};

export function attendanceAccess(me: Me | null): AttendanceAccess {
  const on = Boolean(me?.modules.some((m) => m.key === "attendance"));
  const checkinFeature = on && featureOn(me, "attendance.checkin");
  const correctionsFeature = on && featureOn(me, "attendance.corrections");
  const a: Omit<AttendanceAccess, "any"> = {
    checkin: checkinFeature && can(me, "attendance.record.checkin") && Boolean(me?.employee),
    correct:
      correctionsFeature && can(me, "attendance.correction.request") && Boolean(me?.employee),
    explain:
      on &&
      featureOn(me, "attendance.explanations") &&
      can(me, "attendance.record.checkin") &&
      Boolean(me?.employee),
    mine: false,
    team: checkinFeature && can(me, "attendance.record.view"),
    teamCorrections: correctionsFeature && can(me, "attendance.record.view"),
    manage: checkinFeature && can(me, "attendance.record.manage"),
    manageCorrections: correctionsFeature && can(me, "attendance.record.manage"),
    shifts: on && featureOn(me, "attendance.shifts") && can(me, "attendance.shift.manage"),
    settings: on && can(me, "attendance.settings.manage"),
    report: on && featureOn(me, "attendance.reports") && can(me, "attendance.report.view"),
  };
  a.mine = a.checkin || a.correct;
  return {
    ...a,
    any: a.mine || a.team || a.teamCorrections || a.shifts || a.settings || a.report,
  };
}
