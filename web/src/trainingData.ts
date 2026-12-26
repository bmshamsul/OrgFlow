/** Training: the shapes the server sends and the helpers the pages share. The generated client
 * types these bodies as free-form maps, so the real shapes are written here; calls go through
 * ``rapi`` (session cookie and CSRF token as everywhere else). */
import type { Me } from "@orgflow/api-client";

import type { FileRef } from "./components/FileViewer";
import { featureOn, moduleOn } from "./permissions";
import { rapi } from "./recruitData";
import { useSession } from "./session";
import { t, type MessageKey } from "./strings";

export { rapi };
export { queryString, type Page } from "./recruitData";

export const CATALOGUE_MANAGE = "training.catalogue.manage";
export const ENROL = "training.enrolment.manage";
export const REPORT = "training.report.view";

export type Person = { id: string; name: string; department: string | null };
export type CourseBrief = { id: string; title: string; delivery_mode: string };
export type Course = {
  id: string;
  title: string;
  description: string;
  provider: string;
  delivery_mode: "in_person" | "online";
  duration_hours: string | number;
  /** Only for people who hold the catalogue or enrolment right. */
  cost: string | null;
  currency: string;
  prerequisites: string;
  is_active: boolean;
  validity_months: number | null;
};
export type Session = {
  id: string;
  course: CourseBrief;
  starts_at: string;
  ends_at: string;
  venue: string;
  link: string;
  trainer_name: string;
  trainer_employee_id: string | null;
  capacity: number | null;
  enrolled_count: number;
  waitlist_count: number;
  seats_left: number | null;
  full: boolean;
  enrol_deadline: string | null;
  hours: string | number;
  status: "scheduled" | "completed" | "cancelled";
  status_note: string;
  my_enrolment: { id: string; status: string } | null;
  can_request: boolean;
};
export type CertSummary = {
  id: string;
  status: "valid" | "expired" | "void";
  issued_on: string;
  expires_on: string | null;
  days_left: number | null;
  expiring: boolean;
};
export type Enrolment = {
  id: string;
  employee: Person | null;
  status: "enrolled" | "waitlisted" | "cancelled";
  waitlist_position: number | null;
  attendance: string;
  outcome: string;
  score: string | number | null;
  feedback: string;
  queued_at: string;
  outcome_at: string | null;
  cancel_reason: string;
  session: {
    id: string;
    course: CourseBrief;
    starts_at: string;
    ends_at: string;
    venue: string;
    hours: string | number;
    status: string;
  };
  certificate: CertSummary | null;
};
export type Certificate = CertSummary & {
  employee: Person | null;
  course: CourseBrief;
  files: FileRef[];
};
export type TrainingRequest = {
  id: string;
  employee: Person | null;
  course: CourseBrief;
  session: { id: string; starts_at: string; status: string } | null;
  reason: string;
  status: "submitted" | "approved" | "rejected" | "cancelled";
  approval_request_id: string | null;
  enrolment_id: string | null;
  decided_at: string | null;
  created_at: string;
};
export type EnrolResult = {
  enrolled: string[];
  waitlisted: string[];
  skipped: { employee_id: string; reason: string }[];
};
export type ReportRow = {
  group: { id: string | null; name: string };
  places: number;
  held: number;
  completed: number;
  hours: string;
  completion_rate: number | null;
};
export type Report = {
  from: string;
  to: string;
  group: "employee" | "department";
  rows: ReportRow[];
  totals: {
    people: number;
    places: number;
    held: number;
    completed: number;
    hours: string;
    completion_rate: number | null;
  };
  certificates: {
    expiring_count: number;
    expired_count: number;
    expiring: {
      id: string;
      employee: { id: string; name: string };
      course: string;
      expires_on: string | null;
      days_left: number | null;
    }[];
  };
};

export const trainOn = (me: Me | null | undefined, feature?: string): boolean =>
  moduleOn(me, "training") && (feature ? featureOn(me, "training", feature) : true);

export function useTrainOn(feature = "catalogue"): boolean {
  const { me } = useSession();
  return trainOn(me, feature);
}

const label = (prefix: string, value: string) => t(`${prefix}.${value}` as MessageKey);
export const enrolmentStatusLabel = (value: string) => label("trnStatus", value);
export const sessionStatusLabel = (value: string) => label("trnSession", value);
export const requestStatusLabel = (value: string) => label("trnRequest", value);
export const attendanceLabel = (value: string) => label("trnAttendance", value);
export const outcomeLabel = (value: string) => label("trnOutcome", value);
export const certStatusLabel = (value: string) => label("trnCert", value);
export const modeLabel = (value: string) => label("trnMode", value);

export const enrolmentTone = (status: string): "success" | "neutral" | "warning" | "danger" =>
  status === "enrolled" ? "success" : status === "waitlisted" ? "warning" : "neutral";
export const sessionTone = (status: string): "success" | "neutral" | "warning" | "danger" =>
  status === "scheduled" ? "success" : status === "completed" ? "neutral" : "danger";
export const requestTone = (status: string): "success" | "neutral" | "warning" | "danger" =>
  status === "approved"
    ? "success"
    : status === "submitted"
      ? "warning"
      : status === "rejected"
        ? "danger"
        : "neutral";

/** What a certificate's life looks like in words ("Expires in 12 days"). */
export function certificateNote(c: CertSummary, formatDate: (value: string) => string): string {
  if (c.status === "void") return certStatusLabel("void");
  if (!c.expires_on) return t("trnNoExpiry");
  if (c.status === "expired" || (c.days_left !== null && c.days_left < 0)) {
    return t("trnExpiredOn", { date: formatDate(c.expires_on) });
  }
  if (c.days_left === 0) return t("trnExpiresToday");
  if (c.expiring && c.days_left !== null) return t("trnExpiresIn", { days: c.days_left });
  return t("trnValidUntil", { date: formatDate(c.expires_on) });
}

export const hoursText = (value: string | number | null | undefined): string => {
  const n = Number(value);
  if (value === null || value === undefined || value === "" || Number.isNaN(n)) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "");
};

export const percentText = (rate: number | null | undefined): string =>
  rate === null || rate === undefined ? t("trnNoRate") : `${(rate * 100).toFixed(1)}%`;

/** A session's seats in words: "3 of 10 places left", or "Full". */
export function seatsText(session: Session): string {
  if (session.capacity === null) {
    return t("trnPlacesUnlimited", { taken: session.enrolled_count });
  }
  if (session.full) return t("trnFull");
  return t("trnPlacesLeft", { left: session.seats_left ?? 0, capacity: session.capacity });
}
