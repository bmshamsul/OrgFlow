/** A fake OrgFlow server for the session tests: routes requests, records them, and lets a test
 * change behavior. Token values are opaque strings it hands out. */
import { jest } from "@jest/globals";

export type Recorded = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: unknown;
  credentials: string;
  /** The raw body when it is not JSON (a multipart upload). */
  text?: string;
};
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

export const SYSTEM_INFO = {
  product: "OrgFlow",
  server_version: "0.1.0",
  supported_api_versions: ["v1"],
  minimum_app_version: "0.0.0",
  auth_methods: ["session", "token"],
};

export function meBody(overrides: Record<string, unknown> = {}) {
  return {
    user: {
      id: "u1",
      email: "ana@example.invalid",
      display_name: "Ana",
      must_change_password: false,
    },
    employee: null,
    roles: [],
    permissions: {},
    modules: [{ key: "people", features: ["people.directory"] }],
    organization: {
      name: "Example",
      timezone: "UTC",
      language: "en",
      base_currency: "",
      weekly_off_days: [],
    },
    minimum_app_version: "0.0.0",
    files_max_bytes: 100 * 1024 * 1024,
    ...overrides,
  };
}

export class FakeServer {
  requests: Recorded[] = [];
  access = "access-1";
  refresh = "refresh-1";
  issued = 1;
  expired = new Set<string>();
  revoked = false;
  info: Record<string, unknown> = SYSTEM_INFO;
  me = meBody();
  refreshDelayMs = 0;
  override: ((r: Recorded) => Reply | undefined) | null = null;
  fail = false;
  departments: Record<string, unknown>[] = [];
  branches: Record<string, unknown>[] = [];
  organization: Record<string, unknown> | null = null;
  routes: { employees?: (r: Recorded) => Record<string, unknown>[] } = {};
  /** Employee detail by ID (GET /employees/<id>). */
  employeeDetails: Record<string, Record<string, unknown>> = {};
  summary: Record<string, unknown> | null = null;
  referenceData: Record<string, unknown> = {
    countries: [
      { code: "BD", name: "Bangladesh" },
      { code: "IN", name: "India" },
    ],
    currencies: [{ code: "BDT", name: "Bangladeshi Taka" }],
    timezones: ["Asia/Dhaka", "UTC"],
    languages: [{ code: "en", name: "English" }],
  };

  fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (this.fail) throw new TypeError("Network request failed");
    const request = input instanceof Request ? input : new Request(String(input), init);
    const path = request.url.replace(/^https?:\/\/[^/]+/, "");
    let text = "";
    if (request.method !== "GET") {
      try {
        text = await request.text();
      } catch {
        // A multipart upload (FormData) has no text form; its parts are listed below.
        text = "";
      }
    }
    const headers: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const recorded: Recorded = {
      method: request.method,
      path,
      headers,
      body: text && /^\s*[[{]/.test(text) ? JSON.parse(text) : null,
      text: text && !/^\s*[[{]/.test(text) ? text : undefined,
      credentials: request.credentials,
    };
    this.requests.push(recorded);
    const reply = this.override?.(recorded) ?? (await this.route(recorded));
    const response = new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "Content-Type": "application/json", ...(reply.headers ?? {}) },
    });
    Object.defineProperty(response, "url", { value: request.url });
    return response;
  });

  private error(status: number, code: string): Reply {
    return { status, body: { error: { code, message: code, details: [], request_id: "r" } } };
  }

  private pair(): Reply {
    this.issued += 1;
    this.access = `access-${this.issued}`;
    this.refresh = `refresh-${this.issued}`;
    return {
      status: 200,
      body: {
        access_token: this.access,
        access_expires_at: "2030-01-01T00:00:00Z",
        refresh_token: this.refresh,
        refresh_expires_at: "2030-01-01T00:00:00Z",
        user: this.me.user,
      },
    };
  }

  private async route(r: Recorded): Promise<Reply> {
    if (r.path === "/api/v1/system/info") return { status: 200, body: this.info };
    if (r.path === "/api/v1/auth/token") {
      const body = r.body as { password?: string };
      return body.password === "right password"
        ? this.pair()
        : this.error(401, "INVALID_CREDENTIALS");
    }
    if (r.path === "/api/v1/auth/token/refresh") {
      if (this.refreshDelayMs)
        await new Promise((resolve) => setTimeout(resolve, this.refreshDelayMs));
      const body = r.body as { refresh_token?: string };
      if (this.revoked || body.refresh_token !== this.refresh)
        return this.error(401, "SESSION_REVOKED");
      return this.pair();
    }
    if (r.path === "/api/v1/auth/password/reset-request") return { status: 202 };
    const token = (r.headers.authorization ?? "").replace("Bearer ", "");
    if (this.revoked) return this.error(401, "SESSION_REVOKED");
    if (!token) return this.error(401, "NOT_AUTHENTICATED");
    if (this.expired.has(token) || token !== this.access) return this.error(401, "TOKEN_EXPIRED");
    if (r.path === "/api/v1/me") return { status: 200, body: this.me };
    if (r.path === "/api/v1/reference-data") return { status: 200, body: this.referenceData };
    if (r.path === "/api/v1/employees/summary")
      return this.summary
        ? { status: 200, body: this.summary }
        : this.error(403, "PERMISSION_DENIED");
    const employeeId = /^\/api\/v1\/employees\/([^/?]+)$/.exec(r.path)?.[1];
    if (employeeId && this.employeeDetails[employeeId])
      return {
        status: 200,
        // The server's per-person action flags; a test sets one to false to take it away.
        body: {
          can_update: true,
          can_transfer: true,
          can_deactivate: true,
          ...this.employeeDetails[employeeId],
        },
      };
    if (r.path.startsWith("/api/v1/employees")) {
      const rows = this.routes.employees?.(r) ?? [];
      return { status: 200, body: { count: rows.length, page: 1, page_size: 25, results: rows } };
    }
    const departmentId = /^\/api\/v1\/departments\/([^/?]+)$/.exec(r.path)?.[1];
    if (departmentId) {
      const found = this.departments.find((d) => d.id === departmentId);
      return found
        ? { status: 200, body: { can_manage: true, ...found } }
        : this.error(404, "NOT_FOUND");
    }
    const branchId = /^\/api\/v1\/branches\/([^/?]+)$/.exec(r.path)?.[1];
    if (branchId) {
      const found = this.branches.find((b) => b.id === branchId);
      return found
        ? { status: 200, body: { can_manage: true, ...found } }
        : this.error(404, "NOT_FOUND");
    }
    if (r.path.startsWith("/api/v1/departments"))
      return {
        status: 200,
        body: { count: 0, page: 1, page_size: 100, results: this.departments },
      };
    if (r.path.startsWith("/api/v1/branches"))
      return { status: 200, body: { count: 0, page: 1, page_size: 100, results: this.branches } };
    if (r.path === "/api/v1/organization")
      return this.organization
        ? { status: 200, body: this.organization }
        : this.error(403, "PERMISSION_DENIED");

    if (r.path === "/api/v1/auth/logout" || r.path === "/api/v1/auth/logout-all")
      return { status: 204 };
    if (r.path === "/api/v1/auth/password/change") {
      this.me = meBody({ user: { ...this.me.user, must_change_password: false } });
      return { status: 200, body: this.me.user };
    }
    return this.error(404, "NOT_FOUND");
  }
}

export function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    storage: {
      getServer: async () => data.get("server") ?? null,
      setServer: async (v: string) => void data.set("server", v),
      clearServer: async () => void data.delete("server"),
      getRefreshToken: async () => data.get("refresh") ?? null,
      setRefreshToken: async (v: string) => void data.set("refresh", v),
      clearRefreshToken: async () => void data.delete("refresh"),
    },
  };
}
