/** Shapes, loaders and small helpers shared by the Phase 7 screens (announcements, messaging,
 * documents, calendar). The API types most nested objects as free-form maps; these are the shapes
 * it sends. */
import { announcementsSummary, calendarInvitations, messagingSummary } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { call } from "./api";
import { can } from "./permissions";
import { useSession } from "./session";
import { as, isOn, type Attachment } from "./workData";

export { as };
export type { Page } from "./workData";

// --- gating ---------------------------------------------------------------------------------------

export const announcementsOn = (me: Parameters<typeof isOn>[0]) =>
  isOn(me, "announcements", "announcements");
export const messagingOn = (me: Parameters<typeof isOn>[0]) =>
  isOn(me, "messaging") && can(me, "messaging.message.send");
export const groupsOn = (me: Parameters<typeof isOn>[0]) =>
  isOn(me, "messaging", "groups") && can(me, "messaging.group.create");
export const documentsOn = (me: Parameters<typeof isOn>[0]) => isOn(me, "documents", "folders");
export const calendarOn = (me: Parameters<typeof isOn>[0]) => isOn(me, "calendar", "events");
export const invitationsOn = (me: Parameters<typeof isOn>[0]) =>
  isOn(me, "calendar", "invitations");

export const mayWriteAnnouncements = (me: Parameters<typeof can>[0]) =>
  can(me, "announcements.announcement.publish");
export const mayManageAnnouncements = (me: Parameters<typeof can>[0]) =>
  ["publish", "manage"].some((x) => can(me, `announcements.announcement.${x}`)) ||
  can(me, "announcements.report.view");

export function useCommOn() {
  const { me } = useSession();
  return {
    announcements: announcementsOn(me),
    messaging: messagingOn(me),
    documents: documentsOn(me),
    calendar: calendarOn(me),
  };
}

// --- shapes ---------------------------------------------------------------------------------------

export type PersonRef = {
  id: string;
  name: string;
  employee_id: string | null;
  job_title: string;
};

export type AnnouncementRow = {
  id: string;
  title: string;
  excerpt: string;
  status: "draft" | "scheduled" | "published" | "archived";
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

export type AnnouncementTarget = {
  kind: "department" | "branch" | "role" | "user";
  id: string;
  name: string;
};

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

export type MessagePage = { results: ChatMessage[]; has_more: boolean; cursor: number };
export type ConversationList = {
  server_time: string;
  next_since: string;
  results: ConversationRow[];
};

export type MessageHit = {
  id: string;
  conversation: { id: string; kind: string; title: string };
  sender: PersonRef | null;
  mine: boolean;
  body: string;
  created_at: string;
};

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

export type AccessEntry = {
  kind: "user" | "department" | "branch" | "role" | "everyone";
  id: string | null;
  name: string;
  level: "view" | "edit" | "manage";
};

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
  my_level: string;
  can_edit: boolean;
  can_delete: boolean;
  is_confidential: boolean;
  path: { id: string; name: string }[];
};

export type CalendarKind = "personal" | "organization" | "department";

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
  recurrence: "none" | "daily" | "weekly" | "monthly";
  organizer: PersonRef | null;
  my_response: "pending" | "accepted" | "declined" | "tentative" | null;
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
  /** Set when another module keeps the event (an interview): read-only here, with a way back. */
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

// --- polling --------------------------------------------------------------------------------------

/** True while the browser tab is on screen. */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(
    typeof document === "undefined" || document.visibilityState !== "hidden",
  );
  useEffect(() => {
    const change = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  return visible;
}

/** Milliseconds between polls: fast while the tab is visible, slow in the background. */
export function usePollInterval(visibleMs: number, hiddenMs: number): number {
  return usePageVisible() ? visibleMs : hiddenMs;
}

export const THREAD_POLL_MS = 5_000;
export const THREAD_POLL_HIDDEN_MS = 30_000;
export const LIST_POLL_MS = 15_000;
export const LIST_POLL_HIDDEN_MS = 60_000;

export function useAnnouncementsSummary(enabled: boolean) {
  const interval = usePollInterval(60_000, 120_000);
  return useQuery({
    enabled,
    queryKey: ["announcements", "summary"],
    queryFn: () => call(announcementsSummary()),
    refetchInterval: interval,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}

export function useMessagingSummary(enabled: boolean) {
  const interval = usePollInterval(LIST_POLL_MS, LIST_POLL_HIDDEN_MS);
  return useQuery({
    enabled,
    queryKey: ["messaging", "summary"],
    queryFn: () => call(messagingSummary()),
    refetchInterval: interval,
    refetchOnWindowFocus: "always",
    staleTime: 0,
  });
}

export function usePendingInvitations(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["calendar", "invitations", "pending-count"],
    queryFn: () => call(calendarInvitations({ query: { response: "pending", page_size: 1 } })),
    select: (page) => (page as { count: number }).count,
    refetchInterval: 120_000,
    staleTime: 30_000,
  });
}

// --- times in the organization zone ---------------------------------------------------------------

/** Minutes the zone is ahead of UTC at the given moment. */
export function zoneOffsetMinutes(zone: string, at: number): number {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at)))
    parts[part.type] = part.value;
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

/** "2026-12-18T09:30" typed in the organization zone as an ISO moment with its offset. */
export function localToIso(local: string, zone: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!match) return "";
  const [, y, mo, d, h, mi] = match.map(Number) as [number, number, number, number, number, number];
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let offset = zoneOffsetMinutes(zone, wall);
  offset = zoneOffsetMinutes(zone, wall - offset * 60000);
  return new Date(wall - offset * 60000).toISOString();
}

/** An ISO moment as "2026-12-18T09:30" on the wall clock of the organization zone. */
export function isoToLocal(value: string | null | undefined, zone: string): string {
  if (!value) return "";
  const at = new Date(value).getTime();
  if (Number.isNaN(at)) return "";
  const shifted = new Date(at + zoneOffsetMinutes(zone, at) * 60000);
  return shifted.toISOString().slice(0, 16);
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** An upload limit for a hint: whole megabytes where it is one ("100 MB"). */
export function sizeLimit(bytes: number): string {
  const megabytes = bytes / 1024 / 1024;
  return `${Number.isInteger(megabytes) ? megabytes : megabytes.toFixed(1)} MB`;
}

/** Splits an announcement or message text into paragraphs and bullet lists (no HTML is ever built). */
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
