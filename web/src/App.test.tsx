import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ADMIN, meHandler, renderApp, server, startMockServer, findNav } from "./test-utils";

startMockServer();

let issued = 0;
const apiError = (code: string, status: number, message = "msg") =>
  HttpResponse.json({ error: { code, message, details: [], request_id: "r" } }, { status });

describe("sign-in and session", () => {
  it("shows the sign-in page when there is no session", async () => {
    server.use(meHandler(null));
    renderApp();
    expect(await screen.findByRole("heading", { name: "Sign in to OrgFlow" })).toBeTruthy();
  });

  it("sends the CSRF token on login and keeps nothing in web storage", async () => {
    let seen: string | null = null;
    let signedIn = false;
    server.use(
      http.get("*/api/v1/me", () =>
        signedIn ? HttpResponse.json(ADMIN) : apiError("NOT_AUTHENTICATED", 401),
      ),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "tok-1" })),
      http.post("*/api/v1/auth/login", ({ request }) => {
        seen = request.headers.get("X-CSRFToken");
        signedIn = true;
        return HttpResponse.json({ user: ADMIN.user });
      }),
    );
    renderApp();
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "admin@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a long passphrase" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await screen.findByRole("navigation", { name: "Main navigation" });
    expect(seen).toBe("tok-1");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("retries once with a fresh token after CSRF_FAILED", async () => {
    const tokens: (string | null)[] = [];
    let signedIn = false;

    server.use(
      http.get("*/api/v1/me", () =>
        signedIn ? HttpResponse.json(ADMIN) : apiError("NOT_AUTHENTICATED", 401),
      ),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: `tok-${++issued}` })),
      http.post("*/api/v1/auth/login", ({ request }) => {
        tokens.push(request.headers.get("X-CSRFToken"));
        if (tokens.length === 1) return apiError("CSRF_FAILED", 403);
        signedIn = true;
        return HttpResponse.json({ user: ADMIN.user });
      }),
    );
    renderApp();
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "a@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await findNav();
    expect(tokens).toHaveLength(2);
    expect(tokens[1]).not.toBe(tokens[0]);
  });

  it("maps a login failure to a sentence", async () => {
    server.use(
      meHandler(null),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/auth/login", () => apiError("INVALID_CREDENTIALS", 401)),
    );
    renderApp();
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "a@example.invalid" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/not correct/i);
  });

  it("returns to sign-in with a notice when the session expires mid-use", async () => {
    let alive = true;
    server.use(
      http.get("*/api/v1/me", () =>
        alive ? HttpResponse.json(ADMIN) : apiError("NOT_AUTHENTICATED", 401),
      ),
      http.get("*/api/v1/users", () =>
        alive ? HttpResponse.json({ count: 0, results: [] }) : apiError("NOT_AUTHENTICATED", 401),
      ),
    );
    renderApp("/users");
    await screen.findByRole("heading", { name: "Users" });
    alive = false;
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "x" } });
    expect(await screen.findByRole("heading", { name: "Sign in to OrgFlow" })).toBeTruthy();
    expect(screen.getByText(/session has ended/i)).toBeTruthy();
  });

  it("signs out: back to the sign-in page, cached data gone", async () => {
    let signedIn = true;
    server.use(
      http.get("*/api/v1/me", () =>
        signedIn ? HttpResponse.json(ADMIN) : apiError("NOT_AUTHENTICATED", 401),
      ),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/auth/logout", () => {
        signedIn = false;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: "Sign in to OrgFlow" })).toBeTruthy();
  });

  it("forces a password change before anything else", async () => {
    server.use(meHandler({ ...ADMIN, user: { ...ADMIN.user, must_change_password: true } }));
    renderApp("/users");
    expect(await screen.findByText(/choose a new password/i)).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
  });
});

