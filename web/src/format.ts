/** Small formatting helpers shared by pages (dates, relative time, initials, audit sentences). */
import type { AuditEntry } from "@orgflow/api-client";

import { hasMessage, t, type MessageKey } from "./strings";

const locale = () => (typeof document !== "undefined" && document.documentElement.lang) || "en";

export function initials(name: string): string {
  const parts = name
    .replace(/@.*$/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  return ((first[0] ?? "") + (last[0] ?? "")).toUpperCase();
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(date);
}

/** Times are shown in the organization's time zone (UI review L11), set once /me is known; the
 * browser's zone applies until then and when the organization has none. */
let displayZone: string | undefined;

export function setDisplayZone(zone: string | null | undefined): void {
  try {
    if (zone) new Intl.DateTimeFormat("en", { timeZone: zone });
    displayZone = zone || undefined;
  } catch {
    displayZone = undefined;
  }
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value || Number.isNaN(new Date(value).getTime())) return "—";
  return new Intl.DateTimeFormat(locale(), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: displayZone,
  }).format(new Date(value));
}

export function formatTime(value: string): string {
  return new Intl.DateTimeFormat(locale(), { timeStyle: "short", timeZone: displayZone }).format(
    new Date(value),
  );
}

export function formatLongDate(date: Date): string {
  return new Intl.DateTimeFormat(locale(), { dateStyle: "full", timeZone: displayZone }).format(
    date,
  );
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

export function relativeTime(value: string, now = Date.now()): string {
  const seconds = Math.round((new Date(value).getTime() - now) / 1000);
  const formatter = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return formatter.format(Math.round(seconds / size), unit);
  }
  return t("justNow");
}

/** "Today", "Yesterday" or a long date, for grouping feeds by day. */
export function dayLabel(value: string, now = new Date()): string {
  const date = new Date(value);
  // Days are counted in the organization's zone, the same one the times are shown in.
  const key = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: displayZone }).format(d); // 2026-12-24
  const yesterday = new Date(now.getTime() - 24 * 3600 * 1000);
  if (key(date) === key(now)) return t("today");
  if (key(date) === key(yesterday)) return t("yesterday");
  return new Intl.DateTimeFormat(locale(), { dateStyle: "full", timeZone: displayZone }).format(
    date,
  );
}

export function dayKey(value: string): string {
  const d = new Date(value);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** Readable name of a permission, derived from its description ("View users" stays as is). */
export function permissionTitle(description: string, code: string): string {
  if (description.trim()) return description.trim().replace(/\.$/, "");
  const last = code.split(".").slice(-2).join(" ").replace(/_/g, " ");
  return last.charAt(0).toUpperCase() + last.slice(1);
}

export function humanize(code: string): string {
  const text = code.replace(/[._]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// --- audit sentences -----------------------------------------------------------------------------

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

export function auditSentence(
  entry: AuditEntry,
  actor: string,
  known: Map<string, string>,
): string {
  const verbKey = `audit.verb.${entry.action}`;
  const verb = hasMessage(verbKey) ? t(verbKey) : entry.action;
  const noun = NOUNS[entry.entity_type];
  const nounKey = noun ? (`audit.noun.${noun}` as MessageKey) : null;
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

/** Readable module name from its key (known modules; any other key is shown as is). */
export function moduleLabel(key: string): string {
  const messageKey = `module.${key}`;
  return hasMessage(messageKey) ? t(messageKey) : key;
}
