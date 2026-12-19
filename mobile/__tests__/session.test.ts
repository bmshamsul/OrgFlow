/** SessionManager against a fake server through the real generated API client. */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { employeesList, me } from "@orgflow/api-client";

import pkg from "../package.json";
import { SIGN_OUT_DEVICE_WAIT_MS, SessionManager } from "../src/session";
import { APP_PLATFORM, APP_VERSION } from "../src/version";
import { FakeServer, memoryStorage, meBody } from "../test-support/fakeServer";

const BASE = "https://orgflow.example.org";
let server: FakeServer;
let store: ReturnType<typeof memoryStorage>;

async function signedIn(): Promise<SessionManager> {
  store.data.set("server", BASE);
  const manager = new SessionManager({
    fetch: server.fetch as unknown as typeof fetch,
    storage: store.storage,
  });
  await manager.start();
  expect(manager.getState().phase).toBe("signed_out");
  expect(await manager.login("ana@example.invalid", "right password")).toEqual({ ok: true });
  expect(manager.getState().phase).toBe("ready");
  return manager;
}

beforeEach(() => {
  server = new FakeServer();
  store = memoryStorage();
});

describe("connect", () => {
  it("validates, confirms and saves a server", async () => {
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await manager.start();
    expect(manager.getState().phase).toBe("no_server");
    expect(await manager.checkServer("http://orgflow.example.org")).toEqual({
      ok: false,
      problem: "insecure",
    });
    expect(store.data.has("server")).toBe(false);
    const check = await manager.checkServer("orgflow.example.org");
    expect(check).toMatchObject({ ok: true, url: BASE, host: "orgflow.example.org" });
    expect(store.data.has("server")).toBe(false); // nothing saved before confirmation
    if (!check.ok) throw new Error("unreachable");
    await manager.useServer(check);
    expect(store.data.get("server")).toBe(BASE);
    expect(manager.getState()).toMatchObject({
      phase: "signed_out",
      serverHost: "orgflow.example.org",
    });
  });

  it("without a built-in server a first start asks for the address", async () => {
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await manager.start();
    expect(manager.getState()).toMatchObject({ phase: "no_server", connectHint: null });
    expect(server.requests).toEqual([]);
  });

  it("with a built-in server a first start checks it, saves it and goes to sign-in", async () => {
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      defaultServer: BASE,
    });
    await manager.start();
    expect(manager.getState()).toMatchObject({
      phase: "signed_out",
      serverUrl: BASE,
      serverHost: "orgflow.example.org",
      connectHint: null,
    });
    expect(store.data.get("server")).toBe(BASE);
    expect(server.requests.map((r) => r.path)).toEqual(["/api/v1/system/info"]);
  });

  it("a stored server wins over the built-in one", async () => {
    store.data.set("server", "https://other.example.org");
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      defaultServer: BASE,
    });
    await manager.start();
    expect(store.data.get("server")).toBe("https://other.example.org");
    expect(manager.getState().serverHost).toBe("other.example.org");
  });

  it("when the built-in server fails its check the server screen gets the address and the reason", async () => {
    server.fail = true;
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      defaultServer: BASE,
    });
    await manager.start();
    expect(manager.getState()).toMatchObject({
      phase: "no_server",
      serverUrl: null,
      connectHint: { address: BASE, problem: "unreachable" },
    });
    expect(store.data.has("server")).toBe(false);
  });

  it("a built-in server that is not OrgFlow is not saved", async () => {
    server.info = { product: "Something else" };
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      defaultServer: BASE,
    });
    await manager.start();
    expect(manager.getState().connectHint).toEqual({ address: BASE, problem: "not_orgflow" });
    expect(store.data.has("server")).toBe(false);
  });

  it("changing the server clears the hint and does not reconnect to the built-in one", async () => {
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      defaultServer: BASE,
    });
    await manager.start();
    await manager.changeServer();
    expect(manager.getState()).toMatchObject({
      phase: "no_server",
      serverUrl: null,
      connectHint: null,
    });
    expect(store.data.has("server")).toBe(false);
  });

  it("does not accept a server that is not OrgFlow", async () => {
    server.info = { product: "Something else" };
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    expect(await manager.checkServer(BASE)).toEqual({ ok: false, problem: "not_orgflow" });
  });
});

