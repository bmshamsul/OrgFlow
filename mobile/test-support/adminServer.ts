/** Write endpoints for the administration tests, layered on FakeServer through its ``override``
 * hook. Each handler records nothing itself: assertions read ``server.requests``. */
import type { FakeServer, Recorded } from "./fakeServer";

type Reply = { status: number; body?: unknown };
type Json = Record<string, unknown>;

export const person = (id: string, name: string, code: string, extra: Json = {}) => ({
  id,
  employee_code: code,
  full_name: name,
  job_title: "",
  department: null,
  branch: null,
  ...extra,
});

export function employeeBody(overrides: Json = {}): Json {
  return {
    id: "e1",
    employee_code: "E00060",
    first_name: "Ana",
    last_name: "Silva",
    full_name: "Ana Silva",
    job_title: "Sales Manager",
    work_email: "ana@example.invalid",
    work_phone: "",
    department: { id: "d1", name: "Sales" },
    branch: { id: "b1", name: "Head Office" },
    manager: null,
    dotted_line_manager: null,
    status: "active",
    joined_on: "2024-03-18",
    left_on: null,
    reports_count: 0,
    ...overrides,
  };
}

export const failure = (status: number, code: string, message: string, details: Json[] = []) => ({
  status,
  body: { error: { code, message, details, request_id: "r" } },
});

export type AdminFake = {
  nextCode: string;
  jobTitles: string[];
  roles: Json[];
  /** Manager suggestions by "department|branch". */
  suggestions: Record<string, Json>;
  /** The next reply for "METHOD /path" (used once), for failures. */
  fail: Map<string, Reply>;
  /** Employees returned by a search (GET /employees?q=). */
  search: Json[];
  users: Record<string, Json>;
  assignments: Json[];
  /** GET /users (filtered by q and status), permissions, modules, audit and login feeds. */
  userRows: Json[];
  permissions: Json[];
  modules: Json[];
  auditRows: Json[];
  loginRows: Json[];
  /** Failed background jobs (GET /jobs/failed; a retry removes the row). */
  failedJobs: Json[];
  /** Answer account creation and reset with a mailed setup link (no password) when true. */
  linkDelivery?: boolean;
  /** Ready-made levels, people with a level (by role id) and the full access of a person. */
  templates: Json[];
  holders: Record<string, Json[]>;
  overview: Record<string, Json>;
  calls: (method: string, pattern: RegExp) => Recorded[];
};

