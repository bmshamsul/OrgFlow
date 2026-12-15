/** Push settings on the web: the organization chooses what a push message shows (BR-99). */
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ADMIN,
  REFERENCE,
  csrf,
  meHandler,
  renderApp,
  server,
  startMockServer,
} from "./test-utils";

startMockServer();

const ORGANIZATION = {
  id: "o1",
  name: "Acme",
  legal_name: "",
  email: "",
  phone: "",
  address: "",
  website: "",
  country: "BD",
  base_currency: "BDT",
  timezone: "Asia/Dhaka",
  language: "en",
  weekly_off_days: ["friday"],
  push_preview: "minimal",
  updated_at: "2026-12-15T00:00:00Z",
};

function use(permissions: string[], bodies: unknown[]) {
  server.use(
    meHandler({
      ...ADMIN,
      permissions: Object.fromEntries(permissions.map((p) => [p, ["organization"]])),
    }),
    csrf,
    http.get("*/api/v1/reference-data", () => HttpResponse.json(REFERENCE)),
    http.get("*/api/v1/organization", () => HttpResponse.json(ORGANIZATION)),
    http.patch("*/api/v1/organization", async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      bodies.push(body);
      return HttpResponse.json({ ...ORGANIZATION, ...body });
    }),
  );
}

describe("what a push message shows", () => {
  it("defaults to only saying something is new, and can be changed to the title", async () => {
    const bodies: Record<string, unknown>[] = [];
    use(
      ["organization.profile.view", "organization.profile.update", "organization.settings.manage"],
      bodies,
    );
    renderApp("/organization");
    const select = (await screen.findByLabelText("What a push message shows")) as HTMLSelectElement;
    expect(select.value).toBe("minimal");
    fireEvent.change(select, { target: { value: "title" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]?.push_preview).toBe("title");
  });

  it("is read-only without the settings permission and is not sent", async () => {
    const bodies: Record<string, unknown>[] = [];
    use(["organization.profile.view", "organization.profile.update"], bodies);
    renderApp("/organization");
    const select = (await screen.findByLabelText("What a push message shows")) as HTMLSelectElement;
    expect(select.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("push_preview");
  });
});
