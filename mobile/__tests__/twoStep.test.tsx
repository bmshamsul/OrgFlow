/** Two-step sign-in on the phone: the second sign-in step, the setup, and the forced setup. */
import { qrPath } from "../src/qrPath";
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { router } from "expo-router";
import { renderRouter } from "expo-router/testing-library";
import { act } from "react";

import { SessionManager } from "../src/session";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

let mockManager: SessionManager;
jest.mock("../src/defaultSession", () => ({ createSessionManager: () => mockManager }));

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;

const CHALLENGE = {
  status: 202,
  body: { two_step_required: true, challenge: "c-1", expires_at: "2030-01-01T00:00:00Z" },
};

function manager(): SessionManager {
  store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
  });
  return mockManager;
}

async function signIn() {
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
}

/** The server answers the password with a challenge, and the code with a token pair. */
function twoStepServer(accept: (body: Record<string, string>) => boolean) {
  server.override = (r) => {
    if (
      r.path === "/api/v1/auth/token" &&
      (r.body as { password?: string }).password === "right password"
    )
      return CHALLENGE;
    if (r.path === "/api/v1/auth/two-step/verify") {
      const body = r.body as Record<string, string>;
      if (!accept(body))
        return {
          status: 401,
          body: {
            error: { code: "INVALID_TWO_STEP_CODE", message: "x", details: [], request_id: "r" },
          },
        };
      return {
        status: 200,
        body: {
          access_token: "access-1",
          access_expires_at: "2030-01-01T00:00:00Z",
          refresh_token: "refresh-1",
          refresh_expires_at: "2030-01-01T00:00:00Z",
          user: server.me.user,
        },
      };
    }
    return undefined;
  };
}

beforeEach(() => {
  server = new FakeServer();
  store = memoryStorage();
});

describe("the second sign-in step", () => {
  it("the manager keeps the person signed out until the code is right", async () => {
    const m = manager();
    await m.start();
    twoStepServer((body) => body.code === "123456");
    const first = await m.login("ana@example.invalid", "right password");
    expect(first).toEqual({ ok: true, twoStep: { challenge: "c-1" } });
    expect(m.getState().phase).toBe("signed_out");
    expect(store.data.has("refresh")).toBe(false);
    const wrong = await m.verifyTwoStep("c-1", { code: "000000" });
    expect(wrong).toMatchObject({ ok: false, code: "INVALID_TWO_STEP_CODE" });
    expect(m.getState().phase).toBe("signed_out");
    expect(await m.verifyTwoStep("c-1", { code: "123456" })).toEqual({ ok: true });
    expect(m.getState().phase).toBe("ready");
    const sent = server.requests.filter((r) => r.path === "/api/v1/auth/two-step/verify");
    expect(sent.map((r) => r.body)).toEqual([
      { challenge: "c-1", code: "000000" },
      { challenge: "c-1", code: "123456" },
    ]);
  });

  it("sends a recovery code under its own name", async () => {
    const m = manager();
    await m.start();
    twoStepServer((body) => body.recovery_code === "abcde-fghjk");
    await m.login("ana@example.invalid", "right password");
    expect(await m.verifyTwoStep("c-1", { recoveryCode: "abcde-fghjk" })).toEqual({ ok: true });
    expect(m.getState().phase).toBe("ready");
  });

  it("the sign-in keyboard moves from the email to the password and submits from there (L9)", async () => {
    twoStepServer(() => true);
    manager();
    await renderRouter("./app", { initialUrl: "/" });
    await screen.findByTestId("sign-in");
    const email = screen.getByTestId("email");
    const password = screen.getByTestId("password");
    expect(email.props.returnKeyType).toBe("next");
    expect(password.props.returnKeyType).toBe("go");
    await fireEvent(email, "submitEditing"); // moves focus; must not submit with nothing typed
    expect(server.requests.filter((r) => r.path === "/api/v1/auth/token")).toHaveLength(0);
    await fireEvent.changeText(email, "ana@example.invalid");
    await fireEvent.changeText(password, "right password");
    await fireEvent(password, "submitEditing");
    expect(await screen.findByTestId("two-step-factor")).toBeTruthy();
  });

  it("the sign-in screen asks for the code, can switch to a recovery code and then signs in", async () => {
    twoStepServer((body) => body.recovery_code === "abcde-fghjk");
    manager();
    await renderRouter("./app", { initialUrl: "/" });
    await signIn();
    const factor = await screen.findByTestId("two-step-factor");
    expect(factor.props.autoComplete).toBe("one-time-code");
    expect(screen.getByText("Enter your code")).toBeTruthy();
    await fireEvent.changeText(factor, "000000");
    await fireEvent.press(screen.getByTestId("two-step-continue"));
    expect(await screen.findByTestId("error")).toHaveTextContent(/That code is not correct/);
    await fireEvent.press(screen.getByTestId("two-step-switch"));
    await fireEvent.changeText(screen.getByTestId("two-step-factor"), "abcde-fghjk");
    await fireEvent.press(screen.getByTestId("two-step-continue"));
    await waitFor(() => expect(mockManager.getState().phase).toBe("ready"));
  });

  it("an expired step sends the person back to the password with a message", async () => {
    server.override = (r) => {
      if (r.path === "/api/v1/auth/token") return CHALLENGE;
      if (r.path === "/api/v1/auth/two-step/verify")
        return {
          status: 401,
          body: {
            error: {
              code: "TWO_STEP_CHALLENGE_INVALID",
              message: "x",
              details: [],
              request_id: "r",
            },
          },
        };
      return undefined;
    };
    manager();
    await renderRouter("./app", { initialUrl: "/" });
    await signIn();
    await fireEvent.changeText(await screen.findByTestId("two-step-factor"), "123456");
    await fireEvent.press(screen.getByTestId("two-step-continue"));
    expect(await screen.findByTestId("sign-in")).toBeTruthy();
    expect(screen.getByTestId("error")).toHaveTextContent(/expired/);
  });
});

