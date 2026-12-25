/** Shapes and small pure helpers of Phase 7 on the phone (announcements, messages, documents,
 * calendar). The generated client types most nested objects as open maps; these are the shapes
 * the server really sends (the same as web/src/commData.ts). */
import { addDays, clock, dateIn, daysBetween, longDate } from "../attendance/model";

export type Page<T> = { count: number; page: number; page_size: number; results: T[] };

export type PersonRef = {
  id: string;
  name: string;
  employee_id: string | null;
  job_title: string;
};

export type Attachment = { id: string; name: string; size: number };

// --- announcements ----------------------------------------------------------------------------

export type AnnouncementStatus = "draft" | "scheduled" | "published" | "archived";
export type TargetKind = "department" | "branch" | "role" | "user";

export type AnnouncementRow = {
  id: string;
  title: string;
  excerpt: string;
  status: AnnouncementStatus;
  audience: "organization" | "targeted";
  pinned: boolean;
  requires_acknowledgement: boolean;
  publish_at: string | null;
  published_at: string | null;
  expires_at: string | null;
  is_expired: boolean;
  author: PersonRef | null;
  read: boolean;
  acknowledged: boolean;
  created_at: string;
};

export type AnnouncementTarget = { kind: TargetKind; id: string; name: string };

export type AnnouncementDetail = AnnouncementRow & {
  body: string;
  targets: AnnouncementTarget[];
  attachments: Attachment[];
  read_at: string | null;
  acknowledged_at: string | null;
  notified: number;
  can_edit: boolean;
  can_publish: boolean;
  can_unschedule: boolean;
  can_archive: boolean;
  can_delete: boolean;
  can_see_report: boolean;
};

export type AnnouncementReport = {
  audience: number;
  read: number;
  acknowledged: number;
  requires_acknowledgement: boolean;
  notified: number;
  departments: {
    department_id: string | null;
    department: string;
    audience: number;
    read: number;
    acknowledged: number;
  }[];
};

export type AnnouncementReader = PersonRef & {
  department: string | null;
  branch: string | null;
  read_at: string | null;
  acknowledged_at: string | null;
};

export type AnnouncementSummary = { unread: number; to_acknowledge: number };

// --- messages ---------------------------------------------------------------------------------

export type ChatMessage = {
  id: string;
  conversation_id: string;
  seq: number;
  rev: number;
  sender: PersonRef | null;
  mine: boolean;
  body: string;
  deleted: boolean;
  removed_by_moderator: boolean;
  edited_at: string | null;
  created_at: string;
  reply_to: {
    id: string | null;
    sender: PersonRef | null;
    excerpt: string;
    deleted: boolean;
    unavailable?: boolean;
  } | null;
  attachments: Attachment[];
};

export type ConversationRow = {
  id: string;
  kind: "direct" | "group";
  title: string;
  peer: PersonRef | null;
  member_count: number;
  archived: boolean;
  muted: boolean;
  role: "member" | "admin";
  unread: number;
  last_message: ChatMessage | null;
  last_activity_at: string;
};

export type Member = PersonRef & { role: "member" | "admin"; joined_at: string; muted: boolean };

export type ConversationDetail = {
  id: string;
  kind: "direct" | "group";
  title: string;
  archived: boolean;
  muted: boolean;
  role: "member" | "admin";
  members: Member[];
  can_manage: boolean;
  can_send: boolean;
  last_activity_at: string;
  created_at: string;
};

export type MessagePage = { results: ChatMessage[]; has_more: boolean; cursor: number };
export type ConversationList = {
  server_time: string;
  next_since: string;
  results: ConversationRow[];
};
export type MessagingSummary = { unread_messages: number; unread_conversations: number };

export type MessageHit = {
  id: string;
  conversation: { id: string; kind: string; title: string };
  sender: PersonRef | null;
  mine: boolean;
  body: string;
  created_at: string;
};

export type MessageReport = {
  id: string;
  status: string;
  reason: string;
  reporter: { name: string } | null;
  created_at: string;
  message: {
    id: string;
    body: string;
    deleted: boolean;
    sender: { name: string } | null;
    written_at: string;
    conversation: { id: string; kind: string; title: string };
  };
};

