/**
 * Server discovery through ``GET /api/v1/system/info`` (security-architecture.md 3a.6, 3a.7).
 * Certificates are validated by the platform; an invalid certificate makes the request fail, which
 * is reported as unreachable (there is no bypass and no pinning).
 */
import type { SystemInfo } from "@orgflow/api-client";

import { APP_VERSION, SUPPORTED_API_VERSIONS, isVersionBelow } from "./version";

export type Discovery =
  | { kind: "ok"; info: SystemInfo }
  | { kind: "update_required"; info: SystemInfo }
  | { kind: "server_too_old"; info: SystemInfo }
  | { kind: "unreachable" }
  | { kind: "not_orgflow" }
  | { kind: "insecure_redirect" };

function isSystemInfo(value: unknown): value is SystemInfo {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    v.product === "OrgFlow" &&
    typeof v.server_version === "string" &&
    typeof v.minimum_app_version === "string" &&
    Array.isArray(v.supported_api_versions) &&
    Array.isArray(v.auth_methods)
  );
}

export function compatibility(info: SystemInfo): Discovery {
  if (!info.supported_api_versions.some((v) => SUPPORTED_API_VERSIONS.includes(v))) {
    return { kind: "server_too_old", info };
  }
  if (isVersionBelow(APP_VERSION, info.minimum_app_version))
    return { kind: "update_required", info };
  return { kind: "ok", info };
}

export async function discover(
  baseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Discovery> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/api/v1/system/info`, {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "omit",
      // Discovery never follows a redirect: some fetch implementations leave response.url empty,
      // and the check below would then be skipped (review finding A-10).
      redirect: "error",
    });
  } catch (error) {
    // A refused redirect surfaces as a network error; report it as such only if we can tell.
    return String(error).toLowerCase().includes("redirect")
      ? { kind: "insecure_redirect" }
      : { kind: "unreachable" };
  }
  if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    return { kind: "insecure_redirect" };
  }
  // A redirect elsewhere (another host, or http) is refused (3a.6).
  if (response.url && !response.url.startsWith(`${baseUrl}/`)) return { kind: "insecure_redirect" };
  if (response.status !== 200) return { kind: "not_orgflow" };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { kind: "not_orgflow" };
  }
  return isSystemInfo(body) ? compatibility(body) : { kind: "not_orgflow" };
}
