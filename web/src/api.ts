/**
 * Transport for the generated API client (security-architecture.md 3a.1): same-origin session
 * cookie (HttpOnly, never readable by scripts), ``X-CSRFToken`` on every unsafe request, nothing in
 * localStorage or sessionStorage. A CSRF failure fetches a fresh token and retries once.
 */
import { client } from "@orgflow/api-client";

import { hasMessage, t } from "./strings";

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const AUTH_PATHS = /\/api\/v1\/(auth\/(login|csrf|two-step\/verify)|me)$/;

export type FieldError = { field: string | null; code: string; message: string };

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: FieldError[] = [],
    readonly retryAfter?: number,
  ) {
    super(message);
  }

  /** A sentence for the user (error codes are the contract, messages are for people). */
  get text(): string {
    if (this.code === "RATE_LIMITED" && this.retryAfter)
      return t("rateLimited", { seconds: this.retryAfter });
    // A validation error whose detail names no field (NO_CURRENCY, NO_EMPLOYEE) has no input to
    // show it next to, so the sentence for that detail is the message.
    if (this.code === "VALIDATION_ERROR") {
      const general = this.details.find((detail) => !detail.field);
      if (general?.message) return general.message;
    }
    // One code, two causes (a sensitive level; an account with no email set up): the server's
    // sentence says which.
    if (this.code === "OWNER_REQUIRED" && this.message) return this.message;
    const key = `error.${this.code}`;
    return hasMessage(key) ? t(key) : this.message || t("error.UNKNOWN");
  }

  fieldErrors(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const detail of this.details) if (detail.field) result[detail.field] = detail.message;
    return result;
  }
}

type Listener = (event: { status: number; code: string }) => void;
let listener: Listener = () => undefined;

/** The session layer registers here to react to 401, 426 and 503 from any call. */
export function onApiEvent(handler: Listener): void {
  listener = handler;
}

let csrfToken: string | null = null;

/** Test hook: forget the cached token. */
export function resetCsrfToken(): void {
  csrfToken = null;
}

async function freshCsrfToken(): Promise<string> {
  const response = await fetch(`${window.location.origin}/api/v1/auth/csrf`, {
    credentials: "same-origin",
  });
  const body = (await response.json()) as { csrf_token?: string };
  csrfToken = body.csrf_token ?? "";
  return csrfToken;
}

// The CSRF cookie is HttpOnly: the token only comes from GET auth/csrf and is kept in memory.
async function csrf(): Promise<string> {
  return csrfToken ?? (await freshCsrfToken());
}

async function errorCode(response: Response): Promise<string> {
  try {
    const body = (await response.clone().json()) as { error?: { code?: string } };
    return body.error?.code ?? "";
  } catch {
    return "";
  }
}

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const original = input instanceof Request ? input : new Request(input, init);
  const send = async (token: string | null) => {
    const headers = new Headers(original.headers);
    if (token) headers.set("X-CSRFToken", token);
    return fetch(new Request(original.clone(), { headers, credentials: "same-origin" }));
  };
  const unsafe = UNSAFE.has(original.method.toUpperCase());
  let response = await send(unsafe ? await csrf() : null);
  if (unsafe && response.status === 403 && (await errorCode(response)) === "CSRF_FAILED") {
    response = await send(await freshCsrfToken());
  }
  // Signing in or out rotates the CSRF secret: forget the token so the next call asks for a new one.
  if (unsafe && response.ok && /\/api\/v1\/auth\//.test(new URL(original.url).pathname)) {
    csrfToken = null;
  }
  if (response.status === 426 || response.status === 503) {
    listener({ status: response.status, code: await errorCode(response) });
  } else if (response.status === 401 && !AUTH_PATHS.test(new URL(original.url).pathname)) {
    listener({ status: 401, code: await errorCode(response) });
  }
  return response;
}

export function configureApi(): void {
  client.setConfig({ baseUrl: window.location.origin, fetch: apiFetch });
}

type Result<T> = { data?: T; error?: unknown; response?: Response };

/** Data of a generated-client result, or an ``ApiError``. */
export function unwrap<T>(result: Result<T>): T {
  const response = result.response;
  if (response && response.ok) return result.data as T;
  if (!response) throw new ApiError(0, "NETWORK", t("error.NETWORK"));
  const body = (result.error ?? {}) as {
    error?: { code?: string; message?: string; details?: FieldError[] };
  };
  const retryAfter = Number(response.headers.get("Retry-After") ?? "") || undefined;
  throw new ApiError(
    response.status,
    body.error?.code ?? `HTTP_${response.status}`,
    body.error?.message ?? "",
    body.error?.details ?? [],
    retryAfter,
  );
}

/** Wraps a generated-client call so a network failure also becomes an ``ApiError``. */
export async function call<T>(promise: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await promise;
  } catch {
    throw new ApiError(0, "NETWORK", t("error.NETWORK"));
  }
  return unwrap(result);
}