// --- documents --------------------------------------------------------------------------------

export type FolderRow = {
  id: string;
  name: string;
  parent_id: string | null;
  department_id: string | null;
  is_confidential: boolean;
  access_mode: "inherit" | "own";
  my_level: string;
  can_read: boolean;
  document_count: number;
};

export type AccessKind = "user" | "department" | "branch" | "role" | "everyone";
export type AccessLevel = "view_only" | "view" | "edit" | "manage";
export type AccessEntry = { kind: AccessKind; id: string | null; name: string; level: AccessLevel };

export type FolderDetail = FolderRow & {
  path: { id: string; name: string }[];
  owner: PersonRef | null;
  can_upload: boolean;
  can_create_folder: boolean;
  can_set_access: boolean;
  can_delete: boolean;
  inherited_from?: { id: string; name: string } | null;
  department_default?: { id: string; level: string } | null;
  entries?: AccessEntry[];
};

export type DocumentRow = {
  id: string;
  title: string;
  folder_id: string;
  folder: string | null;
  current_number: number;
  name: string;
  content_type: string;
  size: number;
  uploaded_by: PersonRef | null;
  updated_at: string;
  created_at: string;
  previewable: boolean;
  can_download: boolean;
};

export type DocumentVersion = {
  number: number;
  note: string;
  uploaded_by: PersonRef | null;
  created_at: string;
  name: string;
  content_type: string;
  size: number;
  available: boolean;
  previewable: boolean;
  can_download: boolean;
};

export type DocumentDetail = DocumentRow & {
  versions: DocumentVersion[];
  can_edit: boolean;
  can_delete: boolean;
  is_confidential: boolean;
  path: { id: string; name: string }[];
};

// --- calendar ---------------------------------------------------------------------------------

export type CalendarKind = "personal" | "organization" | "department";
export type Recurrence = "none" | "daily" | "weekly" | "monthly";
export type Answer = "accepted" | "declined" | "tentative";

export type Occurrence = {
  id: string;
  title: string;
  location: string;
  all_day: boolean;
  start: string;
  end: string;
  start_date?: string;
  end_date?: string;
  calendar: { kind: CalendarKind; department_id: string | null; department: string | null };
  recurrence: Recurrence;
  organizer: PersonRef | null;
  my_response: "pending" | Answer | null;
};

export type CalendarFeed = {
  time_zone: string;
  from: string;
  to: string;
  events: Occurrence[];
  holidays: { date: string; name: string }[];
  leave: {
    employee_id: string;
    name: string;
    start_date: string;
    end_date: string;
    half_day?: boolean;
    label: string;
  }[];
  tasks: { id: string; title: string; due_on: string; due_time?: string | null; link?: string }[];
};

export type CalendarEvent = Occurrence & {
  /** Set when another module keeps the event (an interview): read-only, with a way back. */
  source?: { module: string; link: string } | null;
  description: string;
  recurrence_until: string | null;
  reminder_minutes: number | null;
  time_zone: string;
  my_reminder_minutes: number | null;
  can_edit: boolean;
  can_invite: boolean;
  invitees: (PersonRef & { response: string; responded_at: string | null })[];
  created_at: string;
};

export type Invitation = Occurrence & { response: string };

// --- text -------------------------------------------------------------------------------------

/** Paragraphs and bullet lists of an announcement text (no markup is ever interpreted). */
export type Block = { type: "p"; text: string } | { type: "ul"; items: string[] };

export function textBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of text.replace(/\r\n/g, "\n").split(/\n{2,}/)) {
    const lines = chunk.split("\n").filter((line) => line.trim() !== "");
    if (lines.length === 0) continue;
    let list: string[] = [];
    let paragraph: string[] = [];
    const flush = () => {
      if (paragraph.length) blocks.push({ type: "p", text: paragraph.join("\n") });
      if (list.length) blocks.push({ type: "ul", items: list });
      paragraph = [];
      list = [];
    };
    for (const line of lines) {
      if (/^\s*- /.test(line)) {
        if (paragraph.length) flush();
        list.push(line.replace(/^\s*- /, ""));
      } else {
        if (list.length) flush();
        paragraph.push(line);
      }
    }
    flush();
  }
  return blocks;
}

