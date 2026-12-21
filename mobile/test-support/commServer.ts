/** Phase 7 endpoints (announcements, messaging, documents, calendar) for the Android tests, layered
 * on FakeServer through its ``override`` hook (install after the administration handlers). */
import type { FakeServer, Recorded } from "./fakeServer";

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown };

export const COMM_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "announcements", features: ["announcements.announcements"] },
  { key: "messaging", features: ["messaging.direct", "messaging.groups"] },
  { key: "documents", features: ["documents.folders", "documents.sharing"] },
  { key: "calendar", features: ["calendar.events", "calendar.invitations"] },
];

export const ANN_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000a1";
export const CONV_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000c1";
export const GROUP_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000c2";
export const FOLDER_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000d1";
export const SUB_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000d2";
export const DOC_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000d3";
export const EVENT_ID = "0194c4a2-8b1e-7f00-8a3c-0000000000e1";

export const person = (extra: Json = {}): Json => ({
  id: "u2",
  name: "Rina Ahmed",
  employee_id: "e2",
  job_title: "Designer",
  ...extra,
});

export const announcement = (extra: Json = {}): Json => ({
  id: ANN_ID,
  title: "Office closed on Friday",
  excerpt: "The office is closed.",
  status: "published",
  audience: "organization",
  pinned: false,
  requires_acknowledgement: false,
  publish_at: null,
  published_at: "2026-12-17T08:00:00Z",
  expires_at: null,
  is_expired: false,
  author: person({ id: "u9", name: "Hana Khan" }),
  read: true,
  acknowledged: false,
  created_at: "2026-12-17T07:00:00Z",
  body: "The office is closed.\n\n- Back on Saturday\n- Mail goes unanswered",
  targets: [],
  attachments: [],
  read_at: null,
  acknowledged_at: null,
  notified: 12,
  can_edit: false,
  can_publish: false,
  can_unschedule: false,
  can_archive: false,
  can_delete: false,
  can_see_report: false,
  ...extra,
});

export const message = (extra: Json = {}): Json => ({
  id: "m1",
  conversation_id: CONV_ID,
  seq: 1,
  rev: 1,
  sender: person(),
  mine: false,
  body: "Hello there",
  deleted: false,
  removed_by_moderator: false,
  edited_at: null,
  created_at: "2026-12-17T08:00:00Z",
  reply_to: null,
  attachments: [],
  ...extra,
});

export const conversation = (extra: Json = {}): Json => ({
  id: CONV_ID,
  kind: "direct",
  title: "Rina Ahmed",
  peer: person(),
  member_count: 2,
  archived: false,
  muted: false,
  role: "member",
  unread: 0,
  last_message: message(),
  last_activity_at: "2026-12-17T08:00:00Z",
  ...extra,
});

export const conversationDetail = (extra: Json = {}): Json => ({
  id: CONV_ID,
  kind: "direct",
  title: "Rina Ahmed",
  archived: false,
  muted: false,
  role: "member",
  members: [
    { ...person({ id: "u1", name: "Ana Silva" }), role: "member", joined_at: "", muted: false },
    { ...person(), role: "member", joined_at: "", muted: false },
  ],
  can_manage: false,
  can_send: true,
  last_activity_at: "2026-12-17T08:00:00Z",
  created_at: "2026-12-17T08:00:00Z",
  ...extra,
});

export const folder = (extra: Json = {}): Json => ({
  id: FOLDER_ID,
  name: "Company policies",
  parent_id: null,
  department_id: null,
  is_confidential: false,
  access_mode: "own",
  my_level: "edit",
  can_read: true,
  document_count: 1,
  ...extra,
});

export const folderDetail = (extra: Json = {}): Json => ({
  ...folder(),
  path: [{ id: FOLDER_ID, name: "Company policies" }],
  owner: person(),
  can_upload: true,
  can_create_folder: true,
  can_set_access: true,
  can_delete: true,
  entries: [{ kind: "everyone", id: null, name: "", level: "view" }],
  ...extra,
});