describe("setup", () => {
  it("the forced setup shows only the setup until it is done", async () => {
    server.me = meBody({ two_step: { setup_required: true } });
    manager();
    await renderRouter("./app", { initialUrl: "/" });
    await signIn();
    expect(await screen.findByText("Set up two-step sign-in")).toBeTruthy();
    expect(mockManager.getState().phase).toBe("two_step_setup");
  });

  it("sets two-step up with the key, a code and the recovery codes", async () => {
    let on = false;
    server.me = meBody({ two_step: { setup_required: true } });
    server.override = (r) => {
      if (r.path === "/api/v1/auth/two-step/start")
        return {
          status: 200,
          body: {
            secret: "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", // secret-scan: allow (dummy test key)
            uri: "otpauth://totp/OrgFlow%3Aana",
            qr: { size: 3, rows: ["110", "010", "101"] },
          },
        };
      if (r.path === "/api/v1/auth/two-step/confirm") {
        on = (r.body as { code: string }).code === "654321";
        return on
          ? {
              status: 200,
              body: { recovery_codes: Array.from({ length: 10 }, (_, i) => `aaaa${i}-bbbb${i}`) },
            }
          : {
              status: 400,
              body: {
                error: {
                  code: "VALIDATION_ERROR",
                  message: "x",
                  details: [{ field: "code", code: "INVALID_TWO_STEP_CODE", message: "no" }],
                  request_id: "r",
                },
              },
            };
      }
      return undefined;
    };
    manager();
    await renderRouter("./app", { initialUrl: "/" });
    await signIn();
    expect((await screen.findByTestId("two-step-key")).props.children).toBe(
      "ABCD EFGH IJKL MNOP QRST UVWX YZ23 4567",
    );
    // The QR code is drawn from the server's matrix (3 modules plus the 4-module quiet zone).
    const qr = screen.getByTestId("two-step-qr");
    expect(qr.props.accessibilityLabel).toBe("QR code for your authenticator app");
    expect(qr.props.viewBox ?? qr.props.vbWidth).toBeTruthy();
    expect(qrPath(["110", "010", "101"])).toBe("M4 4h2v1h-2zM5 5h1v1h-1zM4 6h1v1h-1zM6 6h1v1h-1z");
    const code = screen.getByTestId("two-step-code");
    expect(code.props.autoComplete).toBe("one-time-code");
    // The button stays enabled; pressing with no code names what is missing.
    expect(screen.getByTestId("two-step-confirm").props.accessibilityState?.disabled).toBe(false);
    await fireEvent.press(screen.getByTestId("two-step-confirm"));
    expect(await screen.findByText("Enter the 6-digit code.")).toBeTruthy();
    await fireEvent.changeText(code, "000000");
    await fireEvent.press(screen.getByTestId("two-step-confirm"));
    expect(await screen.findByTestId("error")).toHaveTextContent(/That code is not correct/);
    await fireEvent.changeText(screen.getByTestId("two-step-code"), "654321");
    await fireEvent.press(screen.getByTestId("two-step-confirm"));
    expect(await screen.findByTestId("recovery-codes")).toBeTruthy();
    expect(screen.getByText("aaaa0-bbbb0")).toBeTruthy();
    expect(screen.getByText("aaaa9-bbbb9")).toBeTruthy();
    server.me = meBody();
    await fireEvent.press(screen.getByTestId("recovery-saved"));
    await waitFor(() => expect(mockManager.getState().phase).toBe("ready"));
  });
});

describe("the account screen", () => {
  it("shows the status and switches two-step off with the password and a code", async () => {
    const bodies: unknown[] = [];
    server.override = (r) => {
      if (r.path === "/api/v1/auth/two-step")
        return {
          status: 200,
          body: {
            enabled: true,
            enabled_at: "2026-06-01T10:00:00Z",
            recovery_codes_left: 7,
            setup_required: false,
          },
        };
      if (r.path === "/api/v1/auth/two-step/disable") {
        bodies.push(r.body);
        return bodies.length === 1
          ? {
              status: 400,
              body: {
                error: {
                  code: "VALIDATION_ERROR",
                  message: "x",
                  details: [{ field: "password", code: "INVALID", message: "no" }],
                  request_id: "r",
                },
              },
            }
          : { status: 204 };
      }
      return undefined;
    };
    manager();
    await renderRouter("./app", { initialUrl: "/" });
    await signIn();
    await waitFor(() => expect(mockManager.getState().phase).toBe("ready"));
    await act(async () => router.push("/two-step"));
    expect(await screen.findByTestId("two-step-status")).toHaveTextContent(
      /On · .* · 7 recovery codes left/,
    );
    await fireEvent.press(screen.getByTestId("two-step-off"));
    await fireEvent.changeText(await screen.findByTestId("two-step-password"), "wrong");
    await fireEvent.changeText(screen.getByTestId("two-step-dialog-code"), "111111");
    await fireEvent.press(screen.getByTestId("two-step-off-dialog-confirm"));
    expect(await screen.findByText("The password is not correct.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("two-step-password"), "right password");
    await fireEvent.press(screen.getByTestId("two-step-off-dialog-confirm"));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual({ password: "right password", code: "111111" });
  });
});
