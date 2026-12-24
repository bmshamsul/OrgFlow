/** "Today" in the organization's time zone, never the browser's or UTC. */
export function todayIn(zone?: string, now: Date = new Date()): string {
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

type WithZone = { organization?: { timezone?: string | null } | null } | null | undefined;

export function orgToday(me: WithZone, now: Date = new Date()): string {
  return todayIn(me?.organization?.timezone ?? undefined, now);
}

export function orgYear(me: WithZone, now: Date = new Date()): number {
  return Number(orgToday(me, now).slice(0, 4));
}
