/** Small pieces shared by the leave, approval and notification screens. */
import { Download, Paperclip } from "lucide-react";
import { useId, useState, type TextareaHTMLAttributes } from "react";

import { ApiError, apiFetch } from "../api";
import { t, type MessageKey } from "../strings";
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
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        rows={3}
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

function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Saves a blob under a name through a temporary link (the file never leaves the page). */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Downloads through the API client's transport so the session cookie and CSRF rules apply. */
export async function downloadFrom(path: string, name: string): Promise<void> {
  const response = await apiFetch(`${window.location.origin}${path}`);
  if (!response.ok) throw new ApiError(response.status, `HTTP_${response.status}`, "");
  saveBlob(await response.blob(), name);
}

export function AttachmentList({ files }: { files: { id: string; name: string; size: number }[] }) {
  const [failed, setFailed] = useState(false);
  if (files.length === 0) return null;
  return (
    <div>
      <ul className="attachment-list" aria-label={t("attachments")}>
        {files.map((file) => (
          <li key={file.id}>
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setFailed(false);
                downloadFrom(`/api/v1/files/${file.id}`, file.name).catch(() => setFailed(true));
              }}
            >
              <Paperclip size={14} aria-hidden="true" />
              {file.name}
              <span className="muted"> ({sizeText(file.size)})</span>
              <Download size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p role="alert" className="field-error">
          {t("downloadFailed")}
        </p>
      ) : null}
    </div>
  );
}
