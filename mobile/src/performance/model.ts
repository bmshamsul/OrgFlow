/** The shapes the performance API sends (the generated client types them as open records). */
export type Ref = { id: string; name: string };
export type ScalePoint = { value: number; label: string };
export type Competency = { id: string; name: string; description: string };
export type Step = "self" | "manager" | "signoff" | "acknowledge";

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

export type RatingRow = {
  competency_id: string;
  name?: string;
  rating: number | null;
  comment: string;
};
export type Submission = {
  step: Step;
  author_name: string;
  submitted_at: string;
  ratings: RatingRow[];
  overall_rating: number | null;
  comments: string;
  goals: string;
  agree: boolean | null;
};
/** A saved draft: only the fields of the step. */
export type Draft = {
  ratings?: RatingRow[];
  comments?: string;
  goals?: string;
  overall_rating?: number | null;
  agree?: boolean | null;
};

export type ReviewDetail = ReviewRow & {
  competencies: Competency[];
  scale: ScalePoint[];
  content_visible: boolean;
  submitted_steps: Step[];
  submissions: Submission[];
  drafts: Partial<Record<Step, Draft | null>>;
  can: { write_step: Step[] };
};
export type Page<T> = { count: number; page: number; page_size: number; results: T[] };

/** The step the person writes now (the server lists at most one). */
export const writingStep = (review: ReviewDetail): Step | null =>
  review.can?.write_step?.[0] ?? null;

/** The person's turn in a list row: the manager step or the sign-off step waits for them. */
export function isMyTurn(row: ReviewRow): boolean {
  return (
    (row.status === "manager_review" && row.my_roles.includes("manager")) ||
    (row.status === "signoff" && row.my_roles.includes("signoff"))
  );
}

export function labelOf(scale: ScalePoint[], value: number | null | undefined): string {
  return scale.find((s) => s.value === value)?.label ?? "";
}
