import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter } from "react-router";
import { afterAll, afterEach, beforeAll } from "vitest";
import type { Me } from "@orgflow/api-client";

import { configureApi, resetCsrfToken } from "./api";
import { App } from "./App";
import { SessionProvider } from "./session";

/** The sign-in page asks /system/info whether self-service reset exists; default: no email. */
const systemInfo = http.get("*/api/v1/system/info", () =>
  HttpResponse.json({
    product: "OrgFlow",
    server_version: "0.1.0",
    supported_api_versions: ["v1"],
    minimum_app_version: "0.0.0",
    auth_methods: ["session", "token"],
  }),
);

/** Lists the Home page and the audit feed load; empty unless a test installs its own handler. */
const emptyPage = (path: string) =>
  http.get(`*/api/v1/${path}`, () =>
    HttpResponse.json({ count: 0, page: 1, page_size: 100, results: [], next: null }),
  );

export const REFERENCE = {
  countries: [
    { code: "BD", name: "Bangladesh", calling_code: "+880" },
    { code: "IN", name: "India", calling_code: "+91" },
    { code: "CA", name: "Canada", calling_code: "+1" },
    { code: "US", name: "United States", calling_code: "+1" },
    { code: "AQ", name: "Antarctica" },
  ],
  currencies: [
    { code: "BDT", name: "Bangladeshi Taka" },
    { code: "USD", name: "US Dollar" },
  ],
  timezones: ["Asia/Dhaka", "Asia/Kolkata", "America/New_York", "UTC"],
  languages: [
    { code: "en", name: "English" },
    { code: "bn", name: "Bengali" },
  ],
};

export const SUMMARY = {
  active: 42,
  inactive: 3,
  joined_this_month: 5,
  left_last_90_days: 2,
  without_manager: 1,
  by_department: [
    { id: "d1", name: "Engineering", count: 20 },
    { id: "d2", name: "Sales", count: 12 },
    { id: null, name: "No department", count: 10 },
  ],
  by_branch: [
    { id: "b1", name: "Dhaka HQ", count: 30 },
    { id: "b2", name: "Chattogram", count: 12 },
  ],
  hires_by_month: Array.from({ length: 12 }, (_, i) => ({
    month: `2026-${String(i + 1).padStart(2, "0")}`,
    count: i,
  })),
  leavers_by_month: [],
  anniversaries: [
    {
      employee: { id: "e7", employee_code: "E7", full_name: "Mina Chowdhury" },
      date: "2026-12-20",
      years: 5,
    },
  ],
};

export const server = setupServer(
  http.get("*/api/v1/reference-data", () => HttpResponse.json(REFERENCE)),
  http.get("*/api/v1/employees/summary", () => HttpResponse.json(SUMMARY)),
  http.get("*/api/v1/employees/next-code", () => HttpResponse.json({ code: "E00010" })),
  http.get("*/api/v1/job-titles", () =>
    HttpResponse.json({ results: ["HR Officer", "Software Engineer"] }),
  ),
  http.get("*/api/v1/organization", () => HttpResponse.json({ country: "BD", phone: "" })),
  http.get("*/api/v1/employees/manager-suggestions", () =>
    HttpResponse.json({ line: [], dotted_line: [], recommended: null }),
  ),
  // Notes about a person: nobody may read them unless a test says so.
  http.get("*/api/v1/hr/employees/:id/notes/rights", () =>
    HttpResponse.json({ can_read: false, can_add: false }),
  ),
  systemInfo,
  emptyPage("audit-entries"),
  emptyPage("departments"),
  emptyPage("branches"),
  emptyPage("users"),
);

export function startMockServer() {
  beforeAll(() => {
    configureApi();
    server.listen({ onUnhandledFrame: "error" });
  });
  afterEach(() => {
    server.resetHandlers();
    resetCsrfToken();
    localStorage.clear();
    sessionStorage.clear();
  });
  afterAll(() => server.close());
}

