/** Notifications, approvals and leave endpoints for the Phase 2 tests, layered on FakeServer
 * through its ``override`` hook (after the administration handlers, when both are installed).
 * Assertions read ``fake.calls``. */
import type { FakeServer, Recorded } from "./fakeServer";

type Reply = { status: number; body?: unknown };
type Json = Record<string, unknown>;

const failure = (status: number, code: string, message: string, details: Json[] = []) => ({
  status,
  body: { error: { code, message, details, request_id: "r" } },
});

export const ENABLED_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "notifications", features: ["notifications.in-app"] },
  { key: "approvals", features: [] },
  {
    key: "leave",
    features: ["leave.types", "leave.applications", "leave.balances", "leave.reports"],
  },
];

export const leaveType = (id: string, name: string, extra: Json = {}): Json => ({
  id,
  name,
  code: name.slice(0, 3).toUpperCase(),
  paid: true,
  annual_days: "18.00",
  carry_forward_max: "5.00",
  allows_half_day: false,
  allow_negative: false,
  requires_attachment: false,
  color: 0,
  is_active: true,
  ...extra,
});

export const balance = (type: Json, extra: Json = {}): Json => ({
  leave_type: { id: type.id, name: type.name, code: type.code, color: type.color, paid: true },
  year: 2026,
  entitlement: "18.00",
  carried: "0.00",
  used: "2.00",
  adjusted: "0.00",
  available: "16.00",
  ...extra,
});

export const application = (id: string, extra: Json = {}): Json => ({
  id,
  employee: { id: "e1", employee_code: "E00001", full_name: "Ana Silva" },
  leave_type: { id: "t1", name: "Annual", code: "ANN", color: 0, paid: true },
  start_date: "2026-12-21",
  end_date: "2026-12-22",
  half_day: false,
  days: "2.00",
  reason: "Family trip",
  status: "pending",
  attachments: [],
  approval_request_id: "ar1",
  is_notice: false,
  resubmission_of: null,
  created_at: "2026-12-14T08:00:00Z",
  can_cancel: true,
  can_resubmit: false,
  ...extra,
});

export const approvalRow = (id: string, extra: Json = {}): Json => ({
  id,
  subject_module: "leave",
  subject_type: "leave.application",
  title: "Leave request from Ben Okoye",
  summary: "Annual, 21 Dec to 22 Dec 2026 (2 days)",
  status: "pending",
  current_level: 1,
  created_at: "2026-12-14T08:00:00Z",
  decided_at: null,
  requested_by: { id: "u9", name: "Ben Okoye" },
  requester: { id: "e9", name: "Ben Okoye" },
  is_notice: false,
  ...extra,
});

export const approvalDetail = (id: string, extra: Json = {}): Json => ({
  ...approvalRow(id),
  subject_id: "a1",
  levels: [{ order: 1, name: "Line manager", rule: "line_manager" }],
  is_requester: false,
  is_notice: false,
  requester: { id: "e9", name: "Ben Okoye" },
  can_decide: true,
  decide_as: "approver",
  can_cancel: false,
  resubmission_of: null,
  steps: [
    {
      level: 1,
      approver: { id: "u1", name: "Ana" },
      decided_as: "approver",
      escalated_from: null,
      escalation_reason: "",
      decision: null,
      closed: false,
      comment: "",
      decided_at: null,
    },
  ],
  comments: [],
  subject: {
    fields: [
      { key: "employee", label: "Employee", value: "Ben Okoye" },
      { key: "leave_type", label: "Leave type", value: "Annual" },
      { key: "days", label: "Days", value: "2" },
    ],
    attachments: [],
  },
  ...extra,
});

