import type { Me } from "@orgflow/api-client";

import { useSession } from "./SessionContext";

/** "Today" (YYYY-MM-DD) in the organization's time zone, never the phone's or UTC. */
export function todayIn(zone?: string | null, now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zone || undefined,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function orgToday(me: Me | null | undefined, now: Date = new Date()): string {
  return todayIn(me?.organization?.timezone, now);
}

export function useOrgToday(): string {
  const { me } = useSession();
  return orgToday(me);
}

/** Like useOrgToday, but falls back to the phone's zone outside a signed-in session (shared widgets). */
export function useOrgTodayOrLocal(): string {
  try {
    return useOrgToday();
  } catch {
    return todayIn(undefined);
  }
}

/** The calendar day of a YYYY-MM-DD string as a local Date (noon, so no zone can shift it). */
export function dayAsDate(day: string): Date {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}
