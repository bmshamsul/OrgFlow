/** App identity sent to the server (api-standards.md 1, security-architecture.md 3a.7). */
export const APP_VERSION = "0.1.0";
export const APP_PLATFORM = "android";
/** API majors this app can talk to. A server lacking all of them is too old for this app. */
export const SUPPORTED_API_VERSIONS: readonly string[] = ["v1"];

/** True when version ``a`` is lower than ``b`` (both ``major.minor.patch``; bad input counts as 0). */
export function isVersionBelow(a: string, b: string): boolean {
  const parse = (v: string) => v.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i += 1) {
    const left = x[i] ?? 0;
    const right = y[i] ?? 0;
    if (left !== right) return left < right;
  }
  return false;
}