export const ADMIN: Me = {
  user: {
    id: "u1",
    email: "admin@example.invalid",
    display_name: "Admin",
    must_change_password: false,
  },
  employee: null,
  roles: [{ id: "r1", name: "Administrator", is_system: true }] as Me["roles"],
  permissions: {
    "accounts.user.view": ["organization"],
    "accounts.role.view": ["organization"],
    "modules.config.manage": ["organization"],
    "audit.log.view": ["organization"],
    "organization.profile.view": ["organization"],
  },
  two_step: { setup_required: false },
  modules: [
    { key: "organization", features: [] },
    { key: "accounts", features: [] },
  ],
  organization: {
    name: "Acme",
    timezone: "UTC",
    language: "en",
    base_currency: "USD",
    weekly_off_days: [],
  },
  minimum_app_version: "0.0.0",
  files_max_bytes: 100 * 1024 * 1024,
};

export const meHandler = (me: Me | null) =>
  http.get("*/api/v1/me", () =>
    me
      ? HttpResponse.json(me)
      : HttpResponse.json(
          { error: { code: "NOT_AUTHENTICATED", message: "x", details: [], request_id: "r" } },
          { status: 401 },
        ),
  );

export function renderApp(path = "/") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

// --- shared by the notification, approval and leave tests ---------------------------------------

export const csrf = http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" }));
export const page = (results: unknown[], count = results.length) =>
  HttpResponse.json({ count, page: 1, page_size: 20, results });

export const FEATURES = ["leave.types", "leave.applications", "leave.balances", "leave.reports"];
export const withLeave = (permissions: Record<string, string[]>, over: Partial<Me> = {}): Me => ({
  ...ADMIN,
  user: { ...ADMIN.user, display_name: "Asha Rahman" },
  employee: { id: "e1", employee_code: "E1", full_name: "Asha Rahman", job_title: "Engineer" },
  permissions,
  modules: [
    { key: "organization", features: [] },
    { key: "people", features: [] },
    { key: "accounts", features: [] },
    { key: "notifications", features: ["notifications.in-app", "notifications.push"] },
    { key: "approvals", features: [] },
    { key: "leave", features: FEATURES },
  ],
  ...over,
});

/** The calls every signed-in page makes in the background. */
export const background = (unread = 0, pending = 0) => [
  csrf,
  http.get("*/api/v1/employees/e1", () =>
    HttpResponse.json({
      id: "e1",
      employee_code: "E1",
      first_name: "Asha",
      last_name: "Rahman",
      full_name: "Asha Rahman",
      job_title: "Engineer",
      department: null,
      branch: null,
      manager: null,
      status: "active",
    }),
  ),
  http.get("*/api/v1/employees", () => page([])),
  http.get("*/api/v1/notifications/unread-count", () => HttpResponse.json({ count: unread })),
  http.get("*/api/v1/approvals/inbox", () =>
    page(
      Array.from({ length: pending }, (_, i) => ({
        id: `r${i + 1}`,
        subject_module: "leave",
        subject_type: "leave.application",
        title: "Annual leave",
        summary: "3 Mar to 5 Mar",
        status: "pending",
        current_level: 1,
        created_at: "2026-12-10T08:00:00Z",
        decided_at: null,
        requested_by: { id: "u9", name: "Mina Chowdhury" },
      })),
      pending,
    ),
  ),
];

export const APPLY = { "leave.application.apply": ["own"] };

/** The main navigation with every group opened (groups start closed unless they hold the page). */
export async function findNav(): Promise<HTMLElement> {
  const nav = await screen.findByRole("navigation", { name: "Main navigation" });
  for (const toggle of within(nav).queryAllByRole("button", { expanded: false })) {
    fireEvent.click(toggle);
  }
  return nav;
}

/** The same person, also allowed to see other people (their menu is the full one, not the short one). */
export const reaching = (me: Me, scope = "reports"): Me => ({
  ...me,
  permissions: { ...me.permissions, "people.employee.view": [scope] },
});
