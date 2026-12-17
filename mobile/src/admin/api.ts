/** Calls for the administration screens: turns the generated client's result into one shape with
 * the API error code, per-field messages and a sentence for the user. */
import { useCallback, useEffect, useEffectEvent, useState } from "react";

import { t, type MessageKey } from "../strings";

export type FieldError = { field: string | null; code: string; message: string };

export type Outcome<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; message: string; details: FieldError[] };

type ClientResult<T> = { data?: T; error?: unknown; response?: Response };

/** Runs a generated-client call. Never throws: a network failure is `{ code: "NETWORK" }`. */
export async function call<T>(request: Promise<ClientResult<T>>): Promise<Outcome<T>> {
  let result: ClientResult<T>;
  try {
    result = await request;
  } catch {
    return { ok: false, status: 0, code: "NETWORK", message: "", details: [] };
  }
  const response = result.response;
  if (response?.ok) return { ok: true, data: result.data as T };
  const body = (result.error ?? {}) as {
    error?: { code?: string; message?: string; details?: FieldError[] };
  };
  return {
    ok: false,
    status: response?.status ?? 0,
    code: body.error?.code ?? (response ? `HTTP_${response.status}` : "NETWORK"),
    message: body.error?.message ?? "",
    details: body.error?.details ?? [],
  };
}

const KNOWN: Record<string, MessageKey> = {
  PERMISSION_DENIED: "error.PERMISSION_DENIED",
  NOT_FOUND: "error.NOT_FOUND",
  CONFLICT: "error.CONFLICT",
  STATE_INVALID: "error.STATE_INVALID",
  DEPENDENCY_VIOLATION: "error.DEPENDENCY_VIOLATION",
  MODULE_DISABLED: "error.MODULE_DISABLED",
  FEATURE_DISABLED: "error.FEATURE_DISABLED",
  RATE_LIMITED: "error.RATE_LIMITED",
  NETWORK: "error.NETWORK",
  FORBIDDEN: "error.PERMISSION_DENIED",
};

/** A sentence for a failed call. The server's own message is kept when it has one, because it names
 * the actual problem ("The department has active employees."). */
export function errorText(failure: Extract<Outcome<unknown>, { ok: false }>): string {
  if (failure.code === "VALIDATION_ERROR") {
    // A detail that names no field has no input to show it next to (NO_CURRENCY, NO_EMPLOYEE).
    const general = failure.details.find((detail) => !detail.field && detail.message);
    return general ? general.message : t("error.VALIDATION_ERROR");
  }
  if (failure.message && failure.code !== "NETWORK") return failure.message;
  const key = KNOWN[failure.code];
  return key ? t(key) : t("error.UNKNOWN");
}

/** Field name to message, from the details of a failed call. */
export function fieldErrors(failure: Outcome<unknown> | null): Record<string, string> {
  const found: Record<string, string> = {};
  if (failure && !failure.ok)
    for (const detail of failure.details) if (detail.field) found[detail.field] = detail.message;
  return found;
}

/** The first of ``steps`` (field lists in order) that holds a field the server complained about. */
export function stepOfError(
  failure: Outcome<unknown>,
  steps: Record<number, string[]>,
): number | null {
  const fields = Object.keys(fieldErrors(failure));
  const hit = Object.keys(steps)
    .map(Number)
    .sort((a, b) => a - b)
    .find((step) => fields.some((f) => steps[step]?.includes(f)));
  return hit ?? null;
}

export type Loaded<T> = {
  data: T | null;
  loading: boolean;
  failed: boolean;
  reload: () => void;
};

/** Loads on mount and when ``key`` changes (not when the function identity changes). Failure keeps
 * the previous data. ``enabled`` false skips loading. */
export function useLoad<T>(
  load: () => Promise<Outcome<T>>,
  key: string,
  enabled = true,
): Loaded<T> {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<{ token: string | null; data: T | null; failed: boolean }>({
    token: null,
    data: null,
    failed: false,
  });
  const token = `${key}#${nonce}`;
  const run = useEffectEvent(load);
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    void run().then((outcome) => {
      if (!active) return;
      setState((s) => ({
        token,
        data: outcome.ok ? outcome.data : s.data,
        failed: !outcome.ok,
      }));
    });
    return () => {
      active = false;
    };
  }, [token, enabled]);
  return {
    data: state.data,
    loading: enabled && state.token !== token,
    failed: state.failed,
    reload: useCallback(() => setNonce((n) => n + 1), []),
  };
}
