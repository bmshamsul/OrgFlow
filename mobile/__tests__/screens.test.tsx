/** Screens and routing per session phase (permission-aware navigation, 426, server too old,
 * forced password change, server confirmation). */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { renderRouter } from "expo-router/testing-library";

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

function app(withServer = true, defaultServer: string | null = null) {
  if (withServer) store.data.set("server", BASE);
  mockManager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
    defaultServer,
  });
  return renderRouter("./app", { initialUrl: "/" });
}

async function signIn() {
  await screen.findByTestId("sign-in");
  await fireEvent.changeText(screen.getByTestId("email"), "ana@example.invalid");
  await fireEvent.changeText(screen.getByTestId("password"), "right password");
  await fireEvent.press(screen.getByTestId("sign-in"));
}

beforeEach(() => {
  server = new FakeServer();
  store = memoryStorage();
});

describe("routing", () => {
  it("starts at the connect screen and confirms the host before saving", async () => {
    await app(false);
    await fireEvent.changeText(await screen.findByTestId("server-address"), "orgflow.example.org");
    await fireEvent.press(screen.getByTestId("check"));
    expect(await screen.findByTestId("confirm-host")).toHaveTextContent(
      "You are connecting to orgflow.example.org. Only continue if your organization gave you this address.",
    );
    expect(store.data.has("server")).toBe(false);
    await fireEvent.press(screen.getByTestId("confirm"));
    expect(await screen.findByTestId("sign-in")).toBeTruthy();
    expect(store.data.get("server")).toBe(BASE);
  });

  it("a build with a built-in server goes straight to sign-in and can still change server", async () => {
    await app(false, BASE);
    expect(await screen.findByTestId("sign-in")).toBeTruthy();
    expect(screen.queryByTestId("server-address")).toBeNull();
    expect(store.data.get("server")).toBe(BASE);
    expect(screen.getByTestId("change-server")).toHaveTextContent("Use a different server");
    await fireEvent.press(screen.getByTestId("change-server"));
    expect(await screen.findByTestId("server-address")).toHaveDisplayValue("");
    expect(store.data.has("server")).toBe(false);
  });

  it("a build without a built-in server starts at the server screen, as before", async () => {
    await app(false, null);
    expect(await screen.findByTestId("server-address")).toHaveDisplayValue("");
    expect(screen.queryByTestId("error")).toBeNull();
  });

  it("when the built-in server cannot be reached the server screen shows its address and the error", async () => {
    server.fail = true;
    await app(false, BASE);
    expect(await screen.findByTestId("server-address")).toHaveDisplayValue(BASE);
    expect(await screen.findByTestId("error")).toHaveTextContent(
      "Could not reach the server securely. Check the address and your connection.",
    );
    expect(store.data.has("server")).toBe(false);
    // The person can try again once the server answers.
    server.fail = false;
    await fireEvent.press(screen.getByTestId("check"));
    expect(await screen.findByTestId("confirm-host")).toBeTruthy();
  });

  it("rejects an http address with a clear message", async () => {
    await app(false);
    await fireEvent.changeText(
      await screen.findByTestId("server-address"),
      "http://orgflow.example.org",
    );
    await fireEvent.press(screen.getByTestId("check"));
    expect(await screen.findByTestId("error")).toHaveTextContent(
      "The address must start with https://.",
    );
  });

  it("shows the directory only to users with people.employee.view", async () => {
    server.me = meBody({ permissions: { "people.employee.view": ["department"] } });
    await app();
    await signIn();
    expect(await screen.findByTestId("section-directory")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("section-directory"));
    expect(await screen.findByTestId("directory-search")).toBeTruthy();
  });

  it("hides the directory without the permission", async () => {
    await app();
    await signIn();
    expect(await screen.findByTestId("section-profile")).toBeTruthy();
    expect(screen.queryByTestId("section-directory")).toBeNull();
    expect(screen.getByTestId("no-sections")).toBeTruthy();
  });

  it("forces the password change before anything else", async () => {
    server.me = meBody({ user: { ...meBody().user, must_change_password: true } });
    await app();
    await signIn();
    expect(await screen.findByTestId("save-password")).toBeTruthy();
    expect(screen.queryByTestId("section-profile")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("current-password"), "right password");
    await fireEvent.changeText(screen.getByTestId("new-password"), "a new long passphrase");
    await fireEvent.changeText(screen.getByTestId("repeat-password"), "a new long passphrase");
    await fireEvent.press(screen.getByTestId("save-password"));
    expect(await screen.findByTestId("section-profile")).toBeTruthy();
  });

  it("shows the update-required screen", async () => {
    server.info = { ...server.info, minimum_app_version: "99.0.0" };
    await app();
    expect(await screen.findByTestId("update-required")).toBeTruthy();
  });

  it("shows the server-too-old screen", async () => {
    server.info = { ...server.info, supported_api_versions: ["v9"] };
    await app();
    expect(await screen.findByTestId("server-too-old")).toBeTruthy();
  });

  it("returns to sign-in with a notice when the session is revoked", async () => {
    server.me = meBody({ permissions: { "people.employee.view": ["organization"] } });
    await app();
    await signIn();
    await screen.findByTestId("section-directory");
    server.revoked = true;
    await fireEvent.press(screen.getByTestId("section-directory"));
    expect(await screen.findByTestId("notice")).toHaveTextContent(
      "Your session has ended. Sign in again.",
    );
    expect(store.data.has("refresh")).toBe(false);
  });

  it("signs out from the profile", async () => {
    await app();
    await signIn();
    await fireEvent.press(await screen.findByTestId("section-profile"));
    await fireEvent.press(await screen.findByTestId("sign-out"));
    await waitFor(() => expect(screen.getByTestId("sign-in")).toBeTruthy());
    expect(store.data.has("refresh")).toBe(false);
  });
});