// --- time in the organization's zone ------------------------------------------------------------

/** Minutes the zone is ahead of UTC at the given moment. */
export function zoneOffsetMinutes(zone: string, at: number): number {
  const parts: Record<string, string> = {};
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-GB", {
      timeZone: zone || "UTC",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return 0;
  }
  for (const part of format.formatToParts(new Date(at))) parts[part.type] = part.value;
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - (at - (at % 1000))) / 60000);
}

/** "2026-12-18" and "09:30" typed in the organization zone, as an ISO moment with its offset. */
export function localToIso(day: string, time: string, zone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const clockMatch = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match || !clockMatch) return "";
  const wall = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(clockMatch[1]),
    Number(clockMatch[2]),
  );
  let offset = zoneOffsetMinutes(zone, wall);
  offset = zoneOffsetMinutes(zone, wall - offset * 60000);
  return new Date(wall - offset * 60000).toISOString();
}

/** An ISO moment as its day and "HH:MM" on the wall clock of the organization zone. */
export function isoToParts(
  value: string | null | undefined,
  zone: string,
): { day: string; time: string } {
  if (!value) return { day: "", time: "" };
  if (Number.isNaN(new Date(value).getTime())) return { day: "", time: "" };
  const time = clock(value, zone);
  return { day: dateIn(value, zone), time: time === "—" ? "" : time };
}

/** "Mon 15 Dec 2026, 09:30". */
export function momentText(value: string | null | undefined, zone: string): string {
  if (!value) return "";
  return `${longDate(dateIn(value, zone))}, ${clock(value, zone)}`;
}

// --- the calendar -----------------------------------------------------------------------------

export function range(from: string, to: string): string[] {
  const out: string[] = [];
  for (let i = 0, n = daysBetween(from, to); i <= n; i += 1) out.push(addDays(from, i));
  return out;
}

/** The days an occurrence touches, in the organization zone. */
export function occurrenceDays(o: Occurrence, zone: string): string[] {
  if (o.all_day && o.start_date) return range(o.start_date, o.end_date ?? o.start_date);
  const first = dateIn(o.start, zone);
  const startAt = new Date(o.start).getTime();
  const endAt = new Date(o.end).getTime();
  const lastMoment = endAt > startAt ? new Date(endAt - 1) : new Date(endAt);
  const last = dateIn(lastMoment.toISOString(), zone);
  return range(first, last < first ? first : last);
}

/** "09:00 – 10:30"; empty for an all-day event. */
export function timeText(o: Occurrence, zone: string): string {
  if (o.all_day) return "";
  const a = clock(o.start, zone);
  const b = clock(o.end, zone);
  return a === b ? a : `${a} – ${b}`;
}

export type DayItems = {
  events: Occurrence[];
  holidays: string[];
  leave: CalendarFeed["leave"];
  tasks: CalendarFeed["tasks"];
};

/** Everything of a feed placed on its days. */
export function byDay(feed: CalendarFeed | null | undefined, zone: string): Map<string, DayItems> {
  const map = new Map<string, DayItems>();
  const slot = (day: string): DayItems => {
    let found = map.get(day);
    if (!found) {
      found = { events: [], holidays: [], leave: [], tasks: [] };
      map.set(day, found);
    }
    return found;
  };
  if (!feed) return map;
  for (const e of feed.events) for (const day of occurrenceDays(e, zone)) slot(day).events.push(e);
  for (const h of feed.holidays) slot(h.date).holidays.push(h.name);
  for (const l of feed.leave)
    for (const day of range(l.start_date, l.end_date)) slot(day).leave.push(l);
  for (const task of feed.tasks) slot(task.due_on).tasks.push(task);
  for (const items of map.values())
    items.events.sort(
      (a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start),
    );
  return map;
}

export const REMINDERS = [0, 5, 10, 15, 30, 60, 120, 1440];

/** What the person shares among the audience kinds a scope may reach. */
export const hasScope = (scopes: string[] | undefined, scope: string): boolean =>
  Boolean(scopes?.includes(scope));
