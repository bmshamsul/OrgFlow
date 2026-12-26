/** "Who employees can find by name": the setting on the Organization page. */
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
  require_two_step: false,
  directory_reach: "company",
  updated_at: "2026-12-26T00:00:00Z",
};

const holding = (codes: string[]) =>
  meHandler({
    ...ADMIN,
    permissions: Object.fromEntries(codes.map((p) => [p, ["organization"]])),
  });

describe("who employees can find by name", () => {
  it("shows the saved choice and saves a new one with the settings", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      holding([
        "organization.profile.view",
        "organization.profile.update",
        "organization.settings.manage",
      ]),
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
    const field = (await screen.findByLabelText(
      "Who employees can find by name",
    )) as HTMLSelectElement;
    expect(field.value).toBe("company");
    expect(Array.from(field.options).map((o) => o.text)).toEqual([
      "Whole company",
      "Same office",
      "Same department",
      "Only their manager and reports",
    ]);
    fireEvent.change(field, { target: { value: "office" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ directory_reach: "office" });
  });

  it("is read-only without the settings right and sends nothing", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      holding(["organization.profile.view", "organization.profile.update"]),
      csrf,
      http.get("*/api/v1/reference-data", () => HttpResponse.json(REFERENCE)),
      http.get("*/api/v1/organization", () =>
        HttpResponse.json({ ...ORGANIZATION, directory_reach: "nobody" }),
      ),
      http.patch("*/api/v1/organization", async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return HttpResponse.json(ORGANIZATION);
      }),
    );
    renderApp("/organization");
    const field = (await screen.findByLabelText(
      "Who employees can find by name",
    )) as HTMLSelectElement;
    expect(field.disabled).toBe(true);
    expect(field.value).toBe("nobody");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).not.toHaveProperty("directory_reach");
  });

  it("explains the setting", async () => {
    server.use(
      holding(["organization.profile.view", "organization.settings.manage"]),
      csrf,
      http.get("*/api/v1/reference-data", () => HttpResponse.json(REFERENCE)),
      http.get("*/api/v1/organization", () => HttpResponse.json(ORGANIZATION)),
    );
    renderApp("/organization");
    expect(await screen.findByLabelText("Who employees can find by name")).toBeTruthy();
    expect(screen.getByText("Finding people by name")).toBeTruthy();
  });
});
