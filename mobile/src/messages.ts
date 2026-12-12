import { t, type MessageKey } from "./strings";

/** A sign-in or form error code from the API, as a sentence for the user. */
export function messageForCode(code: string, retryAfter?: number): string {
  switch (code) {
    case "INVALID_CREDENTIALS":
      return t("invalidCredentials");
    case "RATE_LIMITED":
      return t("rateLimited", { seconds: retryAfter ?? 30 });
    case "UNREACHABLE":
      return t("unreachableNotice");
    default:
      return t("signInFailed");
  }
}

const PROBLEMS: Record<string, MessageKey> = {
  empty: "url.empty",
  invalid: "url.invalid",
  insecure: "url.insecure",
  credentials: "url.credentials",
  path: "url.path",
  unreachable: "discovery.unreachable",
  not_orgflow: "discovery.not_orgflow",
  insecure_redirect: "discovery.insecure_redirect",
};

/** A server-address or discovery problem, as a sentence for the user. */
export function problemMessage(problem: string): string {
  return t(PROBLEMS[problem] ?? "url.invalid");
}