describe("tokens and transport (3a.2)", () => {
  it("stores only the refresh token, keeps the access token in memory, sends the app headers and no cookies", async () => {
    const manager = await signedIn();
    expect([...store.data.keys()].sort()).toEqual(["refresh", "server"]);
    expect(store.data.get("refresh")).toBe(server.refresh);
    expect([...store.data.values()]).not.toContain(server.access);
    expect(manager.hasAccessToken()).toBe(true);
    const meCall = server.requests.find((r) => r.path === "/api/v1/me");
    expect(meCall?.headers.authorization).toBe(`Bearer ${server.access}`);
    expect(meCall?.headers["x-app-version"]).toBe(APP_VERSION);
    expect(meCall?.headers["x-app-platform"]).toBe(APP_PLATFORM);
    expect(server.requests.every((r) => r.credentials === "omit")).toBe(true);
    expect(server.requests.every((r) => !("cookie" in r.headers))).toBe(true);
    const tokenCall = server.requests.find((r) => r.path === "/api/v1/auth/token");
    expect(tokenCall?.headers.authorization).toBeUndefined();
  });

  it("never uses AsyncStorage (not a dependency of the app)", () => {
    const names = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)];
    expect(names.some((name) => name.includes("async-storage"))).toBe(false);
  });

  it("refreshes once for many concurrent expired requests (single flight) and retries them", async () => {
    const manager = await signedIn();
    server.expired.add(server.access);
    server.refreshDelayMs = 20;
    const before = server.requests.length;
    const results = await Promise.all(Array.from({ length: 5 }, () => employeesList({})));
    expect(results.every((r) => r.response?.status === 200)).toBe(true);
    const refreshes = server.requests
      .slice(before)
      .filter((r) => r.path === "/api/v1/auth/token/refresh");
    expect(refreshes).toHaveLength(1);
    expect(store.data.get("refresh")).toBe(server.refresh); // rotated token stored
    expect(manager.getState().phase).toBe("ready");
  });

  it("stores the new refresh token before using the new access token", async () => {
    await signedIn();
    const old = server.access;
    server.expired.add(old);
    const order: string[] = [];
    const original = store.storage.setRefreshToken;
    store.storage.setRefreshToken = async (v: string) => {
      order.push("stored");
      await original(v);
    };
    server.override = (r) => {
      const token = r.headers.authorization;
      if (r.path === "/api/v1/me" && token && token !== `Bearer ${old}`) order.push("used");
      return undefined;
    };
    await me();
    expect(order).toEqual(["stored", "used"]);
  });

  it("wipes the stored token and returns to sign-in on SESSION_REVOKED", async () => {
    const manager = await signedIn();
    server.revoked = true;
    const response = await me();
    expect(response.response?.status).toBe(401);
    expect(store.data.has("refresh")).toBe(false);
    expect(manager.hasAccessToken()).toBe(false);
    expect(manager.getState()).toMatchObject({ phase: "signed_out", notice: "revoked", me: null });
    expect(store.data.get("server")).toBe(BASE);
  });

  it("wipes when the refresh itself is rejected (reuse or revoked family)", async () => {
    const manager = await signedIn();
    server.expired.add(server.access);
    server.refresh = "server-rotated-elsewhere";
    await me();
    expect(store.data.has("refresh")).toBe(false);
    expect(manager.getState()).toMatchObject({ phase: "signed_out", notice: "revoked" });
  });

  it("keeps the stored login when the refresh fails with a server error (upgrade in progress)", async () => {
    const manager = await signedIn();
    server.expired.add(server.access);
    server.override = (r) =>
      r.path === "/api/v1/auth/token/refresh"
        ? {
            status: 503,
            body: { error: { code: "MAINTENANCE", message: "", details: [], request_id: null } },
          }
        : undefined;
    await me();
    expect(store.data.get("refresh")).toBeTruthy();
    expect(manager.getState().phase).toBe("ready");
    expect(manager.getState().notice).toBe("unreachable");
  });

  it("does not sign out when the token was rotated by another request while this one was in flight", async () => {
    const manager = await signedIn();
    let first = true;
    server.override = (r) => {
      if (r.path !== "/api/v1/me" || !first) return undefined;
      first = false;
      // Meanwhile another request refreshed: the server and the client now hold a new token.
      const rotated = `rotated-${Date.now()}`;
      server.access = rotated;
      (manager as unknown as { accessToken: string }).accessToken = rotated;
      return {
        status: 401,
        body: { error: { code: "SESSION_REVOKED", message: "", details: [], request_id: null } },
      };
    };
    const result = await manager.authFetch(`${BASE}/api/v1/me`);
    expect(result.status).toBe(200);
    expect(manager.getState().phase).toBe("ready");
    expect(store.data.get("refresh")).toBeTruthy();
  });

  it("switches to update required on 426", async () => {
    const manager = await signedIn();
    server.override = (r) =>
      r.path === "/api/v1/me"
        ? {
            status: 426,
            body: {
              error: { code: "APP_UPDATE_REQUIRED", message: "", details: [], request_id: null },
            },
          }
        : undefined;
    await me();
    expect(manager.getState().phase).toBe("update_required");
  });
});