describe("error mapping", () => {
  it("has a message for every error code the backend emits", async () => {
    const { hasMessage } = await import("./strings");
    const codes = [
      "VALIDATION_ERROR",
      "NOT_AUTHENTICATED",
      "INVALID_CREDENTIALS",
      "TOKEN_EXPIRED",
      "SESSION_REVOKED",
      "PASSWORD_CHANGE_REQUIRED",
      "APP_UPDATE_REQUIRED",
      "PERMISSION_DENIED",
      "CSRF_FAILED",
      "NOT_FOUND",
      "CONFLICT",
      "STATE_INVALID",
      "DEPENDENCY_VIOLATION",
      "CONFIRMATION_REQUIRED",
      "MODULE_DISABLED",
      "FEATURE_DISABLED",
      "RATE_LIMITED",
      "INVALID_FILTER",
      "MALFORMED_REQUEST",
      "METHOD_NOT_ALLOWED",
      "NOT_ACCEPTABLE",
      "UNSUPPORTED_MEDIA_TYPE",
      "INTERNAL_ERROR",
    ];
    expect(codes.filter((code) => !hasMessage(`error.${code}`))).toEqual([]);
  });
});

describe("interruptions", () => {
  it("shows the update page on 426", async () => {
    server.use(http.get("*/api/v1/me", () => apiError("APP_UPDATE_REQUIRED", 426)));
    renderApp();
    expect(await screen.findByRole("heading", { name: /update/i })).toBeTruthy();
  });

  it("shows the maintenance page on 503", async () => {
    server.use(http.get("*/api/v1/me", () => apiError("MAINTENANCE", 503)));
    renderApp();
    expect(await screen.findByRole("heading", { name: /maintenance/i })).toBeTruthy();
  });
});

