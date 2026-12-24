/** Attendance endpoints for the P2-D tests, layered on FakeServer through its ``override`` hook (after
 * the administration and leave handlers, when installed). Assertions read ``fake.calls``. A request
 * made while ``server.fail`` is set never reaches this code (the fetch throws, as with no network). */
import type { FakeServer, Recorded } from "./fakeServer";

type Reply = { status: number; body?: unknown };
type Json = Record<string, unknown>;

const failure = (status: number, code: string, message: string, details: Json[] = []) => ({
  status,
  body: { error: { code, message, details, request_id: "r" } },
});

export const TODAY = "2026-12-15";

export const ATTENDANCE_MODULES = [
  { key: "people", features: ["people.directory"] },
  { key: "organization", features: [] },
  { key: "notifications", features: ["notifications.in-app"] },
  { key: "approvals", features: [] },
  {
    key: "attendance",
    features: [
      "attendance.checkin",
      "attendance.corrections",
      "attendance.explanations",
      "attendance.shifts",
      "attendance.reports",
    ],
  },
];

export const record = (id: string, extra: Json = {}): Json => ({
  id,
  work_date: TODAY,
  check_in_at: `${TODAY}T03:05:00Z`,
  check_out_at: `${TODAY}T12:10:00Z`,
  source: "mobile",
  check_out_source: "mobile",
  auto_closed: false,
  late: false,
  early_leave: false,
  outside_geofence: false,
  offline: false,
  stale: false,
  note: "",
  correction_id: null,
  superseded: false,
  created_at: `${TODAY}T03:05:00Z`,
  ...extra,
});

export const shiftRef = {
  id: "s1",
  name: "General",
  start_time: "09:00",
  end_time: "18:00",
  crosses_midnight: false,
};

export const day = (date: string, status: string, extra: Json = {}): Json => ({
  date,
  status,
  shift: shiftRef,
  late: status === "late",
  early_leave: false,
  incomplete: status === "incomplete",
  open: false,
  off_day_work: false,
  adjusted: false,
  flagged: false,
  worked_minutes: status === "present" || status === "late" ? 480 : 0,
  check_in_at: null,
  check_out_at: null,
  records: [],
  ...extra,
});

export const person = (id: string, name: string, code: string): Json => ({
  id,
  employee_code: code,
  full_name: name,
  department: { id: "d1", name: "Technology" },
  branch: { id: "b1", name: "Head Office" },
});

export const correction = (id: string, extra: Json = {}): Json => ({
  id,
  employee: person("e1", "Ana Silva", "E00001"),
  work_date: "2026-12-10",
  check_in_at: "2026-12-10T03:00:00Z",
  check_out_at: "2026-12-10T12:00:00Z",
  reason: "Forgot to check in",
  status: "pending",
  approval_request_id: "ar1",
  created_at: "2026-12-11T05:00:00Z",
  can_cancel: true,
  records: [],
  ...extra,
});

