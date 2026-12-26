/** Performance reviews: the shapes the server sends and the calls the pages make. The generated
 * client types these bodies as free-form maps, so the real shapes are written here; calls go
 * through ``rapi`` (session cookie and CSRF token as everywhere else). */
import type { Me } from "@orgflow/api-client";

import { featureOn, moduleOn } from "./permissions";
import { rapi } from "./recruitData";
import { useSession } from "./session";
import { t, type MessageKey } from "./strings";

export { rapi };
export { queryString, type Page } from "./recruitData";

export const MANAGE = "performance.cycle.manage";
export const VIEW_ALL = "performance.review.view_all";
export const CONDUCT = "performance.review.conduct";
export const PROPOSE = "performance.increment.propose";

export type Ref = { id: string; name: string };
export type Competency = { id: string; name: string; description: string };
export type ScaleStep = { value: number; label: string };
export type Step = "self" | "manager" | "signoff" | "acknowledge";
export const STEPS: Step[] = ["self", "manager", "signoff", "acknowledge"];

export type ReviewRow = {
  id: string;
  cycle: { id: string; name: string; status: string };
  employee: { id: string; name: string; job_title: string; department: string };
  manager: Ref | null;
  signoff: Ref | null;
  status: string;
  status_label: string;
  waiting_on: { role: string; person: Ref | null } | null;
  needs_reviewer: boolean;
  due: string | null;
  my_roles: string[];
  released_at: string | null;
  acknowledged_at: string | null;
};
export type RatingLine = {
  competency_id: string;
  name: string;
  rating: number | null;
  comment: string;
};
export type Submission = {
  step: Step;
  author_name: string;
  submitted_at: string;
  ratings: RatingLine[];
  overall_rating: number | null;
  comments: string;
  goals: string;
  agree: boolean | null;
};
export type Draft = {
  ratings?: RatingLine[];
  comments?: string;
  goals?: string;
  overall_rating?: number | null;
  agree?: boolean | null;
};
export type ReviewDetail = ReviewRow & {
  competencies: Competency[];
  scale: ScaleStep[];
  cycle: {
    id: string;
    name: string;
    status: string;
    period_start: string;
    period_end: string;
    self_due: string;
    manager_due: string;
    signoff_due: string | null;
    skip_level: boolean;
  };
  content_visible: boolean;
  submitted_steps: Step[];
  submissions: Submission[];
  drafts: Partial<Record<Step, Draft | null>>;
  can: {
    write_step: Step[];
    set_reviewer: boolean;
    release: boolean;
    propose_increment: boolean;
  };
};
export type Cycle = {
  id: string;
  name: string;
  period_start: string;
  period_end: string;
  self_due: string;
  manager_due: string;
  signoff_due: string | null;
  skip_level: boolean;
  scope: "all" | "selected";
  departments: Ref[];
  branches: Ref[];
  status: "draft" | "open" | "closed";
  competencies: Competency[];
  scale: ScaleStep[];
  progress: Record<string, number>;
  review_count: number;
};
export type Increment = {
  id: string;
  review_id: string;
  percent: string | null;
  new_basic: string | null;
  effective_from: string;
  reason: string;
  proposed_by: string;
  proposed_at: string;
  status: string;
};

export const perfOn = (me: Me | null | undefined, feature?: string): boolean =>
  moduleOn(me, "performance") && (feature ? featureOn(me, "performance", feature) : true);

export function usePerfOn(feature = "cycles"): boolean {
  const { me } = useSession();
  return perfOn(me, feature);
}

export const statusLabel = (value: string) => t(`perfStatus.${value}` as MessageKey);
export const cycleStatusLabel = (value: string) => t(`perfCycleStatus.${value}` as MessageKey);
export const stepLabel = (value: string) => t(`perfStep.${value}` as MessageKey);
export const waitingLabel = (value: string) => t(`perfWaiting.${value}` as MessageKey);
export const incrementStatusLabel = (value: string) =>
  t(`perfIncrementStatus.${value}` as MessageKey);

export const statusTone = (status: string): "success" | "neutral" | "warning" | "danger" =>
  status === "acknowledged"
    ? "success"
    : status === "ready" || status === "released"
      ? "warning"
      : "neutral";

/** The label of a rating value on the scale the server sent. */
export const ratingLabel = (scale: ScaleStep[], value: number | null): string => {
  if (value === null) return "";
  const found = scale.find((s) => s.value === value);
  return found ? `${value} · ${found.label}` : String(value);
};
