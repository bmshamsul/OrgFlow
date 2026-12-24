/**
 * Session management (security-architecture.md 3a.2, 3a.3, 3a.5, 3a.7).
 *
 * - The access token lives in memory; the refresh token and the server address in secure storage.
 * - Every API call goes through ``authFetch``: bearer token, ``X-App-Version`` and
 *   ``X-App-Platform`` headers, no cookies. ``TOKEN_EXPIRED`` triggers one refresh shared by every
 *   concurrent request (single flight), then the request is retried once.
 * - ``SESSION_REVOKED`` (or a failed refresh) wipes the stored token and returns to sign-in.
 * - 426 ``APP_UPDATE_REQUIRED`` switches to the update-required screen.
 * - The new refresh token is stored before it is used (no grace window on the server, DR-41).
 */
import { markSaved } from "./dirtyState";
import {
  authLogout,
  authLogoutAll,
  authPasswordChange,
  authToken,
  authTokenRefresh,
  client,
  me as fetchMe,
  twoStepVerify,
} from "@orgflow/api-client";
import type { Me, SystemInfo, TokenPair } from "@orgflow/api-client";

import { compatibility, discover, type Discovery } from "./discovery";
import { secureStorage, type Storage } from "./secureStorage";
import { normalizeServerUrl, type UrlProblem } from "./serverUrl";
import { APP_PLATFORM, APP_VERSION } from "./version";

export type Phase =
  | "loading"
  | "no_server"
  | "signed_out"
  | "password_change"
  | "two_step_setup"
  | "ready"
  | "update_required"
  | "server_too_old";

export type Notice = "revoked" | "expired" | "unreachable" | null;

export type SessionState = {
  phase: Phase;
  serverUrl: string | null;
  serverHost: string | null;
  info: SystemInfo | null;
  me: Me | null;
  notice: Notice;
  /** Set when the build's default server could not be used: the server screen shows the address
   * and the reason. Cleared as soon as a server is chosen or the server is changed. */
  connectHint: { address: string; problem: Extract<ServerCheck, { ok: false }>["problem"] } | null;
};

export type FieldError = { field: string | null; code: string; message: string };
export type ActionResult =
  { ok: true } | { ok: false; code: string; details: FieldError[]; retryAfter?: number };

/** A sign-in that needs a second step carries the challenge to send with the code. */
export type LoginResult = ActionResult | { ok: true; twoStep: { challenge: string } };

export type ServerCheck =
  | { ok: true; url: string; host: string; info: SystemInfo }
  | { ok: false; problem: UrlProblem | Exclude<Discovery["kind"], "ok"> };

/** Sends a multipart form (React Native file parts are ``{ uri, name, type }``). */
export type FormSender = (
  url: string,
  headers: Record<string, string>,
  form: FormData,
) => Promise<{ status: number; body: string }>;

/** React Native's request objects cannot carry file parts, so uploads go through XMLHttpRequest. */
const xhrSender: FormSender = (url, headers, form) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText });
    xhr.onerror = () => reject(new TypeError("Network request failed"));
    xhr.send(form);
  });

type Deps = {
  /** Removes cached copies of files (downloaded attachments, the chooser's copies). */
  purgeCache: () => Promise<void>;
  /** Runs while the session is still valid, before it is revoked (push: remove this phone). */
  beforeSignOut: () => Promise<void>;
  fetch: typeof fetch;
  storage: Storage;
  allowInsecureLocalhost: boolean;
  upload: FormSender;
  /** The server address built into this build (app.config.ts), if any. Used only at a start
   * with no stored server. */
  defaultServer: string | null;
};

const AUTH_ENDPOINT = /\/api\/v1\/auth\/token(\/refresh)?$/;

type ErrorBody = { error?: { code?: string; details?: FieldError[] } };

function parsed(body: ErrorBody, status: number): { code: string; details: FieldError[] } {
  return { code: body.error?.code ?? `HTTP_${status}`, details: body.error?.details ?? [] };
}

/** The API error of a response this module still holds (the body is read from a clone). */
async function errorOf(response: Response): Promise<{ code: string; details: FieldError[] }> {
  try {
    return parsed((await response.clone().json()) as ErrorBody, response.status);
  } catch {
    return { code: `HTTP_${response.status}`, details: [] };
  }
}

