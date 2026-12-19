import { fireEvent, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { Me } from "@orgflow/api-client";

import { ADMIN, meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const role = (over: Record<string, unknown>) => ({
  id: "r1",
  name: "Role",
  description: "",
  is_system: false,
  system_key: null,
  is_active: true,
  active_holders: 0,
  grants: [],
  ...over,
});

const OWNER = role({
  id: "r-owner",
  name: "Owner",
  description: "Everything, across the whole organization.",
  is_system: true,
  system_key: "owner",
  active_holders: 2,
  grants: [{ permission: "payroll.salary.view", scope: "organization" }],
});
const EMPLOYEE = role({ id: "r-emp", name: "Employee", description: "Own record" });

const assigner: Me = {
  ...ADMIN,
  permissions: {
    ...ADMIN.permissions,
    "accounts.user.assign_role": ["organization"],
    "accounts.role.manage": ["organization"],
    "accounts.user.update": ["organization"],
  },
};
const owner: Me = {
  ...assigner,
  roles: [{ id: "r-owner", name: "Owner", is_system: true, system_key: "owner" }],
};

describe("the built-in Owner access level", () => {
  it("is a built-in card with its plain sentence and holder count", async () => {
    server.use(
      meHandler(assigner),
      http.get("*/api/v1/roles", () => HttpResponse.json({ count: 2, results: [OWNER, EMPLOYEE] })),
    );
    renderApp("/roles");
    const card = await screen.findByRole("link", { name: /Owner/ });
    expect(within(card).getByText("Everything, across the whole organization.")).toBeTruthy();
    expect(within(card).getByText("Built in")).toBeTruthy();
    expect(within(card).getByText("2 people")).toBeTruthy();
    expect(card.className).toContain("level-card-owner");
  });

  it("opens as a read-only page with a plain-words summary and no grid", async () => {
    server.use(
      meHandler(assigner),
      http.get("*/api/v1/permissions", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/roles/:id", () => HttpResponse.json(OWNER)),
    );
    renderApp("/roles/r-owner");
    expect(await screen.findByText(/The Owner level is built in/)).toBeTruthy();
    expect(
      screen.getByText(/Everything, across the whole organization\. This level cannot be edited/),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByLabelText("Edit employees")).toBeNull();
    expect(screen.getByText("2 people")).toBeTruthy();
  });

  const user = {
    id: "u9",
    email: "x@example.invalid",
    display_name: "Xavier",
    is_active: true,
    must_change_password: false,
    employee: null,
    last_login_at: null,
  };
  const holdsOwner = {
    id: "a-owner",
    user_id: "u9",
    role: { id: "r-owner", name: "Owner", is_system: true, system_key: "owner" },
    targets: [],
    created_at: "2026-12-19T00:00:00Z",
  };
  const userHandlers = [
    http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
    http.get("*/api/v1/users/u9", () => HttpResponse.json(user)),
    http.get("*/api/v1/roles", () => HttpResponse.json({ count: 2, results: [OWNER, EMPLOYEE] })),
    http.get("*/api/v1/departments", () => HttpResponse.json({ count: 0, results: [] })),
    http.get("*/api/v1/branches", () => HttpResponse.json({ count: 0, results: [] })),
  ];

  it("is offered on a user's page only to an Owner", async () => {
    server.use(
      meHandler(assigner),
      ...userHandlers,
      http.get("*/api/v1/role-assignments", () => HttpResponse.json({ count: 0, results: [] })),
    );
    const first = renderApp("/users/u9");
    const picker = await screen.findByRole("combobox", { name: "Access level" });
    fireEvent.focus(picker);
    expect(await screen.findByRole("option", { name: /Employee/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Owner/ })).toBeNull();
    first.unmount();

    server.use(meHandler(owner));
    renderApp("/users/u9");
    fireEvent.focus(await screen.findByRole("combobox", { name: "Access level" }));
    expect(await screen.findByRole("option", { name: /Owner/ })).toBeTruthy();
  });

  it("cannot be removed from someone by a person who is not an Owner", async () => {
    server.use(
      meHandler(assigner),
      ...userHandlers,
      http.get("*/api/v1/role-assignments", () =>
        HttpResponse.json({ count: 1, results: [holdsOwner] }),
      ),
    );
    const first = renderApp("/users/u9");
    expect(await screen.findByText("Everything, across the whole organization.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove .*Owner|Owner/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add target" })).toBeNull();
    first.unmount();

    server.use(meHandler(owner));
    renderApp("/users/u9");
    expect(await screen.findByRole("button", { name: /Owner/ })).toBeTruthy();
  });
  it("offers Add target on an ordinary level but not on a built-in one", async () => {
    const admin = {
      id: "a-admin",
      user_id: "u9",
      role: { id: "r-admin", name: "Administrator", is_system: true, system_key: "administrator" },
      targets: [],
      created_at: "2026-12-19T00:00:00Z",
    };
    const plain = {
      id: "a-emp",
      user_id: "u9",
      role: { id: "r-emp", name: "Employee", is_system: false, system_key: null },
      targets: [],
      created_at: "2026-12-19T00:00:00Z",
    };
    server.use(
      meHandler(owner),
      ...userHandlers,
      http.get("*/api/v1/role-assignments", () =>
        HttpResponse.json({ count: 2, results: [admin, plain] }),
      ),
    );
    renderApp("/users/u9");
    await screen.findByText("Administrator");
    expect(screen.getAllByRole("button", { name: "Add target" })).toHaveLength(1);
  });
});