describe("navigation follows /me", () => {
  it("lists only what the user may open", async () => {
    server.use(meHandler({ ...ADMIN, permissions: { "accounts.user.view": ["organization"] } }));
    renderApp();
    const nav = await findNav();
    expect(within(nav).getByRole("link", { name: "Users" })).toBeTruthy();
    expect(within(nav).queryByRole("link", { name: "Access levels" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Audit log" })).toBeNull();
    expect(within(nav).queryByRole("link", { name: "Modules" })).toBeNull();
  });

  it("hides people when the people module is off, even with the permission", async () => {
    server.use(meHandler({ ...ADMIN, permissions: { "people.employee.view": ["organization"] } }));
    renderApp();
    const nav = await findNav();
    expect(within(nav).queryByRole("link", { name: "People" })).toBeNull();
  });

  it("shows the no-access page on a direct URL without permission", async () => {
    server.use(meHandler({ ...ADMIN, permissions: {} }));
    renderApp("/audit");
    expect(await screen.findByRole("heading", { name: "No access" })).toBeTruthy();
  });

  it("shows the not-found page for an unknown URL", async () => {
    server.use(meHandler(ADMIN));
    renderApp("/nothing-here");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });

  it("shows a not-found page when the server answers 404 for a record", async () => {
    server.use(
      meHandler({
        ...ADMIN,
        modules: [...ADMIN.modules, { key: "people", features: [] }],
        permissions: { "people.employee.view": ["organization"] },
      }),
      http.get("*/api/v1/departments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/branches", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/employees/:id", () => apiError("NOT_FOUND", 404)),
    );
    renderApp("/employees/abc");
    expect(await screen.findByRole("heading", { name: /not found/i })).toBeTruthy();
  });
});

describe("module configuration", () => {
  it("disables the toggle and shows the reason when the change is blocked", async () => {
    server.use(
      meHandler(ADMIN),
      http.get("*/api/v1/modules", () =>
        HttpResponse.json({
          count: 1,
          results: [
            {
              key: "people",
              name: "People",
              description: "",
              kind: "optional",
              available: true,
              configurable: true,
              enabled: true,
              enable_blockers: [],
              disable_blockers: ["Other modules depend on it."],
              features: [],
            },
          ],
        }),
      ),
    );
    renderApp("/modules");
    const toggle = await screen.findByRole("switch", { name: "People" });
    expect((toggle as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Other modules depend on it.")).toBeTruthy();
  });
});

describe("employee directory", () => {
  it("passes search and filters to the API and shows the result", async () => {
    const queries: string[] = [];
    server.use(
      meHandler({
        ...ADMIN,
        modules: [...ADMIN.modules, { key: "people", features: [] }],
        permissions: { "people.employee.view": ["organization"] },
      }),
      http.get("*/api/v1/departments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/branches", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/employees", ({ request }) => {
        queries.push(new URL(request.url).search);
        return HttpResponse.json({
          count: 1,
          results: [
            {
              id: "e1",
              employee_code: "E1",
              full_name: "Asha Rahman",
              first_name: "Asha",
              last_name: "Rahman",
              job_title: "Engineer",
              status: "active",
              department: null,
              branch: null,
              manager: null,
            },
          ],
        });
      }),
    );
    renderApp("/employees");
    await screen.findByText("Asha Rahman");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "asha" } });
    await waitFor(() => expect(queries.some((q) => q.includes("q=asha"))).toBe(true));
    expect(queries[0]).toContain("status=active");
  });
});

describe("accounts", () => {
  it("shows the temporary password once after creating a user", async () => {
    let body: unknown = null;
    const oneTime = "shown-once-4711";
    server.use(
      meHandler({
        ...ADMIN,
        permissions: {
          "accounts.user.view": ["organization"],
          "accounts.user.create": ["organization"],
        },
      }),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/users", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          {
            user: { id: "u9", email: "new@example.invalid" },
            temporary_password: oneTime,
          },
          { status: 201 },
        );
      }),
    );
    renderApp("/users/new");
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "new@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText(new RegExp(oneTime))).toBeTruthy();
    expect(body).toMatchObject({ email: "new@example.invalid" });
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("says a setup link was sent when the server shows no password", async () => {
    server.use(
      meHandler({
        ...ADMIN,
        permissions: {
          "accounts.user.view": ["organization"],
          "accounts.user.create": ["organization"],
        },
      }),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/users", () =>
        HttpResponse.json(
          {
            user: { id: "u9", email: "new@example.invalid" },
            temporary_password: "",
            delivery: "link",
          },
          { status: 201 },
        ),
      ),
    );
    renderApp("/users/new");
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "new@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText("A setup link was sent to new@example.invalid.")).toBeTruthy();
    expect(screen.queryByText("One-time password")).toBeNull();
    expect(document.querySelector("code.secret")).toBeNull();
  });

  it("shows the server's sentence when an account may not be made without email", async () => {
    server.use(
      meHandler({
        ...ADMIN,
        permissions: {
          "accounts.user.view": ["organization"],
          "accounts.user.create": ["organization"],
        },
      }),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/users", () =>
        HttpResponse.json(
          {
            error: {
              code: "OWNER_REQUIRED",
              message:
                "This account belongs to a person. Email is not set up on this server, so only an Owner can give it a password.",
              details: [],
              request_id: "r",
            },
          },
          { status: 403 },
        ),
      ),
    );
    renderApp("/users/new");
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "new@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(await screen.findByText(/Email is not set up on this server/)).toBeTruthy();
  });

  it("shows a built-in access level read-only, without the permission grid", async () => {
    server.use(
      meHandler({
        ...ADMIN,
        permissions: { ...ADMIN.permissions, "accounts.role.manage": ["organization"] },
      }),
      http.get("*/api/v1/permissions", () =>
        HttpResponse.json({
          count: 1,
          results: [
            {
              code: "accounts.user.view",
              module: "accounts",
              module_label: "User accounts",
              label: "See sign-in accounts",
              description: "See the list of sign-in accounts and their status.",
              category: "management",
              sensitive: false,
              organization_only: false,
              allowed_scopes: ["own", "reports", "department", "branch", "organization"],
              group: "User accounts",
              order: 1,
            },
          ],
        }),
      ),
      http.get("*/api/v1/roles/:id", () =>
        HttpResponse.json({
          id: "r1",
          name: "Administrator",
          description: "",
          is_system: true,
          is_active: true,
          active_holders: 1,
          grants: [{ permission: "accounts.user.view", scope: "organization" }],
        }),
      ),
    );
    renderApp("/roles/r1");
    expect(await screen.findByText(/built in and managed by OrgFlow/)).toBeTruthy();
    const view = (await screen.findByLabelText("See sign-in accounts", {
      selector: "input",
    })) as HTMLInputElement;
    expect(view.checked).toBe(true);
    expect(view.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByText("accounts.user.view", { selector: "label" })).toBeNull();
  });
});