export type AttendanceFake = {
  /** The open check-in, if any. */
  open: Json | null;
  /** The day object returned with today's state. */
  todayDay: Json | null;
  /** Days of a month by date (the history of any month answers with these). */
  days: Json[];
  months: string[];
  corrections: Json[];
  teamCorrections: Json[];
  board: Json[];
  boardSummary: Json;
  shifts: Json[];
  assignments: Json[];
  settings: Json;
  geofences: Json[];
  report: Json;
  csv: string;
  fail: Map<string, Reply>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installAttendance(server: FakeServer): AttendanceFake {
  const general = {
    id: "s1",
    name: "General",
    start_time: "09:00",
    end_time: "18:00",
    crosses_midnight: false,
    break_minutes: 60,
    weekdays: null,
    is_active: true,
    is_default: true,
  };
  const fake: AttendanceFake = {
    open: null,
    todayDay: null,
    days: [],
    months: [],
    corrections: [],
    teamCorrections: [],
    board: [],
    boardSummary: { present: 0, late: 0, incomplete: 0, absent: 0, on_leave: 0, total: 0 },
    shifts: [general],
    assignments: [],
    settings: {
      web_checkin_enabled: false,
      late_after_minutes: 15,
      early_leave_minutes: 15,
      auto_close_after_hours: 16,
      default_shift_id: "s1",
    },
    geofences: [],
    report: {
      month: "2026-12",
      from: "2026-12-01",
      to: "2026-12-31",
      through: TODAY,
      group: "employee",
      rows: [],
      totals: {
        employees: 0,
        days_present: 0,
        days_late: 0,
        days_absent: 0,
        days_on_leave: 0,
        worked_minutes: 0,
      },
    },
    csv: "Code,Employee\r\nE00001,Ana Silva\r\n",
    fail: new Map(),
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({ count: rows.length, page: 1, page_size: 25, results: rows });
  let counter = 700;
  const previous = server.override;
  const seenClientIds = new Map<string, Json>();

  server.override = (r) => {
    const key = `${r.method} ${r.path.split("?")[0]}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const path = r.path.split("?")[0] ?? "";
    if (!path.startsWith("/api/v1/attendance")) return previous?.(r);
    const query = new URLSearchParams(r.path.split("?")[1]);
    const body = (r.body ?? {}) as Json;
    const find = (rows: Json[], id: string | undefined) => rows.find((x) => x.id === id);

    if (r.method === "GET") {
      if (path === "/api/v1/attendance/me/today") {
        const open = fake.open;
        return {
          status: 200,
          body: {
            date: TODAY,
            time_zone: "UTC",
            web_checkin_enabled: false,
            can_check_in: open === null,
            can_check_out: open !== null,
            open_record: open,
            day: fake.todayDay,
          },
        };
      }
      if (
        path === "/api/v1/attendance/me/history" ||
        /^\/api\/v1\/attendance\/employees\/[^/]+\/history$/.test(path)
      ) {
        const month = query.get("month") ?? "2026-12";
        fake.months.push(month);
        const days = month === "2026-12" ? fake.days : [];
        const count = (statuses: string[]) =>
          days.filter((d) => statuses.includes(String(d.status))).length;
        return {
          status: 200,
          body: {
            month,
            from: `${month}-01`,
            to: `${month}-31`,
            employee: person("e1", "Ana Silva", "E00001"),
            summary: {
              days_present: count(["present", "late", "incomplete"]),
              days_late: count(["late"]),
              days_absent: count(["absent"]),
              days_on_leave: count(["on_leave"]),
              worked_minutes: days.reduce((sum, d) => sum + Number(d.worked_minutes ?? 0), 0),
            },
            days,
          },
        };
      }
      if (path === "/api/v1/attendance/me/corrections")
        return { status: 200, body: page(fake.corrections) };
      const mine = /^\/api\/v1\/attendance\/me\/corrections\/([^/]+)$/.exec(path)?.[1];
      if (mine) {
        const found = find(fake.corrections, mine);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (path === "/api/v1/attendance/corrections") {
        const status = query.get("status");
        const rows = status
          ? fake.teamCorrections.filter((c) => c.status === status)
          : fake.teamCorrections;
        return { status: 200, body: page(rows) };
      }
      const scoped = /^\/api\/v1\/attendance\/corrections\/([^/]+)$/.exec(path)?.[1];
      if (scoped) {
        const found = find(fake.teamCorrections, scoped);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (path === "/api/v1/attendance/board") {
        const status = query.get("status");
        const q = (query.get("q") ?? "").toLowerCase();
        const rows = fake.board.filter(
          (b) =>
            (!status || b.status === status) &&
            (!q ||
              String((b.employee as Json).full_name)
                .toLowerCase()
                .includes(q)),
        );
        return {
          status: 200,
          body: { date: query.get("date") ?? TODAY, summary: fake.boardSummary, ...page(rows) },
        };
      }
      if (path === "/api/v1/attendance/shifts") return { status: 200, body: fake.shifts };
      const shift = /^\/api\/v1\/attendance\/shifts\/([^/]+)$/.exec(path)?.[1];
      if (shift) {
        const found = find(fake.shifts, shift);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      if (path === "/api/v1/attendance/shift-assignments") {
        const wanted = query.get("shift");
        return {
          status: 200,
          body: page(fake.assignments.filter((a) => !wanted || (a.shift as Json).id === wanted)),
        };
      }
      if (path === "/api/v1/attendance/settings") return { status: 200, body: fake.settings };
      if (path === "/api/v1/attendance/geofences") return { status: 200, body: fake.geofences };
      if (path === "/api/v1/attendance/reports/monthly") {
        return { status: 200, body: { ...fake.report, group: query.get("group") ?? "employee" } };
      }
      if (path === "/api/v1/attendance/reports/monthly/export")
        return { status: 200, body: fake.csv };
    }

    if (r.method === "POST") {
      if (path === "/api/v1/attendance/me/check-in") {
        const clientId = String(body.client_id ?? "");
        const again = seenClientIds.get(clientId);
        if (clientId && again) return { status: 200, body: again };
        if (fake.open)
          return failure(409, "ALREADY_CHECKED_IN", "You are already checked in. Check out first.");
        const at = String(body.recorded_at ?? new Date().toISOString());
        counter += 1;
        const created = record(`r${counter}`, {
          check_in_at: at,
          check_out_at: null,
          offline: Boolean(body.recorded_at),
        });
        fake.open = created;
        if (clientId) seenClientIds.set(clientId, created);
        return { status: 201, body: created };
      }
      if (path === "/api/v1/attendance/me/check-out") {
        if (!fake.open) return failure(409, "NOT_CHECKED_IN", "You are not checked in.");
        const closed: Json = {
          ...fake.open,
          check_out_at: String(body.recorded_at ?? new Date().toISOString()),
        };
        fake.open = null;
        fake.todayDay = day(TODAY, "present", {
          worked_minutes: 485,
          check_in_at: closed.check_in_at,
          check_out_at: closed.check_out_at,
        });
        return { status: 200, body: closed };
      }
      if (path === "/api/v1/attendance/me/explanations") {
        if (body.work_date === "2026-12-09")
          return failure(409, "CONFLICT", "You have already explained this.");
        counter += 1;
        return {
          status: 201,
          body: { id: `x${counter}`, status: "pending", kind: body.kind, reason: body.reason },
        };
      }
      if (path === "/api/v1/attendance/me/corrections") {
        if (!body.reason)
          return failure(400, "VALIDATION_ERROR", "Invalid", [
            { field: "reason", code: "INVALID", message: "Give a reason of up to 500 characters." },
          ]);
        if (body.work_date === "2026-12-14")
          return failure(
            409,
            "CONFLICT",
            "There is already a correction waiting for approval for this day.",
          );
        counter += 1;
        const created = correction(`c${counter}`, {
          work_date: body.work_date,
          check_in_at: body.check_in_at,
          check_out_at: body.check_out_at,
          reason: body.reason,
        });
        fake.corrections.unshift(created);
        return { status: 201, body: created };
      }
      if (path === "/api/v1/attendance/corrections") {
        counter += 1;
        const created = correction(`c${counter}`, {
          work_date: body.work_date,
          check_in_at: body.check_in_at,
          check_out_at: body.check_out_at,
          reason: body.reason,
          employee: person(String(body.employee_id), "Ben Okoye", "E00002"),
        });
        fake.teamCorrections.unshift(created);
        return { status: 201, body: created };
      }
      const cancelMine = /^\/api\/v1\/attendance\/me\/corrections\/([^/]+)\/cancel$/.exec(
        path,
      )?.[1];
      const cancelScoped = /^\/api\/v1\/attendance\/corrections\/([^/]+)\/cancel$/.exec(path)?.[1];
      if (cancelMine || cancelScoped) {
        const id = cancelMine ?? cancelScoped;
        const found = find(fake.corrections, id) ?? find(fake.teamCorrections, id);
        if (!found) return failure(404, "NOT_FOUND", "Not found");
        Object.assign(found, { status: "cancelled", can_cancel: false });
        return { status: 200, body: found };
      }
      if (/^\/api\/v1\/attendance\/employees\/[^/]+\/records$/.test(path)) {
        if (!body.note)
          return failure(400, "VALIDATION_ERROR", "Invalid", [
            { field: "note", code: "REQUIRED", message: "Give the reason for adding this record." },
          ]);
        counter += 1;
        return {
          status: 201,
          body: record(`r${counter}`, {
            check_in_at: body.check_in_at,
            check_out_at: body.check_out_at ?? null,
            source: "manual",
            note: body.note,
          }),
        };
      }
      if (path === "/api/v1/attendance/shifts") {
        counter += 1;
        const created = { id: `s${counter}`, is_default: false, is_active: true, ...body };
        fake.shifts.push(created);
        return { status: 201, body: created };
      }
      if (path === "/api/v1/attendance/shift-assignments") {
        const ids = (body.employee_ids as string[]) ?? [];
        const created = ids.map((id) => {
          counter += 1;
          return {
            id: `as${counter}`,
            employee: person(id, "Ben Okoye", "E00002"),
            shift: shiftRef,
            valid_from: body.valid_from,
            valid_to: body.valid_to ?? null,
          };
        });
        fake.assignments.push(...created);
        return { status: 201, body: created };
      }
    }

    if (r.method === "PATCH") {
      if (path === "/api/v1/attendance/settings") {
        if (Number(body.late_after_minutes) > 240)
          return failure(400, "VALIDATION_ERROR", "Invalid", [
            {
              field: "late_after_minutes",
              code: "INVALID",
              message: "Use a whole number from 0 to 240.",
            },
          ]);
        Object.assign(fake.settings, body);
        return { status: 200, body: fake.settings };
      }
      const shift = /^\/api\/v1\/attendance\/shifts\/([^/]+)$/.exec(path)?.[1];
      const found = shift ? find(fake.shifts, shift) : undefined;
      if (found) return { status: 200, body: Object.assign(found, body) };
      const assignment = /^\/api\/v1\/attendance\/shift-assignments\/([^/]+)$/.exec(path)?.[1];
      const hit = assignment ? find(fake.assignments, assignment) : undefined;
      if (hit) return { status: 200, body: Object.assign(hit, body) };
    }

    if (r.method === "PUT") {
      const branch = /^\/api\/v1\/attendance\/branches\/([^/]+)\/geofence$/.exec(path)?.[1];
      if (branch) {
        const row = { branch: { id: branch, name: "Head Office" }, ...body };
        fake.geofences = [...fake.geofences.filter((g) => (g.branch as Json).id !== branch), row];
        return { status: 200, body: row };
      }
    }

    if (r.method === "DELETE") {
      const shift = /^\/api\/v1\/attendance\/shifts\/([^/]+)$/.exec(path)?.[1];
      if (shift) {
        const found = find(fake.shifts, shift);
        if (found?.is_default)
          return failure(409, "DEPENDENCY_VIOLATION", "This is the default shift.");
        fake.shifts = fake.shifts.filter((s) => s.id !== shift);
        return { status: 204 };
      }
      const assignment = /^\/api\/v1\/attendance\/shift-assignments\/([^/]+)$/.exec(path)?.[1];
      if (assignment) {
        fake.assignments = fake.assignments.filter((a) => a.id !== assignment);
        return { status: 204 };
      }
      const branch = /^\/api\/v1\/attendance\/branches\/([^/]+)\/geofence$/.exec(path)?.[1];
      if (branch) {
        fake.geofences = fake.geofences.filter((g) => (g.branch as Json).id !== branch);
        return { status: 204 };
      }
    }
    return failure(404, "NOT_FOUND", "Not found");
  };
  return fake;
}
