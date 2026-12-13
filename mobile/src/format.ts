import type { Me } from "@orgflow/api-client";

import { t } from "./strings";

/** The name shown in greetings: the employee's first name, else the account's display name, else the email. */
export function firstNameOf(me: Me | null): string {
  const full = me?.employee?.full_name || me?.user.display_name || "";
  const first = full.trim().split(/\s+/)[0];
  if (first) return first;
  return me?.user.email.split("@")[0] ?? "";
}

/** The full name for the signed-in person. */
export function fullNameOf(me: Me | null): string {
  return me?.employee?.full_name || me?.user.display_name || me?.user.email || "";
}

export function greetingFor(name: string, date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return t("goodMorning", { name });
  if (hour < 18) return t("goodAfternoon", { name });
  return t("goodEvening", { name });
}

export function dateLine(date: Date = new Date()): string {
  return date.toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" });
}

export function capitalize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

/** "Job title · Department", falling back to the employee code so a row never reads empty. */
export function personDetail(person: {
  job_title: string;
  department: { name: string } | null;
  employee_code: string;
}): string {
  const line = [person.job_title, person.department?.name].filter(Boolean).join(" · ");
  return line || person.employee_code;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03" gives its short name ("Mar") and one-letter initial ("M"). */
export function monthParts(key: string): { name: string; initial: string } {
  const index = Number(key.slice(5, 7)) - 1;
  const name = MONTHS[index] ?? key;
  return { name, initial: name.charAt(0) };
}

/** "2027-01-05" as "5 Jan" (no year; used for upcoming dates). */
export function shortDay(iso: string): string {
  const [, month, day] = iso.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ""}`.trim();
}

/** "2024-03-18" as "18 Mar 2024". */
export function longDay(iso: string | null): string | null {
  if (!iso) return null;
  const [year, month, day] = iso.split("-");
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? ""} ${year}`;
}

/** "just now", "5 minutes ago", "3 days ago", else the date. */
export function relativeTime(isoTime: string, now: Date = new Date()): string {
  const then = new Date(isoTime);
  const seconds = Math.round((now.getTime() - then.getTime()) / 1000);
  if (Number.isNaN(seconds)) return isoTime;
  if (seconds < 60) return t("justNow");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t(minutes === 1 ? "minuteAgo" : "minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t(hours === 1 ? "hourAgo" : "hoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t(days === 1 ? "dayAgo" : "daysAgo", { count: days });
  return then.toISOString().slice(0, 10);
}
