/** Small pieces shared by the leave, approval and notification screens. */
import { useId, type TextareaHTMLAttributes } from "react";

import { t, type MessageKey } from "../strings";
import { FileItem, type FileRef } from "./FileViewer";
import { StatusPill } from "./ui";

const STATUS_TONE: Record<string, "success" | "neutral" | "warning" | "danger"> = {
  pending: "warning",
  approved: "success",
  rejected: "danger",
  cancelled: "neutral",
  blocked: "danger",
};

/** Status of a leave application or an approval request. */
export function RequestStatus({ status, notice = false }: { status: string; notice?: boolean }) {
  if (notice && status === "approved")
    return <StatusPill tone="success">{t("leaveNoticeLabel")}</StatusPill>;
  const key = `status.${status}`;
  const label = (
    [
      "status.pending",
      "status.approved",
      "status.rejected",
      "status.cancelled",
      "status.blocked",
    ] as string[]
  ).includes(key)
    ? t(key as MessageKey)
    : status;
  return <StatusPill tone={STATUS_TONE[status] ?? "neutral"}>{label}</StatusPill>;
}

/** The colour of a leave type (one of the eight palette slots); the name always sits beside it. */
export function TypeDot({ color }: { color: number }) {
  return <span className={`type-dot type-color-${color % 8}`} aria-hidden="true" />;
}

export function TypeLabel({ type }: { type: { name: string; color: number } }) {
  return (
    <span className="type-label">
      <TypeDot color={type.color} />
      {type.name}
    </span>
  );
}

export function TextArea({
  label,
  error,
  hint,
  ...area
}: { label: string; error?: string; hint?: string } & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  const described = [error ? `${id}-error` : null, hint ? `${id}-hint` : null]
    .filter(Boolean)
    .join(" ");
  return (
    <div className="field">
      <label htmlFor={id} data-required={area.required ? "true" : undefined}>
        {label}
      </label>
      <textarea
        id={id}
        rows={3}
        aria-required={area.required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
        {...area}
      />
      {hint ? (
        <small id={`${id}-hint`} className="field-hint">
          {hint}
        </small>
      ) : null}
      {error ? (
        <small id={`${id}-error`} className="field-error">
          {error}
        </small>
      ) : null}
    </div>
  );
}

export { downloadFrom, saveBlob } from "./download";

export function AttachmentList({ files }: { files: FileRef[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="attachment-list" aria-label={t("attachments")}>
      {files.map((file) => (
        <li key={file.id}>
          <FileItem file={file} />
        </li>
      ))}
    </ul>
  );
}
