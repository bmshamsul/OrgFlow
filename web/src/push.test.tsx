/** Push on the web (DR-07, BR-99): a push message never shows notification text, so the
 * Organization page has no preview setting and sends none. */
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
  updated_at: "2026-12-15T00:00:00Z",
};

describe("the Organization page and push", () => {
  it("offers no choice about what a push message shows and sends no such field", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      meHandler({
        ...ADMIN,
        permissions: Object.fromEntries(
          [
            "organization.profile.view",
            "organization.profile.update",
            "organization.settings.manage",
          ].map((p) => [p, ["organization"]]),
        ),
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
    renderApp("/organization");
    await screen.findByDisplayValue("Acme");
    expect(screen.queryByLabelText("What a push message shows")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("push_preview");
  });

  it("gives the organization's own details their autofill tokens (M4)", async () => {
    server.use(
      meHandler({
        ...ADMIN,
        permissions: Object.fromEntries(
          ["organization.profile.view", "organization.profile.update"].map((p) => [
            p,
            ["organization"],
          ]),
        ),
      }),
      csrf,
      http.get("*/api/v1/reference-data", () => HttpResponse.json(REFERENCE)),
      http.get("*/api/v1/organization", () => HttpResponse.json(ORGANIZATION)),
    );
    renderApp("/organization");
    const name = await screen.findByDisplayValue("Acme");
    expect(name.getAttribute("autocomplete")).toBe("organization");
    expect(screen.getByLabelText("Address").getAttribute("autocomplete")).toBe("street-address");
    expect(screen.getByLabelText("Email").getAttribute("autocomplete")).toBe("email");
  });
});
