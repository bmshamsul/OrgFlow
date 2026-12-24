import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { ADMIN, meHandler, renderApp, server, startMockServer } from "./test-utils";

startMockServer();

const apiError = (code: string, status: number, details: unknown[] = []) =>
  HttpResponse.json({ error: { code, message: "msg", details, request_id: "r" } }, { status });
const csrf = http.get("*/api/v1/auth/csrf", () => HttpResponse.json({ csrf_token: "tok" }));

function enterCredentials() {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@example.invalid" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a long passphrase" } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("the second sign-in step", () => {
  it("asks for the code after the password and completes the sign-in", async () => {
    let signedIn = false;
    let body: Record<string, string> = {};
    server.use(
      http.get("*/api/v1/me", () =>
        signedIn ? HttpResponse.json(ADMIN) : apiError("NOT_AUTHENTICATED", 401),
      ),
      csrf,
      http.post("*/api/v1/auth/login", () =>
        HttpResponse.json(
          { two_step_required: true, challenge: "c-1", expires_at: "2030-01-01T00:00:00Z" },
          { status: 202 },
        ),
      ),
      http.post("*/api/v1/auth/two-step/verify", async ({ request }) => {
        body = (await request.json()) as Record<string, string>;
        signedIn = true;
        return HttpResponse.json(ADMIN.user);
      }),
    );
    renderApp();
    await screen.findByLabelText("Email");
    enterCredentials();
    const input = await screen.findByLabelText("Six-digit code");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    expect(input.getAttribute("inputmode")).toBe("numeric");
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("navigation", { name: "Main navigation" });
    expect(body).toEqual({ challenge: "c-1", code: "123456" });
  });

  it("sends a recovery code when the person chooses one", async () => {
    let body: Record<string, string> = {};
    server.use(
      meHandler(null),
      csrf,
      http.post("*/api/v1/auth/login", () =>
        HttpResponse.json(
          { two_step_required: true, challenge: "c-2", expires_at: "2030-01-01T00:00:00Z" },
          { status: 202 },
        ),
      ),
      http.post("*/api/v1/auth/two-step/verify", async ({ request }) => {
        body = (await request.json()) as Record<string, string>;
        return apiError("INVALID_TWO_STEP_CODE", 401);
      }),
    );
    renderApp();
    await screen.findByLabelText("Email");
    enterCredentials();
    await screen.findByLabelText("Six-digit code");
    fireEvent.click(screen.getByRole("button", { name: "Use a recovery code" }));
    fireEvent.change(screen.getByLabelText("Recovery code"), { target: { value: "abcde-fghjk" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/code is not correct/i);
    expect(body).toEqual({ challenge: "c-2", recovery_code: "abcde-fghjk" });
  });

  it("offers a way back when the step has expired", async () => {
    server.use(
      meHandler(null),
      csrf,
      http.post("*/api/v1/auth/login", () =>
        HttpResponse.json(
          { two_step_required: true, challenge: "c-3", expires_at: "2030-01-01T00:00:00Z" },
          { status: 202 },
        ),
      ),
      http.post("*/api/v1/auth/two-step/verify", () => apiError("TWO_STEP_CHALLENGE_INVALID", 401)),
    );
    renderApp();
    await screen.findByLabelText("Email");
    enterCredentials();
    fireEvent.change(await screen.findByLabelText("Six-digit code"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/expired/i);
    expect(screen.queryByLabelText("Six-digit code")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back to sign in" }));
    expect(await screen.findByLabelText("Email")).toBeTruthy();
  });
});

describe("two-step sign-in on the account page", () => {
  it("sets it up: key, address, first code, then the recovery codes once", async () => {
    let on = false;
    let sent = "";
    server.use(
      meHandler(ADMIN),
      csrf,
      http.get("*/api/v1/auth/two-step", () =>
        HttpResponse.json({
          enabled: on,
          enabled_at: on ? "2026-06-01T10:00:00Z" : null,
          recovery_codes_left: on ? 10 : 0,
          setup_required: false,
        }),
      ),
      http.post("*/api/v1/auth/two-step/start", () =>
        HttpResponse.json({
          secret: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", // secret-scan: allow (dummy test key)
          uri: "otpauth://totp/OrgFlow%3Aadmin?secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567",
          qr: { size: 3, rows: ["110", "010", "101"] },
        }),
      ),
      http.post("*/api/v1/auth/two-step/confirm", async ({ request }) => {
        sent = ((await request.json()) as { code: string }).code;
        on = true;
        return HttpResponse.json({
          recovery_codes: Array.from({ length: 10 }, (_, i) => `aaaa${i}-bbbb${i}`),
        });
      }),
    );
    renderApp("/account");
    const section = (await screen.findByRole("heading", { name: "Two-step sign-in" })).closest(
      "section, .card",
    ) as HTMLElement;
    expect(await within(section).findByText("Off")).toBeTruthy();
    fireEvent.click(within(section).getByRole("button", { name: "Set up two-step sign-in" }));
    const key = await screen.findByTestId("two-step-key");
    expect(key.textContent).toBe("ABCD EFGH IJKL MNOP QRST UVWX YZ23 4567");
    expect(screen.getByText(/^otpauth:\/\/totp\//)).toBeTruthy();
    // The QR code: an image with alt text, a 3-module matrix plus the 4-module quiet zone
    // on every side, and one dark run per row segment (5 dark modules).
    const qr = screen.getByRole("img", { name: "QR code for your authenticator app" });
    expect(qr.getAttribute("viewBox")).toBe("0 0 11 11");
    expect(qr.getAttribute("style")).toBeNull();
    const path = qr.querySelector("path")?.getAttribute("d") ?? "";
    expect(path).toBe("M4 4h2v1h-2zM5 5h1v1h-1zM4 6h1v1h-1zM6 6h1v1h-1z");
    const dark = [...path.matchAll(/h(\d+)v1/g)].reduce((n, m) => n + Number(m[1]), 0);
    expect(dark).toBe(5);
    const input = screen.getByLabelText("Six-digit code");
    expect(input.getAttribute("autocomplete")).toBe("one-time-code");
    const button = screen.getByRole("button", { name: "Switch on" });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByText("Enter the 6-digit code.")).toBeTruthy();
    expect(sent).toBe("");
    fireEvent.change(input, { target: { value: "654 321" } });
    fireEvent.click(button);
    const list = await screen.findByRole("list", { name: "Recovery codes" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);
    expect(sent).toBe("654 321");
    expect(screen.getByRole("button", { name: "Download as text" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I have saved my recovery codes" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Recovery codes" })).toBeNull());
    expect(await screen.findByText(/10 recovery codes left/)).toBeTruthy();
  });

  it("switches it off only with the password and a code, and shows a wrong code next to the field", async () => {
    let body: Record<string, string> = {};
    let attempts = 0;
    server.use(
      meHandler(ADMIN),
      csrf,
      http.get("*/api/v1/auth/two-step", () =>
        HttpResponse.json({
          enabled: true,
          enabled_at: "2026-06-01T10:00:00Z",
          recovery_codes_left: 4,
          setup_required: false,
        }),
      ),
      http.post("*/api/v1/auth/two-step/disable", async ({ request }) => {
        body = (await request.json()) as Record<string, string>;
        attempts += 1;
        return attempts === 1
          ? apiError("VALIDATION_ERROR", 400, [
              {
                field: "code",
                code: "INVALID_TWO_STEP_CODE",
                message: "That code is not correct.",
              },
            ])
          : new HttpResponse(null, { status: 204 });
      }),
    );
    renderApp("/account");
    fireEvent.click(await screen.findByRole("button", { name: "Switch off" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Your password"), {
      target: { value: "a long passphrase" },
    });
    fireEvent.change(within(dialog).getByLabelText("Six-digit code"), {
      target: { value: "111111" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch off" }));
    expect(await within(dialog).findByText("That code is not correct.")).toBeTruthy();
    expect(body).toEqual({ password: "a long passphrase", code: "111111" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Use a recovery code" }));
    fireEvent.change(within(dialog).getByLabelText("Recovery code"), {
      target: { value: "aaaaa-bbbbb" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Switch off" }));
    await waitFor(() =>
      expect(body).toEqual({ password: "a long passphrase", recovery_code: "aaaaa-bbbbb" }),
    );
  });
});

describe("two-step sign-in required by the organization", () => {
  it("shows only the setup until it is done", async () => {
    server.use(
      meHandler({ ...ADMIN, two_step: { setup_required: true } }),
      csrf,
      http.post("*/api/v1/auth/two-step/start", () =>
        HttpResponse.json({
          secret: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", // secret-scan: allow (dummy test key)
          uri: "otpauth://totp/x",
          qr: { size: 1, rows: ["1"] },
        }),
      ),
    );
    renderApp("/users");
    expect(await screen.findByRole("heading", { name: "Set up two-step sign-in" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(await screen.findByTestId("two-step-key")).toBeTruthy();
  });
});
