/** The shapes the training API sends (the generated client types them as open records). */
import { t, type MessageKey } from "../strings";

export type Page<T> = { count: number; page: number; page_size: number; results: T[] };
export type Person = { id: string; name: string; department: string | null };
export type CourseBrief = { id: string; title: string; delivery_mode: string };

export type Course = CourseBrief & {
  description: string;
  provider: string;
  duration_hours: number;
  prerequisites: string;
  is_active: boolean;
  validity_months: number | null;
};

export type CertificateSummary = {
  id: string;
  status: string;
  issued_on: string;
  expires_on: string | null;
  days_left: number | null;
  expiring: boolean;
};

export type Certificate = CertificateSummary & { employee: Person | null; course: CourseBrief };

export type Enrolment = {
  id: string;
  employee: Person | null;
  status: string;
  waitlist_position: number | null;
  attendance: string;
  outcome: string;
  cancel_reason: string;
  session: {
    id: string;
    course: CourseBrief;
    starts_at: string;
    ends_at: string;
    venue: string;
    hours: number;
    status: string;
  };
  certificate: CertificateSummary | null;
};

export type Session = {
  id: string;
  course: CourseBrief;
  starts_at: string;
  ends_at: string;
  venue: string;
  link: string;
  trainer_name: string;
  capacity: number | null;
  seats_left: number | null;
  full: boolean;
  hours: number;
  status: string;
  status_note: string;
  my_enrolment: { id: string; status: string } | null;
  can_request: boolean;
};

export type TrainingRequest = {
  id: string;
  employee: Person | null;
  course: CourseBrief;
  session: { id: string; starts_at: string; status: string } | null;
  reason: string;
  status: string;
  enrolment_id: string | null;
  created_at: string;
};

export const isOnline = (mode: string) => mode === "online";

/** The pill of an enrolment row: where the person stands. */
export function enrolmentLabel(e: Enrolment): string {
  if (e.status === "waitlisted")
    return e.waitlist_position
      ? t("trnStatusWaitlistedAt", { position: e.waitlist_position })
      : t("trnStatusWaitlisted");
  if (e.status === "cancelled")
    return e.session.status === "cancelled" ? t("trnSessionCancelled") : t("trnStatusCancelled");
  if (e.outcome === "completed") return t("trnOutcomeCompleted");
  if (e.outcome === "not_completed") return t("trnOutcomeNotCompleted");
  if (e.attendance === "absent") return t("trnAttendanceAbsent");
  if (e.attendance === "excused") return t("trnAttendanceExcused");
  return t("trnStatusEnrolled");
}

export function enrolmentTone(e: Enrolment): "success" | "neutral" | "warning" | "danger" | "info" {
  if (e.status === "cancelled") return "neutral";
  if (e.status === "waitlisted") return "warning";
  if (e.outcome === "completed") return "success";
  if (e.outcome === "not_completed" || e.attendance === "absent") return "danger";
  return "info";
}

export function requestLabel(status: string): string {
  const key = `trnRequest${status.charAt(0).toUpperCase()}${status.slice(1)}` as MessageKey;
  return [
    "trnRequestSubmitted",
    "trnRequestApproved",
    "trnRequestRejected",
    "trnRequestCancelled",
  ].includes(key)
    ? t(key)
    : status;
}

export const requestTone = (status: string) =>
  status === "approved" ? "success" : status === "submitted" ? "warning" : "neutral";

/** The words of a certificate's badge: its state, or how soon it runs out. */
export function certificateLabel(c: CertificateSummary): string {
  if (c.status === "expired") return t("trnCertExpired");
  if (c.status === "void") return t("trnCertVoid");
  if (c.expiring && c.days_left !== null) {
    if (c.days_left <= 0) return t("trnCertExpiresToday");
    return c.days_left === 1
      ? t("trnCertExpiringOne")
      : t("trnCertExpiring", { days: c.days_left });
  }
  return t("trnCertValid");
}

export function certificateTone(
  c: CertificateSummary,
): "success" | "neutral" | "warning" | "danger" {
  if (c.status === "expired") return "danger";
  if (c.status === "void") return "neutral";
  return c.expiring ? "warning" : "success";
}