export function installAdmin(server: FakeServer): AdminFake {
  const fake: AdminFake = {
    nextCode: "E00061",
    jobTitles: ["Sales Manager", "Accountant"],
    roles: [
      {
        id: "r-emp",
        name: "Employee",
        description: "Sees own record",
        is_system: false,
        is_active: true,
        grants: [],
        active_holders: 3,
      },
      {
        id: "r-hr",
        name: "HR",
        description: "",
        is_system: false,
        is_active: true,
        grants: [],
        active_holders: 1,
      },
    ],
    suggestions: {},
    fail: new Map(),
    search: [],
    users: {},
    assignments: [],
    userRows: [],
    permissions: [],
    modules: [],
    auditRows: [],
    loginRows: [],
    failedJobs: [],
    templates: [],
    holders: {},
    overview: {},
    calls: (method, pattern) =>
      server.requests.filter((r) => r.method === method && pattern.test(r.path)),
  };
  const page = (rows: unknown[]) => ({
    count: rows.length,
    page: 1,
    page_size: 100,
    results: rows,
  });
  let counter = 100;
  server.override = (r) => {
    const key = `${r.method} ${r.path.split("?")[0]}`;
    const queued = fake.fail.get(key);
    if (queued) {
      fake.fail.delete(key);
      return queued;
    }
    const path = r.path.split("?")[0] ?? "";
    const body = (r.body ?? {}) as Json;
    if (r.method === "GET") {
      if (path === "/api/v1/employees/next-code")
        return { status: 200, body: { code: fake.nextCode } };
      if (path === "/api/v1/job-titles") return { status: 200, body: { results: fake.jobTitles } };
      if (path === "/api/v1/roles") return { status: 200, body: page(fake.roles) };
      if (path === "/api/v1/role-assignments") return { status: 200, body: page(fake.assignments) };
      if (path === "/api/v1/employees/manager-suggestions") {
        const q = new URLSearchParams(r.path.split("?")[1]);
        const found = fake.suggestions[`${q.get("department")}|${q.get("branch")}`];
        return {
          status: 200,
          body: found ?? { line: [], dotted_line: [], recommended: null },
        };
      }
      if (path === "/api/v1/users") {
        const q = new URLSearchParams(r.path.split("?")[1]);
        const text = (q.get("q") ?? "").toLowerCase();
        const status = q.get("status") ?? "all";
        const rows = fake.userRows.filter(
          (u) =>
            (!text ||
              String(u.email).toLowerCase().includes(text) ||
              String(u.display_name).toLowerCase().includes(text)) &&
            (status === "all" || (status === "active") === Boolean(u.is_active)),
        );
        const size = Number(q.get("page_size") ?? 25);
        const from = (Number(q.get("page") ?? 1) - 1) * size;
        return {
          status: 200,
          body: {
            count: rows.length,
            page: Number(q.get("page") ?? 1),
            page_size: size,
            results: rows.slice(from, from + size),
          },
        };
      }
      if (path === "/api/v1/permissions") {
        // Pages like the real server (at most 100 a page), so a client that reads one page misses some.
        const q = new URLSearchParams(r.path.split("?")[1]);
        const size = Math.min(100, Number(q.get("page_size") ?? 25));
        const number = Number(q.get("page") ?? 1);
        return {
          status: 200,
          body: {
            count: fake.permissions.length,
            page: number,
            page_size: size,
            results: fake.permissions.slice((number - 1) * size, number * size),
          },
        };
      }
      if (path === "/api/v1/jobs/failed") return { status: 200, body: page(fake.failedJobs) };
      if (path === "/api/v1/modules") return { status: 200, body: { results: fake.modules } };
      const effective = /^\/api\/v1\/users\/[^/]+\/effective-access$/.test(path);
      if (effective)
        return {
          status: 200,
          body: {
            permission: new URLSearchParams(r.path.split("?")[1]).get("permission"),
            scope: {
              all: false,
              own_account: true,
              employee_ids: ["a", "b"],
              department_ids: [],
              branch_ids: [],
            },
          },
        };
      const feedRows =
        path === "/api/v1/audit-entries"
          ? fake.auditRows
          : path === "/api/v1/login-events"
            ? fake.loginRows
            : null;
      if (feedRows) {
        const q = new URLSearchParams(r.path.split("?")[1]);
        const rows = feedRows.filter(
          (row) =>
            (!q.get("action") || row.action === q.get("action")) &&
            (!q.get("entity_type") || row.entity_type === q.get("entity_type")) &&
            (!q.get("severity") || row.severity === q.get("severity")) &&
            (!q.get("outcome") || row.outcome === q.get("outcome")),
        );
        const limit = Number(q.get("limit") ?? 50);
        const start = Number(q.get("cursor") ?? 0);
        return {
          status: 200,
          body: {
            next: start + limit < rows.length ? String(start + limit) : null,
            results: rows.slice(start, start + limit),
          },
        };
      }
      if (path === "/api/v1/roles/templates")
        return { status: 200, body: { results: fake.templates } };
      const heldBy = /^\/api\/v1\/roles\/([^/]+)\/holders$/.exec(path)?.[1];
      if (heldBy) {
        const rows = fake.holders[heldBy] ?? [];
        return { status: 200, body: { count: rows.length, page: 1, page_size: 20, results: rows } };
      }
      const overviewOf = /^\/api\/v1\/users\/([^/]+)\/access-overview$/.exec(path)?.[1];
      if (overviewOf)
        return {
          status: 200,
          body: fake.overview[overviewOf] ?? { user_id: overviewOf, permissions: [], implicit: [] },
        };
      const role = /^\/api\/v1\/roles\/([^/]+)$/.exec(path)?.[1];
      if (role) {
        const found = fake.roles.find((x) => x.id === role);
        return found ? { status: 200, body: found } : failure(404, "NOT_FOUND", "Not found");
      }
      const user = /^\/api\/v1\/users\/([^/]+)$/.exec(path)?.[1];
      if (user && fake.users[user])
        return { status: 200, body: { can_manage: true, ...fake.users[user] } };
      if (path === "/api/v1/employees" && r.path.includes("q="))
        return { status: 200, body: page(fake.search) };
      return undefined;
    }
    if (path === "/api/v1/organization" && r.method === "PATCH") {
      server.organization = { ...(server.organization ?? {}), ...body };
      return { status: 200, body: server.organization };
    }
    const retried = /^\/api\/v1\/jobs\/failed\/([^/]+)\/retry$/.exec(path);
    if (retried && r.method === "POST") {
      const found = fake.failedJobs.find((x) => x.id === retried[1]);
      if (!found) return failure(404, "NOT_FOUND", "Failed job not found.");
      fake.failedJobs = fake.failedJobs.filter((x) => x !== found);
      return { status: 200, body: found };
    }
    if (path === "/api/v1/roles/from-template" && r.method === "POST") {
      const template = fake.templates.find((x) => x.key === body.template);
      if (!template) return failure(400, "VALIDATION_ERROR", "Invalid.", [{ field: "template" }]);
      counter += 1;
      const created = {
        id: `r-new-${counter}`,
        name: body.name ?? template.name,
        description: template.description,
        is_system: false,
        is_active: true,
        grants: template.grants,
        active_holders: 0,
      };
      fake.roles.push(created);
      return { status: 201, body: created };
    }
    const copyOf = /^\/api\/v1\/roles\/([^/]+)\/copy$/.exec(path)?.[1];
    if (copyOf && r.method === "POST") {
      const source = fake.roles.find((x) => x.id === copyOf);
      if (!source) return failure(404, "NOT_FOUND", "Not found");
      counter += 1;
      const created = {
        ...source,
        id: `r-new-${counter}`,
        name: body.name ?? `Copy of ${source.name}`,
        active_holders: 0,
      };
      fake.roles.push(created);
      return { status: 201, body: created };
    }
    if (path === "/api/v1/roles" && r.method === "POST") {
      counter += 1;
      const created = {
        id: `r-new-${counter}`,
        name: body.name,
        description: body.description ?? "",
        is_system: false,
        is_active: true,
        grants: body.grants ?? [],
        active_holders: 0,
      };
      fake.roles.push(created);
      return { status: 201, body: created };
    }
    const roleId = /^\/api\/v1\/roles\/([^/]+)(\/(deactivate|reactivate))?$/.exec(path);
    if (roleId) {
      const found = fake.roles.find((x) => x.id === roleId[1]);
      if (!found) return failure(404, "NOT_FOUND", "Not found");
      if (r.method === "DELETE") {
        fake.roles.splice(fake.roles.indexOf(found), 1);
        return { status: 204 };
      }
      if (roleId[3]) found.is_active = roleId[3] === "reactivate";
      else Object.assign(found, body);
      return { status: 200, body: found };
    }
    const toggle = /^\/api\/v1\/(modules|features)\/([^/]+)\/(enable|disable)$/.exec(path);
    if (toggle) {
      const on = toggle[3] === "enable";
      for (const m of fake.modules) {
        if (toggle[1] === "modules" && m.key === toggle[2]) m.enabled = on;
        for (const f of (m.features ?? []) as Json[])
          if (toggle[1] === "features" && f.key === toggle[2]) {
            f.setting = on;
            f.enabled = on && Boolean(m.enabled);
          }
      }
      return { status: 200, body: fake.modules.find((m) => m.key === toggle[2]) ?? {} };
    }
    if (/^\/api\/v1\/users\/[^/]+\/(revoke-sessions)$/.test(path))
      return { status: 200, body: { revoked_sessions: 2 } };
    if (/^\/api\/v1\/users\/[^/]+\/link-employee$/.test(path))
      return { status: 200, body: { ...(fake.users[path.split("/")[4] ?? ""] ?? {}) } };
    if (/^\/api\/v1\/users\/[^/]+$/.test(path) && r.method === "PATCH") {
      const id = path.split("/")[4] ?? "";
      fake.users[id] = { ...(fake.users[id] ?? {}), ...body };
      return { status: 200, body: fake.users[id] };
    }
    if (path === "/api/v1/employees" && r.method === "POST")
      return {
        status: 201,
        body: employeeBody({
          ...body,
          id: "new1",
          full_name: `${body.first_name} ${body.last_name}`,
          employee_code: body.employee_code ?? fake.nextCode,
        }),
      };
    if (/^\/api\/v1\/employees\/[^/]+$/.test(path) && r.method === "PATCH")
      return { status: 200, body: employeeBody({ ...body }) };
    if (/^\/api\/v1\/employees\/[^/]+\/(transfer|deactivate|reactivate)$/.test(path))
      return {
        status: 200,
        body: employeeBody({ status: path.endsWith("deactivate") ? "inactive" : "active" }),
      };
    if (path === "/api/v1/users" && r.method === "POST") {
      counter += 1;
      const user = {
        id: `u${counter}`,
        email: body.email,
        display_name: body.display_name,
        is_active: true,
        must_change_password: true,
        employee: null,
        last_login_at: null,
        created_at: "2026-12-14T00:00:00Z",
      };
      fake.users[user.id] = user;
      if (fake.linkDelivery)
        return { status: 201, body: { user, temporary_password: "", delivery: "link" } };
      return { status: 201, body: { user, temporary_password: "Tmp-pass-1" } };
    }
    if (/^\/api\/v1\/users\/[^/]+\/reset-password$/.test(path))
      return fake.linkDelivery
        ? {
            status: 200,
            body: {
              user: { email: "omar@example.invalid" },
              temporary_password: "",
              delivery: "link",
            },
          }
        : { status: 200, body: { user: {}, temporary_password: "Reset-pass-2" } }; // secret-scan: allow (fake test server value)
    if (/^\/api\/v1\/users\/[^/]+\/(activate|deactivate)$/.test(path)) {
      const id = path.split("/")[4] ?? "";
      const next = { ...(fake.users[id] ?? {}), is_active: path.endsWith("/activate") };
      fake.users[id] = next;
      return { status: 200, body: next };
    }
    if (path === "/api/v1/role-assignments" && r.method === "POST") {
      counter += 1;
      return {
        status: 201,
        body: {
          id: `a${counter}`,
          user_id: body.user_id,
          role: { id: body.role_id, name: "Employee", is_system: false },
          targets: [],
          created_at: "2026-12-14T00:00:00Z",
        },
      };
    }
    if (/^\/api\/v1\/role-assignments\/[^/]+\/targets$/.test(path) && r.method === "POST")
      return { status: 201, body: { id: path.split("/")[4], targets: [] } };
    if (/^\/api\/v1\/role-assignments\/[^/]+$/.test(path) && r.method === "DELETE")
      return { status: 204 };
    if (path === "/api/v1/branches" && r.method === "POST") {
      counter += 1;
      return {
        status: 201,
        body: {
          id: `nb${counter}`,
          name: body.name,
          code: body.code ?? "",
          address: "",
          city: body.city ?? "",
          country: body.country ?? "",
          phone: "",
          head_id: body.head_id ?? null,
          is_active: true,
        },
      };
    }
    if (path === "/api/v1/departments" && r.method === "POST") {
      counter += 1;
      return {
        status: 201,
        body: {
          id: `nd${counter}`,
          name: body.name,
          code: body.code ?? "",
          description: "",
          parent_id: body.parent_id ?? null,
          head_id: body.head_id ?? null,
          is_active: true,
        },
      };
    }
    if (/^\/api\/v1\/(branches|departments)\/[^/]+$/.test(path) && r.method === "PATCH") {
      const list = path.includes("branches") ? server.branches : server.departments;
      const found = list.find((x) => x.id === path.split("/")[4]);
      return { status: 200, body: { ...(found ?? {}), ...body } };
    }
    if (/^\/api\/v1\/(branches|departments)\/[^/]+\/(deactivate|reactivate)$/.test(path)) {
      const list = path.includes("branches") ? server.branches : server.departments;
      const found = list.find((x) => x.id === path.split("/")[4]);
      return { status: 200, body: { ...(found ?? {}), is_active: path.endsWith("reactivate") } };
    }
    return undefined;
  };
  return fake;
}