describe("start", () => {
  it("restores a session from the stored refresh token", async () => {
    store.data.set("server", BASE);
    store.data.set("refresh", server.refresh);
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await manager.start();
    expect(manager.getState().phase).toBe("ready");
    expect(store.data.get("refresh")).toBe(server.refresh);
  });

  it("shows update required or server too old from discovery", async () => {
    store.data.set("server", BASE);
    server.info = { ...server.info, minimum_app_version: "99.0.0" };
    const update = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await update.start();
    expect(update.getState().phase).toBe("update_required");
    server.info = { ...server.info, minimum_app_version: "0.0.0", supported_api_versions: ["v9"] };
    const old = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await old.start();
    expect(old.getState().phase).toBe("server_too_old");
  });

  it("keeps the stored token when the server is unreachable", async () => {
    store.data.set("server", BASE);
    store.data.set("refresh", "kept");
    server.fail = true;
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await manager.start();
    expect(manager.getState()).toMatchObject({ phase: "signed_out", notice: "unreachable" });
    expect(store.data.get("refresh")).toBe("kept");
  });

  it("goes to the forced password change when required", async () => {
    server.me = meBody({ user: { ...server.me.user, must_change_password: true } });
    store.data.set("server", BASE);
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await manager.start();
    await manager.login("ana@example.invalid", "right password");
    expect(manager.getState().phase).toBe("password_change");
    expect(await manager.changePassword("right password", "a new long passphrase")).toEqual({
      ok: true,
    });
    expect(manager.getState().phase).toBe("ready");
  });
});

describe("sign-in errors and sign-out", () => {
  it("reports invalid credentials and rate limiting", async () => {
    store.data.set("server", BASE);
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
    });
    await manager.start();
    expect(await manager.login("ana@example.invalid", "wrong")).toMatchObject({
      ok: false,
      code: "INVALID_CREDENTIALS",
    });
    server.override = (r) =>
      r.path === "/api/v1/auth/token"
        ? {
            status: 429,
            body: { error: { code: "RATE_LIMITED", message: "", details: [], request_id: null } },
            headers: { "Retry-After": "30" },
          }
        : undefined;
    expect(await manager.login("ana@example.invalid", "right password")).toMatchObject({
      ok: false,
      code: "RATE_LIMITED",
      retryAfter: 30,
    });
    expect(store.data.has("refresh")).toBe(false);
  });

  it("wipes locally on logout even when the network call fails", async () => {
    const manager = await signedIn();
    server.fail = true;
    await manager.logout();
    expect(store.data.has("refresh")).toBe(false);
    expect(manager.getState().phase).toBe("signed_out");
  });

  it("does not wait long for the phone to be removed from push when signing out", async () => {
    store.data.set("server", BASE);
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      beforeSignOut: () => new Promise<void>(() => undefined), // a server that never answers
    });
    await manager.start();
    await manager.login("ana@example.invalid", "right password");
    jest.useFakeTimers();
    const done = manager.logout();
    await jest.advanceTimersByTimeAsync(SIGN_OUT_DEVICE_WAIT_MS + 10);
    await done;
    jest.useRealTimers();
    expect(manager.getState().phase).toBe("signed_out");
    expect(server.requests.map((r) => r.path)).toContain("/api/v1/auth/logout");
  });

  it("revokes this session on logout and all sessions on logout everywhere", async () => {
    const manager = await signedIn();
    await manager.logout(true);
    expect(server.requests.map((r) => r.path)).toContain("/api/v1/auth/logout-all");
  });

  it("removes cached copies of files at start, on logout and when the session ends", async () => {
    const purge = jest.fn(async () => undefined);
    store.data.set("server", BASE);
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      purgeCache: purge,
    });
    await manager.start();
    expect(purge).toHaveBeenCalledTimes(1); // leftovers of an earlier run
    expect(await manager.login("ana@example.invalid", "right password")).toEqual({ ok: true });
    await manager.logout();
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it("signs out even when the cache cannot be cleaned", async () => {
    store.data.set("server", BASE);
    const manager = new SessionManager({
      fetch: server.fetch as unknown as typeof fetch,
      storage: store.storage,
      purgeCache: async () => {
        throw new Error("disk");
      },
    });
    await manager.start();
    expect(await manager.login("ana@example.invalid", "right password")).toEqual({ ok: true });
    await manager.logout();
    expect(manager.getState().phase).toBe("signed_out");
    expect(store.data.has("refresh")).toBe(false);
  });

  it("changing server signs out and wipes the server and token", async () => {
    const manager = await signedIn();
    await manager.changeServer();
    expect(store.data.size).toBe(0);
    expect(manager.getState()).toMatchObject({ phase: "no_server", serverUrl: null });
    expect(server.requests.map((r) => r.path)).toContain("/api/v1/auth/logout");
  });
});

jest.setTimeout(10000);
