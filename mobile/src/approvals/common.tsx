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
};

export type Step = {
  level: number;
  approver: Person;
  decision: string | null;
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
  can_decide: boolean;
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

export function decisionLabel(decision: string): string {
  return ["approved", "rejected", "skipped"].includes(decision)
    ? t(`approval.decision.${decision}` as MessageKey)
    : decision;
}
