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

export const server = setupServer();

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
