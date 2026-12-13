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
