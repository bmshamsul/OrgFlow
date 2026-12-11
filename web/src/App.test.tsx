import { client } from "@orgflow/api-client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { App } from "./App";

const server = setupServer();
beforeAll(() => {
  client.setConfig({ baseUrl: "http://localhost" });
  server.listen({ onUnhandledFrame: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderAt(path: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("App", () => {
  it("shows the server status from the API", async () => {
    server.use(
      http.get("http://localhost/api/v1/health", () => HttpResponse.json({ status: "ok" })),
    );
    renderAt("/");
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("ok"));
  });

  it("shows an alert when the server fails", async () => {
    server.use(
      http.get("http://localhost/api/v1/health", () => new HttpResponse(null, { status: 500 })),
    );
    renderAt("/");
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("unreachable"));
  });

  it("renders the form route with react-hook-form", () => {
    renderAt("/form");
    expect(screen.getByLabelText("Name")).toBeTruthy();
  });
});