export const documentRow = (extra: Json = {}): Json => ({
  id: DOC_ID,
  title: "Leave policy",
  folder_id: FOLDER_ID,
  folder: "Company policies",
  current_number: 2,
  name: "leave-policy.docx",
  content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  size: 20480,
  uploaded_by: person(),
  updated_at: "2026-12-16T09:00:00Z",
  created_at: "2026-12-10T09:00:00Z",
  previewable: false,
  can_download: true,
  ...extra,
});

export const documentDetail = (extra: Json = {}): Json => ({
  ...documentRow(),
  versions: [
    {
      number: 2,
      note: "Fixed a typo",
      uploaded_by: person(),
      created_at: "2026-12-16T09:00:00Z",
      name: "leave-policy.docx",
      content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 20480,
      available: true,
      previewable: false,
      can_download: true,
    },
    {
      number: 1,
      note: "",
      uploaded_by: person(),
      created_at: "2026-12-10T09:00:00Z",
      name: "leave-policy-v1.docx",
      content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 10240,
      available: true,
      previewable: false,
      can_download: true,
    },
  ],
  can_edit: true,
  can_delete: true,
  is_confidential: false,
  path: [{ id: FOLDER_ID, name: "Company policies" }],
  ...extra,
});

export const occurrence = (extra: Json = {}): Json => ({
  id: EVENT_ID,
  title: "Sales meeting",
  location: "Room 2",
  all_day: false,
  start: "2026-12-18T09:00:00Z",
  end: "2026-12-18T10:00:00Z",
  calendar: { kind: "organization", department_id: null, department: null },
  recurrence: "none",
  organizer: person({ id: "u9", name: "Hana Khan" }),
  my_response: null,
  ...extra,
});

export const eventDetail = (extra: Json = {}): Json => ({
  ...occurrence(),
  description: "Weekly numbers",
  recurrence_until: null,
  reminder_minutes: 30,
  time_zone: "UTC",
  my_reminder_minutes: null,
  can_edit: false,
  can_invite: false,
  invitees: [],
  created_at: "2026-12-10T09:00:00Z",
  ...extra,
});

