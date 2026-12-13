import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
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

export const server = setupServer(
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
