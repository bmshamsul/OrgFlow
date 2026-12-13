/**
 * Server address validation (security-architecture.md 3a.6): normalized to ``https://host[:port]``;
 * ``http``, user info, paths, queries and fragments are rejected. React Native's ``URL`` is
 * incomplete, so the address is parsed here.
 */

export type UrlProblem = "empty" | "invalid" | "insecure" | "credentials" | "path";
export type UrlResult =
  { ok: true; url: string; host: string } | { ok: false; problem: UrlProblem };

/** Debug builds may use plain HTTP to a developer machine (emulator host or adb reverse) only. */
const LOCAL_DEV_HOSTS = new Set(["localhost", "127.0.0.1", "10.0.2.2"]);
const ADDRESS = /^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/?#]*)(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i;
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

function validHost(host: string): boolean {
  if (/^\[[0-9a-f:.]+\]$/.test(host)) return true; // IPv6 literal
  if (host.length > 253) return false;
  return host.split(".").every((label) => LABEL.test(label));
}

export function normalizeServerUrl(
  input: string,
  options: { allowInsecureLocalhost?: boolean } = {},
): UrlResult {
  const text = input.trim();
  if (!text) return { ok: false, problem: "empty" };
  const match = ADDRESS.exec(text);
  if (!match) return { ok: false, problem: "invalid" };
  const scheme = (match[1] ?? "https").toLowerCase();
  const authority = match[2] ?? "";
  const path = match[3] ?? "";
  if (authority.includes("@")) return { ok: false, problem: "credentials" };
  if ((path && path !== "/") || match[4] || match[5]) return { ok: false, problem: "path" };
  const hostPort = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(authority);
  if (!hostPort) return { ok: false, problem: "invalid" };
  const host = (hostPort[1] ?? "").toLowerCase();
  const port = hostPort[2];
  if (!validHost(host)) return { ok: false, problem: "invalid" };
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
    return { ok: false, problem: "invalid" };
  }
  if (scheme !== "https") {
    const localDev =
      scheme === "http" && options.allowInsecureLocalhost && LOCAL_DEV_HOSTS.has(host);
    if (!localDev) return { ok: false, problem: scheme === "http" ? "insecure" : "invalid" };
  }
  const hostWithPort = port ? `${host}:${Number(port)}` : host;
  return { ok: true, url: `${scheme}://${hostWithPort}`, host: hostWithPort };
}

/** The server address from an invite link ``orgflow://connect?server=...``; it only pre-fills. */
export function serverFromInvite(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 300) : "";
}