/** The API error of a generated-client result (the client has already read the body). */
function errorOfResult(result: { error?: unknown; response?: Response }): {
  code: string;
  details: FieldError[];
} {
  if (!result.response) return { code: "UNREACHABLE", details: [] };
  return parsed((result.error ?? {}) as ErrorBody, result.response.status);
}

function hostOf(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/** How long sign-out waits for this phone to be removed from push before it signs out anyway. */
export const SIGN_OUT_DEVICE_WAIT_MS = 3_000;

const READS = /\/(preview|validate|check)(\/|\?|$)/;

export class SessionManager {
  private state: SessionState = {
    phase: "loading",
    serverUrl: null,
    serverHost: null,
    info: null,
    me: null,
    notice: null,
    connectHint: null,
  };
  private listeners = new Set<() => void>();
  private accessToken: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  private readonly deps: Deps;

  constructor(deps: Partial<Deps> = {}) {
    this.deps = {
      fetch: deps.fetch ?? ((...args) => fetch(...args)),
      storage: deps.storage ?? secureStorage,
      allowInsecureLocalhost: deps.allowInsecureLocalhost ?? false,
      purgeCache: deps.purgeCache ?? (async () => undefined),
      beforeSignOut: deps.beforeSignOut ?? (async () => undefined),
      upload: deps.upload ?? xhrSender,
      defaultServer: deps.defaultServer ?? null,
    };
    client.setConfig({ fetch: this.authFetch });
  }

  // --- state -----------------------------------------------------------------------------------

  getState = (): SessionState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  // --- transport -------------------------------------------------------------------------------

  /** ``fetch`` for the generated API client. */
  authFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input, init);
    const isAuthEndpoint = AUTH_ENDPOINT.test(request.url);
    const retry = request.clone();
    const tokenUsed = isAuthEndpoint ? null : this.accessToken;
    const response = await this.send(request, tokenUsed);
    if (response.status === 426) {
      this.set({ phase: "update_required" });
      return response;
    }
    if (response.status !== 401 || isAuthEndpoint || tokenUsed === null) return response;
    const { code } = await errorOf(response);
    if (code === "TOKEN_EXPIRED") {
      // Another request may already have refreshed: then just retry with the new token.
      const refreshed = this.accessToken !== tokenUsed || (await this.refresh());
      return refreshed && this.accessToken ? this.send(retry, this.accessToken) : response;
    }
    // A request sent with a token that another request has just rotated away is not a revoked
    // session: retry it once with the current token before treating the answer as final.
    if (this.accessToken !== null && this.accessToken !== tokenUsed) {
      return this.send(retry, this.accessToken);
    }
    await this.signOutLocally(code === "SESSION_REVOKED" ? "revoked" : "expired");
    return response;
  };

  private send(request: Request, token: string | null): Promise<Response> {
    const headers = new Headers(request.headers);
    headers.set("X-App-Version", APP_VERSION);
    headers.set("X-App-Platform", APP_PLATFORM);
    headers.set("Accept", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    else headers.delete("Authorization");
    return this.deps
      .fetch(new Request(request, { headers, credentials: "omit" }))
      .then((response) => {
        // A change the server accepted: whatever was typed before it is no longer unsaved.
        // (Previews and validations are POSTs that read; they save nothing.)
        if (
          response.ok &&
          request.method !== "GET" &&
          request.method !== "HEAD" &&
          !READS.test(request.url)
        )
          markSaved();
        return response;
      });
  }

  /** POST a multipart form with the session token; refreshes the token once on a 401. The reply
   * is the status and the parsed JSON body (``null`` when it is not JSON). */
  async postForm(path: string, form: FormData): Promise<{ status: number; json: unknown }> {
    const url = `${this.state.serverUrl ?? ""}${path}`;
    const send = async () => {
      const headers: Record<string, string> = {
        "X-App-Version": APP_VERSION,
        "X-App-Platform": APP_PLATFORM,
        Accept: "application/json",
      };
      if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
      return this.deps.upload(url, headers, form);
    };
    let reply = await send();
    if (reply.status === 401 && this.accessToken !== null && (await this.refresh()))
      reply = await send();
    if (reply.status === 426) this.set({ phase: "update_required" });
    let json: unknown = null;
    try {
      json = JSON.parse(reply.body);
    } catch {
      // Not JSON: the caller sees the status only.
    }
    return { status: reply.status, json };
  }

  /** Single-flight refresh: concurrent callers share one request (3a.2). */
  refresh(): Promise<boolean> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(): Promise<boolean> {
    const stored = await this.deps.storage.getRefreshToken();
    if (!stored) return false;
    let result: Awaited<ReturnType<typeof authTokenRefresh>>;
    try {
      result = await authTokenRefresh({ body: { refresh_token: stored } });
    } catch {
      this.set({ notice: "unreachable" });
      return false;
    }
    if (result.data) {
      await this.deps.storage.setRefreshToken(result.data.refresh_token);
      this.accessToken = result.data.access_token;
      return true;
    }
    // Only a 401 means the server refused this refresh token. A 429 or a 5xx (for example while the
    // server restarts during an upgrade) keeps the stored login so the next try can succeed.
    if (result.response?.status !== 401) {
      this.set({ notice: "unreachable" });
      return false;
    }
    const { code } = errorOfResult(result);
    await this.signOutLocally(code === "SESSION_REVOKED" ? "revoked" : "expired");
    return false;
  }

  /** A person's downloaded files must not outlive their session. Never blocks sign-out. */
  private async purgeFiles(): Promise<void> {
    try {
      await this.deps.purgeCache();
    } catch {
      // A cache that cannot be cleaned now is cleaned at the next start.
    }
  }

  private async signOutLocally(notice: Notice): Promise<void> {
    this.accessToken = null;
    await this.deps.storage.clearRefreshToken();
    await this.purgeFiles();
    if (this.state.phase !== "update_required" && this.state.phase !== "server_too_old") {
      this.set({ phase: this.state.serverUrl ? "signed_out" : "no_server", me: null, notice });
    } else {
      this.set({ me: null });
    }
  }

  // --- lifecycle -------------------------------------------------------------------------------

  async start(): Promise<void> {
    await this.purgeFiles(); // leftovers of an earlier run (a crash, or the app closed mid-share)
    const serverUrl = await this.deps.storage.getServer();
    if (!serverUrl) {
      const builtIn = this.deps.defaultServer;
      if (builtIn) await this.connectBuiltIn(builtIn);
      else this.set({ phase: "no_server" });
      return;
    }
    client.setConfig({ baseUrl: serverUrl });
    this.set({ serverUrl, serverHost: hostOf(serverUrl) });
    const found = await discover(serverUrl, this.deps.fetch);
    if (found.kind === "update_required" || found.kind === "server_too_old") {
      this.set({ phase: found.kind, info: found.info });
      return;
    }
    if (found.kind !== "ok") {
      this.set({ phase: "signed_out", notice: "unreachable" });
      return;
    }
    this.set({ info: found.info });
    if (await this.refresh()) await this.loadMe();
    else if (this.state.phase === "loading") this.set({ phase: "signed_out" });
  }

  /** First start of a build with a built-in server: the normal check, and when it passes the
   * server is saved and the person goes straight to sign-in. When it fails the server screen
   * opens with the address filled in and the reason shown. */
  private async connectBuiltIn(address: string): Promise<void> {
    const check = await this.checkServer(address);
    if (check.ok) await this.useServer(check);
    else this.set({ phase: "no_server", connectHint: { address, problem: check.problem } });
  }

  /** Validate an address and query the server; nothing is saved until ``useServer``. */
  async checkServer(input: string): Promise<ServerCheck> {
    const normalized = normalizeServerUrl(input, {
      allowInsecureLocalhost: this.deps.allowInsecureLocalhost,
    });
    if (!normalized.ok) return { ok: false, problem: normalized.problem };
    const found = await discover(normalized.url, this.deps.fetch);
    if (
      found.kind === "ok" ||
      found.kind === "update_required" ||
      found.kind === "server_too_old"
    ) {
      return { ok: true, url: normalized.url, host: normalized.host, info: found.info };
    }
    return { ok: false, problem: found.kind };
  }

  /** Save the confirmed server (3a.6: only after the user confirmed the resolved host). */
  async useServer(check: Extract<ServerCheck, { ok: true }>): Promise<void> {
    await this.deps.storage.clearRefreshToken();
    this.accessToken = null;
    await this.deps.storage.setServer(check.url);
    client.setConfig({ baseUrl: check.url });
    const verdict = compatibility(check.info);
    this.set({
      serverUrl: check.url,
      serverHost: check.host,
      info: check.info,
      me: null,
      notice: null,
      connectHint: null,
      phase:
        verdict.kind === "ok"
          ? "signed_out"
          : verdict.kind === "update_required"
            ? "update_required"
            : "server_too_old",
    });
  }

  async login(email: string, password: string): Promise<LoginResult> {
    let result: Awaited<ReturnType<typeof authToken>>;
    try {
      result = await authToken({
        body: { email: email.trim(), password, device_label: "Android" },
      });
    } catch {
      return { ok: false, code: "UNREACHABLE", details: [] };
    }
    if (!result.data) {
      const error = errorOfResult(result);
      const retryAfter = Number(result.response?.headers.get("Retry-After") ?? "0") || undefined;
      return { ok: false, ...error, retryAfter };
    }
    if ("challenge" in result.data)
      return { ok: true, twoStep: { challenge: result.data.challenge } };
    return this.startSession(result.data);
  }

  /** The second sign-in step: a code from the authenticator app, or a recovery code. */
  async verifyTwoStep(
    challenge: string,
    factor: { code: string } | { recoveryCode: string },
  ): Promise<ActionResult> {
    let result: Awaited<ReturnType<typeof twoStepVerify>>;
    try {
      result = await twoStepVerify({
        body:
          "code" in factor
            ? { challenge, code: factor.code }
            : { challenge, recovery_code: factor.recoveryCode },
      });
    } catch {
      return { ok: false, code: "UNREACHABLE", details: [] };
    }
    if (!result.data) {
      const error = errorOfResult(result);
      const retryAfter = Number(result.response?.headers.get("Retry-After") ?? "0") || undefined;
      return { ok: false, ...error, retryAfter };
    }
    // A phone's challenge is answered with the token pair (the web variant sets a cookie).
    return this.startSession(result.data as TokenPair);
  }

  private async startSession(pair: TokenPair): Promise<ActionResult> {
    await this.deps.storage.setRefreshToken(pair.refresh_token);
    this.accessToken = pair.access_token;
    await this.loadMe();
    return { ok: true };
  }

  async loadMe(): Promise<void> {
    try {
      const result = await fetchMe();
      if (result.data) {
        this.set({
          me: result.data,
          notice: null,
          phase: result.data.user.must_change_password
            ? "password_change"
            : result.data.two_step?.setup_required
              ? "two_step_setup"
              : "ready",
        });
      }
    } catch {
      this.set({ phase: "signed_out", notice: "unreachable" });
    }
  }

  async changePassword(current: string, next: string): Promise<ActionResult> {
    try {
      const result = await authPasswordChange({
        body: { current_password: current, new_password: next },
      });
      if (!result.data) return { ok: false, ...errorOfResult(result) };
    } catch {
      return { ok: false, code: "UNREACHABLE", details: [] };
    }
    await this.loadMe();
    return { ok: true };
  }

  /** Revoke this session (or all) on the server, and wipe locally even if the call fails (3a.2). */
  async logout(everywhere = false): Promise<void> {
    try {
      if (this.accessToken) {
        try {
          // Bounded: a slow server must not keep the person signed in.
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              this.deps.beforeSignOut(),
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, SIGN_OUT_DEVICE_WAIT_MS);
              }),
            ]);
          } finally {
            clearTimeout(timer);
          }
        } catch {
          // Removing this phone from push must never keep a person signed in.
        }
        await (everywhere ? authLogoutAll() : authLogout());
      }
    } catch {
      // The local wipe below happens regardless.
    }
    await this.signOutLocally(null);
  }

  /** Changing server requires signing out and wipes the stored token (3a.6). */
  async changeServer(): Promise<void> {
    if (this.accessToken) await this.logout();
    this.accessToken = null;
    await this.deps.storage.clearRefreshToken();
    await this.deps.storage.clearServer();
    client.setConfig({ baseUrl: "" });
    this.set({
      phase: "no_server",
      serverUrl: null,
      serverHost: null,
      info: null,
      me: null,
      notice: null,
      connectHint: null,
    });
  }

  /** For tests and diagnostics: whether an access token is held (never its value). */
  hasAccessToken(): boolean {
    return this.accessToken !== null;
  }
}

/** Permissions the signed-in user holds for an enabled module (usability only, 3a: the server
 * enforces). ``me.permissions`` already excludes disabled modules. */
export function can(me: Me | null, permission: string): boolean {
  return Boolean(me && (me.permissions[permission]?.length ?? 0) > 0);
}