export type CommFake = {
  announcements: Json[];
  managed: Json[];
  annDetail: Json;
  report: Json;
  readers: Json[];
  summary: { unread: number; to_acknowledge: number };
  conversations: Json[];
  convDetail: Json;
  messages: Json[];
  nextSeq: number;
  people: Json[];
  hits: Json[];
  reports: Json[];
  msgSummary: { unread_messages: number; unread_conversations: number };
  folders: Json[];
  subfolders: Json[];
  folderDetail: Json;
  documents: Json[];
  docDetail: Json;
  feed: Json;
  invitations: Json[];
  event: Json;
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installComm(server: FakeServer): CommFake {
  const fake: CommFake = {
    announcements: [announcement()],
    managed: [],
    annDetail: announcement(),
    report: {
      audience: 10,
      read: 6,
      acknowledged: 4,
      requires_acknowledgement: true,
      notified: 10,
      departments: [
        { department_id: "d1", department: "Sales", audience: 10, read: 6, acknowledged: 4 },
      ],
    },
    readers: [],
    summary: { unread: 0, to_acknowledge: 0 },
    conversations: [conversation()],
    convDetail: conversationDetail(),
    messages: [message()],
    nextSeq: 2,
    people: [person()],
    hits: [],
    reports: [],
    msgSummary: { unread_messages: 0, unread_conversations: 0 },
    folders: [folder()],
    subfolders: [],
    folderDetail: folderDetail(),
    documents: [documentRow()],
    docDetail: documentDetail(),
    feed: { time_zone: "UTC", from: "", to: "", events: [], holidays: [], leave: [], tasks: [] },
    invitations: [],
    event: eventDetail(),
    fail: new Map(),
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({ count: rows.length, page: 1, page_size: 20, results: rows });
  const previous = server.override;

  server.override = (r) => {
    const [path = "", query = ""] = r.path.split("?");
    const key = `${r.method} ${path}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const body = (r.body ?? {}) as Json;
    const params = new URLSearchParams(query);
    if (r.method === "POST" && path === "/api/v1/files")
      return {
        status: 201,
        body: { id: "00000000-0000-4000-8000-0000000000f1", name: "plan.pdf", size: 2048 },
      };
    const match = /^\/api\/v1\/(announcements|messaging|documents|calendar)\/?(.*)$/.exec(path);
    if (!match) return previous?.(r);
    const area = match[1];
    const parts = (match[2] ?? "").split("/").filter(Boolean);

    if (area === "announcements") {
      if (parts.length === 0) {
        if (r.method === "GET") {
          const rows = fake.announcements.filter(
            (a) =>
              (!params.get("unread") || a.read === false) &&
              (!params.get("pending") || (a.requires_acknowledgement && !a.acknowledged)),
          );
          return { status: 200, body: page(rows) };
        }
        return { status: 201, body: announcement({ id: "a9", status: "draft", ...body }) };
      }
      if (parts[0] === "summary") return { status: 200, body: fake.summary };
      if (parts[0] === "managed") return { status: 200, body: page(fake.managed) };
      const sub = parts[1];
      if (!sub) {
        if (r.method === "GET") return { status: 200, body: fake.annDetail };
        if (r.method === "DELETE") return { status: 204 };
        return { status: 200, body: { ...fake.annDetail, ...body } };
      }
      if (sub === "report") return { status: 200, body: fake.report };
      if (sub === "readers") return { status: 200, body: page(fake.readers) };
      if (sub === "attachments") return { status: r.method === "POST" ? 201 : 204 };
      const next: Record<string, Json> = {
        read: { read: true },
        acknowledge: { acknowledged: true, acknowledged_at: "2026-12-17T09:00:00Z" },
        publish: { status: body.publish_at ? "scheduled" : "published" },
        unschedule: { status: "draft" },
        archive: { status: "archived" },
      };
      fake.annDetail = { ...fake.annDetail, ...(next[sub] ?? {}) };
      return { status: 200, body: fake.annDetail };
    }

    if (area === "messaging") {
      const head = parts[0];
      if (head === "summary") return { status: 200, body: fake.msgSummary };
      if (head === "people") return { status: 200, body: page(fake.people) };
      if (head === "search") return { status: 200, body: page(fake.hits) };
      if (head === "reports") {
        if (parts[2] === "dismiss") return { status: 200, body: {} };
        return { status: 200, body: page(fake.reports) };
      }
      if (head === "messages") {
        const id = parts[1];
        const sub = parts[2];
        if (sub === "history")
          return {
            status: 200,
            body: [{ id: "h1", body: "Earlier text", edited_at: "2026-12-17T08:30:00Z" }],
          };
        if (sub === "report") return { status: 201, body: {} };
        if (sub === "remove") return { status: 200, body: {} };
        const found = fake.messages.find((m) => m.id === id);
        if (r.method === "DELETE") {
          if (found) {
            Object.assign(found, { deleted: true, body: "", rev: fake.nextSeq });
            fake.nextSeq += 1;
          }
          return { status: 200, body: found };
        }
        if (found) {
          Object.assign(found, {
            body: body.body,
            edited_at: "2026-12-17T09:30:00Z",
            rev: fake.nextSeq,
          });
          fake.nextSeq += 1;
        }
        return { status: 200, body: found };
      }
      if (head === "conversations") {
        if (parts.length === 1) {
          if (r.method === "GET")
            return {
              status: 200,
              body: { server_time: "", next_since: "", results: fake.conversations },
            };
          return {
            status: 201,
            body: conversationDetail({
              id: GROUP_ID,
              kind: body.kind,
              title: body.kind === "group" ? body.title : "Rina Ahmed",
            }),
          };
        }
        const sub = parts[2];
        if (!sub) {
          if (r.method === "GET") return { status: 200, body: fake.convDetail };
          fake.convDetail = { ...fake.convDetail, ...body };
          return { status: 200, body: fake.convDetail };
        }
        if (sub === "messages") {
          if (r.method === "POST") {
            const made = message({
              id: `m${fake.nextSeq}`,
              seq: fake.nextSeq,
              rev: fake.nextSeq,
              mine: true,
              sender: person({ id: "u1", name: "Ana Silva" }),
              body: body.body,
              reply_to: body.reply_to_id
                ? { id: body.reply_to_id, sender: person(), excerpt: "Hello there", deleted: false }
                : null,
            });
            fake.nextSeq += 1;
            fake.messages.push(made);
            return { status: 201, body: made };
          }
          const since = Number(params.get("changed_since") ?? 0);
          const results = since
            ? fake.messages.filter((m) => Number(m.rev) > since)
            : fake.messages;
          const cursor = Math.max(0, ...fake.messages.map((m) => Number(m.rev)));
          return { status: 200, body: { results, has_more: false, cursor } };
        }
        if (sub === "members") return { status: 200, body: fake.convDetail };
        return { status: 200, body: { done: true } };
      }
    }

    if (area === "documents") {
      if (parts[0] === "search") return { status: 200, body: page(fake.documents) };
      if (parts[0] === "folders") {
        if (parts.length === 1) {
          if (r.method === "GET")
            return { status: 200, body: params.get("parent") ? fake.subfolders : fake.folders };
          return {
            status: 201,
            body: folderDetail({ id: SUB_ID, name: body.name, parent_id: body.parent_id }),
          };
        }
        const sub = parts[2];
        if (!sub) {
          if (r.method === "GET") return { status: 200, body: fake.folderDetail };
          if (r.method === "DELETE") return { status: 204 };
          return { status: 200, body: { ...fake.folderDetail, ...body } };
        }
        if (sub === "access") return { status: 200, body: fake.folderDetail };
        if (sub === "documents") {
          if (r.method === "GET") return { status: 200, body: page(fake.documents) };
          return { status: 201, body: documentDetail({ id: "doc9", title: body.title }) };
        }
      }
      if (parts[0] === "documents") {
        const sub = parts[2];
        if (sub === "download") return { status: 200, body: "%PDF-1.4" };
        if (sub === "view") return { status: 200, body: "%PDF-1.4" };
        if (sub === "versions") return { status: 201, body: fake.docDetail };
        if (!sub) {
          if (r.method === "GET") return { status: 200, body: fake.docDetail };
          if (r.method === "DELETE") return { status: 204 };
          return { status: 200, body: { ...fake.docDetail, ...body } };
        }
      }
    }

    if (area === "calendar") {
      if (parts[0] === "invitations") return { status: 200, body: page(fake.invitations) };
      if (parts[0] === "people") return { status: 200, body: page(fake.people) };
      if (parts[0] === "export.ics")
        return { status: 200, body: "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n" };
      if (parts[0] === "events") {
        if (parts.length === 1) {
          if (r.method === "GET") return { status: 200, body: fake.feed };
          return { status: 201, body: eventDetail({ id: "ev9", title: body.title }) };
        }
        const sub = parts[2];
        if (!sub) {
          if (r.method === "GET") return { status: 200, body: fake.event };
          if (r.method === "DELETE") return { status: 204 };
          return { status: 200, body: { ...fake.event, ...body } };
        }
        if (sub === "respond") {
          if (body.response) fake.event = { ...fake.event, my_response: body.response };
          if ("reminder_minutes" in body)
            fake.event = { ...fake.event, my_reminder_minutes: body.reminder_minutes };
          return { status: 200, body: fake.event };
        }
        return { status: 200, body: fake.event };
      }
    }
    return previous?.(r);
  };
  return fake;
}
