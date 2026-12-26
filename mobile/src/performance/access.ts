/** What the signed-in user may open in Performance reviews on the phone (usability only: the
 * server decides every call). Everyone with an employee record sees their own reviews while the
 * module and its Reviews feature are on. Team reviews are offered to people who may review others:
 * a line manager's ready-made level holds ``performance.review.conduct`` (HR's cycle
 * administration stays on the web). A manager the template does not cover still reaches a review
 * through the link of its notification. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type PerformanceAccess = { mine: boolean; team: boolean; any: boolean };

export function performanceAccess(me: Me | null): PerformanceAccess {
  const on = featureOn(me, "performance.cycles") && Boolean(me?.employee);
  const mine = on;
  const team =
    on &&
    (can(me, "performance.review.conduct") ||
      can(me, "performance.review.view_all") ||
      can(me, "performance.cycle.manage"));
  return { mine, team, any: mine || team };
}
