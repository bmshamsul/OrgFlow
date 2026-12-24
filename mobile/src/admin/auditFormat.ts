/** Readable audit entries: day groups, times, one sentence per entry and field changes. Mirrors the
 * helpers of web/src/format.ts (no shared package; keep the two in step). Times are shown in the
 * organization's time zone once it is known (UI review L11); without it, or where the device has
 * no Intl support for the zone, the device's local time is used. */
import type { AuditEntry } from "@orgflow/api-client";

import { hasMessage, t, type MessageKey } from "../strings";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const two = (n: number) => String(n).padStart(2, "0");

let displayZone: string | undefined;

/** Set once /me is known; an unknown zone is ignored. */
export function setDisplayZone(zone: string | null | undefined): void {
  try {
    if (zone) new Intl.DateTimeFormat("en", { timeZone: zone });
    displayZone = zone || undefined;
  } catch {
    displayZone = undefined;
  }
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number; dow: number };

/** The date and time on a wall clock in the display zone. */
function wall(d: Date): Wall {
  if (displayZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: displayZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        weekday: "short",
      }).formatToParts(d);
      const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
      const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
      return {
        year: Number(get("year")),
        month: Number(get("month")) - 1,
        day: Number(get("day")),
        hour: Number(get("hour")),
        minute: Number(get("minute")),
        dow,
      };
    } catch {
      // fall through to the device's clock
    }
  }
  return {
    year: d.getFullYear(),
    month: d.getMonth(),
    day: d.getDate(),
    hour: d.getHours(),
    minute: d.getMinutes(),
    dow: d.getDay(),
  };
}

export function formatTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const w = wall(d);
  return `${two(w.hour)}:${two(w.minute)}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const w = wall(d);
  return `${w.day} ${MONTHS[w.month]} ${w.year}, ${formatTime(value)}`;
}

const dayOf = (d: Date) => {
  const w = wall(d);
  return `${w.year}-${w.month}-${w.day}`;
};

export function dayKey(value: string): string {
  return dayOf(new Date(value));
}

/** "Today", "Yesterday" or "Monday 18 Mar 2024", for grouping feeds by day. */
export function dayLabel(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  const yesterday = new Date(now.getTime() - 24 * 3600 * 1000);
  if (dayOf(date) === dayOf(now)) return t("today");
  if (dayOf(date) === dayOf(yesterday)) return t("yesterday");
  const w = wall(date);
  return `${DAYS[w.dow]} ${w.day} ${MONTHS[w.month]} ${w.year}`;
}

/** "password_reset" as "Password reset". */
export function humanize(code: string): string {
  const text = code.replace(/[._]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Readable name of a permission, derived from its description. */
export function permissionTitle(description: string, code: string): string {
  if (description.trim()) return description.trim().replace(/\.$/, "");
  const last = code.split(".").slice(-2).join(" ").replace(/_/g, " ");
  return last.charAt(0).toUpperCase() + last.slice(1);
}

const NOUNS: Record<string, string> = {
  "people.employee": "employee",
  "organization.department": "department",
  "organization.branch": "branch",
  "accounts.user": "user",
  "accounts.role": "role",
  "accounts.userrole": "assignment",
  "modules.module": "module",
  "modules.feature": "feature",
  "organization.organization": "organization",
  "accounts.authsession": "session",
};

const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(value);

function changed(entry: AuditEntry, field: string): string | null {
  const change = entry.changes[field] as { new?: unknown; old?: unknown } | undefined;
  const value = change?.new ?? change?.old;
  return typeof value === "string" && value ? value : null;
}

export function entityName(entry: AuditEntry, known: Map<string, string>): string | null {
  const direct = known.get(entry.entity_id);
  if (direct) return direct;
  const first = changed(entry, "first_name");
  const last = changed(entry, "last_name");
  if (first || last) return [first, last].filter(Boolean).join(" ");
  const named =
    changed(entry, "name") ??
    changed(entry, "display_name") ??
    changed(entry, "email") ??
    (typeof entry.context.name === "string" ? entry.context.name : null);
  if (named) return named;
  if (entry.entity_id && !isId(entry.entity_id) && /^[a-z_.]+$/.test(entry.entity_id))
    return entry.entity_id;
  return null;
}

/** "Ana Silva added employee Omar Khan". */
export function auditSentence(
  entry: AuditEntry,
  actor: string,
  known: Map<string, string>,
): string {
  const verbKey = `audit.verb.${entry.action}`;
  const verb = hasMessage(verbKey) ? t(verbKey) : entry.action;
  const noun = NOUNS[entry.entity_type];
  const nounKey = noun ? `audit.noun.${noun}` : null;
  const name = entityName(entry, known);
  let target: string;
  if (nounKey && hasMessage(nounKey)) {
    target = name ? `${t(nounKey)} ${name}` : t(`${nounKey}.indef` as MessageKey);
  } else {
    target = name ?? entry.entity_type;
  }
  return t("audit.sentence", { actor, verb, target });
}

export type FieldChange = { field: string; before: string; after: string };

const show = (value: unknown): string =>
  value === null || value === undefined || value === "" ? "—" : String(value);

export function fieldChanges(entry: AuditEntry, names: Map<string, string>): FieldChange[] {
  return Object.entries(entry.changes).map(([field, change]) => {
    const c = (change ?? {}) as { old?: unknown; new?: unknown };
    const resolve = (value: unknown) =>
      typeof value === "string" && names.has(value) ? (names.get(value) as string) : show(value);
    return {
      field: field.replace(/_id$/, "").replace(/_/g, " "),
      before: resolve(c.old),
      after: resolve(c.new),
    };
  });
}

/** Label of an action code ("employee.create" as "Added"). */
export function actionLabel(code: string): string {
  const key = `audit.verb.${code}`;
  const verb = hasMessage(key) ? t(key) : code;
  return verb.charAt(0).toUpperCase() + verb.slice(1);
}