describe("password reset by email (DR-18 a)", () => {
  const info = (methods: string[]) =>
    http.get("*/api/v1/system/info", () =>
      HttpResponse.json({
        product: "OrgFlow",
        server_version: "0.1.0",
        supported_api_versions: ["v1"],
        minimum_app_version: "0.0.0",
        auth_methods: methods,
      }),
    );

  it("tells the user to ask an administrator when the server has no email", async () => {
    server.use(meHandler(null), info(["session", "token"]));
    renderApp();
    expect(await screen.findByText(/Ask your administrator/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Forgot your password?" })).toBeNull();
  });

  it("requests a link and gives the same answer for any address", async () => {
    let asked: unknown = null;
    server.use(
      meHandler(null),
      info(["session", "token", "password_reset_email"]),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/auth/password/reset-request", async ({ request }) => {
        asked = await request.json();
        return new HttpResponse(null, { status: 202 });
      }),
    );
    renderApp("/forgot-password");
    fireEvent.change(await screen.findByLabelText("Email"), {
      target: { value: "nobody@example.invalid" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByText(/If an account exists/)).toBeTruthy();
    expect(asked).toEqual({ email: "nobody@example.invalid" });
  });

  it("sets a new password from the emailed link and shows an expired link clearly", async () => {
    let attempt = 0;
    let sent: unknown = null;
    server.use(
      meHandler(null),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/auth/password/reset-confirm", async ({ request }) => {
        sent = await request.json();
        attempt += 1;
        return attempt === 1
          ? HttpResponse.json(
              {
                error: {
                  code: "VALIDATION_ERROR",
                  message: "x",
                  details: [
                    {
                      field: "token",
                      code: "INVALID",
                      message: "The reset link is invalid or expired.",
                    },
                  ],
                  request_id: "r",
                },
              },
              { status: 400 },
            )
          : new HttpResponse(null, { status: 204 });
      }),
    );
    window.history.replaceState(null, "", "/reset-password#token=abc123");
    renderApp("/reset-password");
    const fill = () => {
      fireEvent.change(screen.getByLabelText("New password (at least 12 characters)"), {
        target: { value: "a brand new passphrase" },
      });
      fireEvent.change(screen.getByLabelText("Repeat the new password"), {
        target: { value: "a brand new passphrase" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    };
    await screen.findByLabelText("New password (at least 12 characters)");
    fill();
    expect(await screen.findByText("The reset link is invalid or expired.")).toBeTruthy();
    fill();
    expect(await screen.findByText(/Sign in with the new password/)).toBeTruthy();
    expect(sent).toEqual({ token: "abc123", new_password: "a brand new passphrase" });
    expect(window.location.hash).toBe("");
  });

  it("explains an incomplete link", async () => {
    server.use(meHandler(null));
    window.history.replaceState(null, "", "/reset-password");
    renderApp("/reset-password");
    expect(await screen.findByText(/incomplete/)).toBeTruthy();
  });
});

describe("account", () => {
  it("signs out on all devices", async () => {
    let signedIn = true;
    let called = false;
    server.use(
      http.get("*/api/v1/me", () =>
        signedIn ? HttpResponse.json(ADMIN) : apiError("NOT_AUTHENTICATED", 401),
      ),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.post("*/api/v1/auth/logout-all", () => {
        called = true;
        signedIn = false;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/account");
    const section = await screen.findByRole("region", { name: "Sign out on all devices" });
    fireEvent.click(within(section).getByRole("button", { name: "Sign out on all devices" }));
    expect(await screen.findByRole("heading", { name: "Sign in to OrgFlow" })).toBeTruthy();
    expect(called).toBe(true);
  });

  it("edits a user's display name", async () => {
    let body: unknown = null;
    const user = {
      id: "u9",
      email: "x@example.invalid",
      display_name: "Old",
      is_active: true,
      must_change_password: false,
      employee: null,
      last_login_at: null,
    };
    server.use(
      meHandler({
        ...ADMIN,
        permissions: {
          "accounts.user.view": ["organization"],
          "accounts.user.update": ["organization"],
        },
      }),
      http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "t" })),
      http.get("*/api/v1/users/u9", () => HttpResponse.json(user)),
      http.get("*/api/v1/role-assignments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/departments", () => HttpResponse.json({ count: 0, results: [] })),
      http.get("*/api/v1/branches", () => HttpResponse.json({ count: 0, results: [] })),
      http.patch("*/api/v1/users/u9", async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ ...user, display_name: "New" });
      }),
    );
    renderApp("/users/u9");
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "New" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Display name saved")).toBeTruthy();
    expect(body).toEqual({ display_name: "New" });
  });
});
