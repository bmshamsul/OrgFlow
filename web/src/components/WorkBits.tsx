/** Small pieces shared by the Phase 4 screens. */
import { useState, type ReactNode } from "react";

import { ApiError } from "../api";
import { t, type MessageKey } from "../strings";
import { Button, ErrorBanner, StatusPill } from "./ui";
import { AttachmentList, downloadFrom } from "./LeaveBits";

const TONE: Record<string, "success" | "neutral" | "warning" | "danger"> = {
  draft: "neutral",
  submitted: "warning",
  sent: "success",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
  fulfilled: "success",
  todo: "neutral",
  in_progress: "warning",
  blocked: "danger",
  done: "success",
  planned: "neutral",
  active: "success",
  on_hold: "warning",
  completed: "success",
};

/** The status of a requisition, task, project or submission, always with its words. */
export function WorkStatus({ status }: { status: string }) {
  const key = `workStatus.${status}` as MessageKey;
  return <StatusPill tone={TONE[status] ?? "neutral"}>{t(key)}</StatusPill>;
}

export function PriorityLabel({ priority }: { priority: string }) {
  const key = `priority.${priority}` as MessageKey;
  return <span className={`priority priority-${priority}`}>{t(key)}</span>;
}

/** A CSV link: fetched with the session so it works behind the API's own checks. */
export function CsvButton({ path, name, label }: { path: string; name: string; label: string }) {
  const [failed, setFailed] = useState<unknown>(null);
  return (
    <>
      <Button
        onClick={() => {
          setFailed(null);
          downloadFrom(path, name).catch((error: unknown) =>
            setFailed(error ?? new ApiError(0, "NETWORK", "")),
          );
        }}
      >
        {label}
      </Button>
      <ErrorBanner error={failed} />
    </>
  );
}

export { AttachmentList };

/** A list of label/value answers (a requisition's fields, a submission's answers). */
export function AnswerList({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="detail-list">
      {rows.map((row) => (
        <div key={row.label} className="detail-row">
          <dt>{row.label}</dt>
          <dd>
            {row.value === "" || row.value === null ? <span className="muted">—</span> : row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
