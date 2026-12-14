/** Small helpers shared by the approval screens. */
import { StatusPill } from "../ui";
import { t, type MessageKey } from "../strings";

export type Person = { id: string; name: string };
export type SubjectField = { key: string; label: string; value: string };

export type RequestRow = {
  id: string;
  title: string;
  summary: string;
  status: string;
  created_at: string;
  requested_by?: Person;
  /** The person the request is for (it may have been made on their behalf). */
  requester?: Person | null;
};

export type Step = {
  level: number;
  approver: Person | null;
  decided_as: "approver" | "superior" | "notice";
  /** The person the level first pointed at, when they had no account and it went up the line. */
  escalated_from: Person | null;
  escalation_reason: string;
  decision: string | null;
  /** Another approver settled the level, or the request ended: this step will not be decided. */
  closed: boolean;
  comment: string;
  decided_at: string | null;
};

export type Level = { order: number; name: string; rule: string };

export type Comment = { id: string; author: Person; body: string; created_at: string };

export type Detail = {
  id: string;
  title: string;
  summary: string;
  status: string;
  current_level: number;
  levels: Level[];
  requested_by: Person;
  created_at: string;
  decided_at: string | null;
  is_requester: boolean;
  is_notice?: boolean;
  requester?: Person | null;
  can_decide: boolean;
  decide_as?: "approver" | "superior" | null;
  can_cancel: boolean;
  steps: Step[];
  comments: Comment[];
  subject: { fields?: SubjectField[]; attachments?: { id: string; name: string; size: number }[] };
};

const STATUS_KEYS = new Set(["pending", "approved", "rejected", "cancelled", "blocked"]);

export function statusLabel(status: string): string {
  return STATUS_KEYS.has(status) ? t(`approval.status.${status}` as MessageKey) : status;
}

export function ApprovalStatus({ status }: { status: string }) {
  const tone =
    status === "approved"
      ? "success"
      : status === "pending" || status === "blocked"
        ? "warning"
        : "neutral";
  return <StatusPill label={statusLabel(status)} tone={tone} />;
}

/** The steps worth showing: decided ones, and the ones still being waited for. A step whose level
 * someone else settled (``closed``) is not shown as waiting, as on the web. */
export function visibleSteps(detail: Pick<Detail, "status" | "steps">): Step[] {
  return detail.steps.filter(
    (s) => s.decision !== null || (detail.status === "pending" && !s.closed),
  );
}

export function decisionLabel(decision: string): string {
  return ["approved", "rejected", "skipped"].includes(decision)
    ? t(`approval.decision.${decision}` as MessageKey)
    : decision;
}