export type LeaveFake = {
  unread: number;
  notifications: Json[];
  inbox: Json[];
  /** Open requests of people below the user (``scope=team``). */
  team: Json[];
  history: Json[];
  /** The preview says the leave is recorded as a notice (nobody is asked). */
  noticeOnly: boolean;
  details: Record<string, Json>;
  workflows: Json[];
  types: Json[];
  holidays: Json[];
  balances: Json[];
  myApplications: Json[];
  applications: Json[];
  applicationDetails: Record<string, Json>;
  calendar: Json[];
  ledger: Json[];
  report: Json;
  csv: string;
  /** Problems the preview should report (empty: the request is possible). */
  problems: Json[];
  users: Json[];
  /** Files the server holds, by ID (uploads add to it; downloads read from it). */
  files: Record<string, { name: string; size: number; content: string }>;
  /** The name the server gives the next upload. */
  uploadName: string;
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installLeave(server: FakeServer): LeaveFake {
  const annual = leaveType("t1", "Annual", { code: "ANN", allows_half_day: true });
  const fake: LeaveFake = {
    unread: 0,
    notifications: [],
    inbox: [],
    team: [],
    history: [],
    noticeOnly: false,
    details: {},
    workflows: [
      {
        id: null,
        key: "leave.application",
        subject_type: "leave.application",
        subject_module: "leave",
        name: "Leave approval",
        is_active: true,
        is_default: true,
        updated_at: null,
        notice_only_role_ids: [],
        notice_only_roles: [],
        levels: [
          {
            order: 1,
            approver_rule: "line_manager",
            rule_param: "",
            name: "Line manager",
            rule_label: "",
            rule_name: "The requester's line manager",
          },
        ],
      },
    ],
    types: [annual],
    holidays: [],
    balances: [balance(annual)],
    myApplications: [],
    applications: [],
    applicationDetails: {},
    calendar: [],
    ledger: [],
    report: {
      from: "2026-01-01",
      to: "2026-12-14",
      status: "approved",
      rows: [],
      total_days: "0.00",
    },
    csv: "Department,Leave type,Days,Applications\r\n",
    problems: [],
    users: [],
    files: {},
    uploadName: "certificate.pdf",
    fail: new Map(),
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({ count: rows.length, page: 1, page_size: 25, results: rows });
  let counter = 500;
  const previous = server.override;

  server.override = (r) => {
    const key = `${r.method} ${r.path.split("?")[0]}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const path = r.path.split("?")[0] ?? "";
    const query = new URLSearchParams(r.path.split("?")[1]);
    const body = (r.body ?? {}) as Json;
    const find = (rows: Json[], id: string | undefined) => rows.find((x) => x.id === id);

    const stored = /^\/api\/v1\/files\/([^/]+)$/.exec(path)?.[1];
    if (r.method === "GET" && stored) {
      const file = fake.files[stored];
      return file
        ? { status: 200, body: file.content }
        : failure(404, "NOT_FOUND", "The file was not found.");
    }
    if (r.method === "POST" && path === "/api/v1/files") {
      // The body is multipart text: the file part and the purpose.
      if (!r.text?.includes('name="file"') || !r.text.includes("leave.attachment"))
        return failure(400, "VALIDATION_ERROR", "Bad upload");
      counter += 1;
      const id = `f${counter}`;
      const name = fake.uploadName;
      fake.files[id] = { name, size: 2048, content: "file-bytes" };
      return { status: 201, body: { id, name, size: 2048, content_type: "application/pdf" } };
    }

    if (r.method === "GET") {
      if (path === "/api/v1/notifications/unread-count")
        return { status: 200, body: { count: fake.unread } };
      if (path === "/api/v1/notifications") {
        const rows =
          query.get("unread") === "true"
            ? fake.notifications.filter((n) => n.read_at === null)
            : fake.notifications;
        return { status: 200, body: page(rows) };
      }
      if (path === "/api/v1/approvals/inbox") {
        const team = query.get("scope") === "team";
        return {
          status: 200,
          body: { ...page(team ? fake.team : fake.inbox), team_count: fake.team.length },
        };
      }
      if (path === "/api/v1/approvals/history") return { status: 200, body: page(fake.history) };
      const detail = /^\/api\/v1\/approvals\/requests\/([^/]+)$/.exec(path)?.[1];
      if (detail)
        return fake.details[detail]
          ? { status: 200, body: fake.details[detail] }
          : failure(404, "NOT_FOUND", "Not found");
      if (path === "/api/v1/approvals/workflows") return { status: 200, body: fake.workflows };
      const workflow = /^\/api\/v1\/approvals\/workflows\/([^/]+)$/.exec(path)?.[1];
      if (workflow) {
        const found = fake.workflows.find((w) => w.key === workflow);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (path === "/api/v1/leave/types") return { status: 200, body: fake.types };
      const type = /^\/api\/v1\/leave\/types\/([^/]+)$/.exec(path)?.[1];
      if (type) {
        const found = find(fake.types, type);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (path === "/api/v1/leave/holidays") return { status: 200, body: fake.holidays };
      if (path === "/api/v1/leave/me/balances") return { status: 200, body: fake.balances };
      if (path === "/api/v1/leave/me/applications")
        return { status: 200, body: page(fake.myApplications) };
      // The printable PDF of an application is answered with some bytes.
      if (/^\/api\/v1\/leave\/(me\/)?applications\/[^/]+\/pdf$/.test(path))
        return { status: 200, body: { pdf: true } };
      const mine = /^\/api\/v1\/leave\/me\/applications\/([^/]+)$/.exec(path)?.[1];
      if (mine) {
        const found = fake.applicationDetails[mine] ?? find(fake.myApplications, mine);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (path === "/api/v1/leave/applications") {
        const status = query.get("status");
        const rows = status
          ? fake.applications.filter((a) => a.status === status)
          : fake.applications;
        return { status: 200, body: page(rows) };
      }
      const scoped = /^\/api\/v1\/leave\/applications\/([^/]+)$/.exec(path)?.[1];
      if (scoped) {
        const found = fake.applicationDetails[scoped] ?? find(fake.applications, scoped);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (path === "/api/v1/leave/calendar") {
        const from = query.get("from") ?? "";
        const to = query.get("to") ?? "";
        return {
          status: 200,
          body: fake.calendar.filter(
            (c) => String(c.start_date) <= to && String(c.end_date) >= from,
          ),
        };
      }
      if (/^\/api\/v1\/leave\/employees\/[^/]+\/balances$/.test(path))
        return { status: 200, body: fake.balances };
      if (/^\/api\/v1\/leave\/employees\/[^/]+\/ledger$/.test(path))
        return { status: 200, body: page(fake.ledger) };
      if (path === "/api/v1/leave/reports/summary") return { status: 200, body: fake.report };
      if (path === "/api/v1/leave/reports/summary/export") return { status: 200, body: fake.csv };
      if (path === "/api/v1/users" && query.get("q") !== null)
        return { status: 200, body: page(fake.users) };
    }

    if (r.method === "POST") {
      const read = /^\/api\/v1\/notifications\/([^/]+)\/read$/.exec(path)?.[1];
      if (read) {
        const found = find(fake.notifications, read);
        if (!found) return failure(404, "NOT_FOUND", "Not found");
        if (found.read_at === null) {
          found.read_at = "2026-12-14T09:00:00Z";
          fake.unread = Math.max(0, fake.unread - 1);
        }
        return { status: 200, body: found };
      }
      if (path === "/api/v1/notifications/read-all") {
        for (const n of fake.notifications) n.read_at ??= "2026-12-14T09:00:00Z";
        fake.unread = 0;
        return { status: 200, body: { updated: 1 } };
      }
      const decision = /^\/api\/v1\/approvals\/requests\/([^/]+)\/(approve|reject|cancel)$/.exec(
        path,
      );
      if (decision) {
        const found = fake.details[decision[1] ?? ""];
        if (!found) return failure(404, "NOT_FOUND", "Not found");
        if (decision[2] === "reject" && !String(body.comment ?? "").trim())
          return failure(400, "VALIDATION_ERROR", "Write a comment.", [
            { field: "comment", code: "REQUIRED", message: "Write a comment." },
          ]);
        const status =
          decision[2] === "approve"
            ? "approved"
            : decision[2] === "reject"
              ? "rejected"
              : "cancelled";
        Object.assign(found, { status, can_decide: false, can_cancel: false });
        fake.inbox = fake.inbox.filter((x) => x.id !== found.id);
        return { status: 200, body: found };
      }
      if (path === "/api/v1/leave/me/applications/preview") {
        const days =
          body.half_day === true
            ? 0.5
            : (Date.parse(String(body.end_date)) - Date.parse(String(body.start_date))) / 86400000 +
              1;
        return {
          status: 200,
          body: {
            days: days.toFixed(2),
            ok: fake.problems.length === 0,
            years: [
              {
                year: 2026,
                days: days.toFixed(2),
                balance_before: "16.00",
                balance_after: (16 - days).toFixed(2),
              },
            ],
            problems: fake.problems,
            notice_only: fake.noticeOnly,
          },
        };
      }
      if (path === "/api/v1/leave/me/applications") {
        counter += 1;
        const created = application(`a${counter}`, {
          leave_type: find(fake.types, String(body.leave_type_id)) ?? {},
          start_date: body.start_date,
          end_date: body.end_date,
          half_day: body.half_day ?? false,
          reason: body.reason ?? "",
          days: "1.00",
        });
        fake.myApplications.unshift(created);
        return { status: 201, body: created };
      }
      const again = /^\/api\/v1\/leave\/me\/applications\/([^/]+)\/resubmit$/.exec(path)?.[1];
      if (again) {
        const old = fake.applicationDetails[again] ?? find(fake.myApplications, again);
        if (!old || old.can_resubmit !== true)
          return failure(409, "STATE_INVALID", "Only a rejected application can be resubmitted.");
        counter += 1;
        const created = application(`a${counter}`, {
          leave_type: old.leave_type,
          start_date: body.start_date,
          end_date: body.end_date,
          half_day: body.half_day ?? false,
          reason: body.reason ?? "",
          resubmission_of: again,
        });
        old.can_resubmit = false;
        fake.myApplications.unshift(created);
        return { status: 201, body: created };
      }
      const cancel = /^\/api\/v1\/leave\/(me\/)?applications\/([^/]+)\/cancel$/.exec(path);
      if (cancel) {
        const id = cancel[2] ?? "";
        const found =
          fake.applicationDetails[id] ??
          find(fake.myApplications, id) ??
          find(fake.applications, id);
        if (!found) return failure(404, "NOT_FOUND", "Not found");
        Object.assign(found, { status: "cancelled", can_cancel: false });
        return { status: 200, body: found };
      }
      if (/^\/api\/v1\/leave\/employees\/[^/]+\/adjustments$/.test(path))
        return { status: 201, body: { id: "l1", ...body } };
      if (path === "/api/v1/leave/types") {
        counter += 1;
        const created = leaveType(`t${counter}`, String(body.name ?? ""), { ...body });
        fake.types.push(created);
        return { status: 201, body: created };
      }
      if (path === "/api/v1/leave/holidays") {
        counter += 1;
        const created = { id: `h${counter}`, date: body.date, name: body.name };
        fake.holidays.push(created);
        return { status: 201, body: created };
      }
    }

    if (r.method === "PUT") {
      const workflow = /^\/api\/v1\/approvals\/workflows\/([^/]+)$/.exec(path)?.[1];
      const found = fake.workflows.find((w) => w.key === workflow);
      if (found) {
        Object.assign(found, {
          name: body.name ?? found.name,
          is_active: body.is_active ?? found.is_active,
          is_default: false,
          updated_at: "2026-12-14T09:00:00Z",
          notice_only_role_ids: body.notice_only_role_ids ?? found.notice_only_role_ids ?? [],
          notice_only_roles: ((body.notice_only_role_ids ?? []) as string[]).map((id) => ({
            id,
            name: id,
          })),
          levels: (body.levels as Json[]).map((l, i) => ({
            order: i + 1,
            approver_rule: l.approver_rule,
            rule_param: l.rule_param ?? "",
            name: l.name ?? "",
            rule_label: "",
            rule_name: "",
          })),
        });
        return { status: 200, body: found };
      }
    }

    if (r.method === "PATCH") {
      const type = /^\/api\/v1\/leave\/types\/([^/]+)$/.exec(path)?.[1];
      const found = type ? find(fake.types, type) : undefined;
      if (found) return { status: 200, body: Object.assign(found, body) };
      const holiday = /^\/api\/v1\/leave\/holidays\/([^/]+)$/.exec(path)?.[1];
      const hit = holiday ? find(fake.holidays, holiday) : undefined;
      if (hit) return { status: 200, body: Object.assign(hit, body) };
    }

    if (r.method === "DELETE") {
      const type = /^\/api\/v1\/leave\/types\/([^/]+)$/.exec(path)?.[1];
      if (type) {
        fake.types = fake.types.filter((x) => x.id !== type);
        return { status: 204 };
      }
      const holiday = /^\/api\/v1\/leave\/holidays\/([^/]+)$/.exec(path)?.[1];
      if (holiday) {
        fake.holidays = fake.holidays.filter((x) => x.id !== holiday);
        return { status: 204 };
      }
    }
    return previous?.(r);
  };
  return fake;
}
