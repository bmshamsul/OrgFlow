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

export const notificationsOn = (me: Me | null): boolean => featureOn(me, "notifications.in-app");

/** Approvals exist for a user when the module is on and a consumer (Leave) has its feature on. */
export const approvalsOn = (me: Me | null): boolean =>
  Boolean(me?.modules.some((m) => m.key === "approvals")) && featureOn(me, "leave.applications");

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
  // Onboarding (HR): assignees open their tasks, HR opens the employee's onboarding tab.
  const myHr = /^\/my-hr(?:\?tab=([a-z]+))?$/.exec(link);
  if (myHr) return myHr[1] ? `/hr/me?tab=${myHr[1]}` : "/hr/me";
  const onboarding = /^\/employees\/([^/?#]+)\?tab=onboarding$/.exec(link);
  if (onboarding) return `/employee/${onboarding[1]}?tab=onboarding`;
  return null;
}
