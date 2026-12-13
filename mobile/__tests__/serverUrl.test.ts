import { describe, expect, it } from "@jest/globals";

import { normalizeServerUrl, serverFromInvite } from "../src/serverUrl";

describe("normalizeServerUrl (security-architecture.md 3a.6)", () => {
  it.each([
    ["orgflow.example.org", "https://orgflow.example.org"],
    ["https://OrgFlow.Example.org/", "https://orgflow.example.org"],
    ["  https://orgflow.example.org:8443  ", "https://orgflow.example.org:8443"],
    ["https://[2001:db8::1]", "https://[2001:db8::1]"],
  ])("accepts %s", (input, url) => {
    expect(normalizeServerUrl(input)).toMatchObject({ ok: true, url });
  });

  it.each([
    ["", "empty"],
    ["http://orgflow.example.org", "insecure"],
    ["http://localhost:8000", "insecure"],
    ["https://user:pass@orgflow.example.org", "credentials"],
    ["https://admin@orgflow.example.org", "credentials"],
    ["https://orgflow.example.org/api", "path"],
    ["https://orgflow.example.org/?token=x", "path"],
    ["https://orgflow.example.org/#x", "path"],
    ["ftp://orgflow.example.org", "invalid"],
    ["javascript:alert(1)", "invalid"],
    ["https://bad_host!", "invalid"],
    ["https://orgflow.example.org:99999", "invalid"],
    ["https://-bad.example.org", "invalid"],
  ])("rejects %s (%s)", (input, problem) => {
    expect(normalizeServerUrl(input)).toEqual({ ok: false, problem });
  });

  it("allows plain HTTP to a developer machine only when asked (debug builds)", () => {
    const dev = { allowInsecureLocalhost: true };
    expect(normalizeServerUrl("http://10.0.2.2:8000", dev)).toMatchObject({
      ok: true,
      url: "http://10.0.2.2:8000",
    });
    expect(normalizeServerUrl("http://localhost:8000", dev)).toMatchObject({ ok: true });
    expect(normalizeServerUrl("http://orgflow.example.org", dev)).toEqual({
      ok: false,
      problem: "insecure",
    });
  });

  it("takes only the server from an invite link and never more", () => {
    expect(serverFromInvite("https://orgflow.example.org")).toBe("https://orgflow.example.org");
    expect(serverFromInvite(undefined)).toBe("");
    expect(serverFromInvite(["a"])).toBe("");
    expect(serverFromInvite("x".repeat(500))).toHaveLength(300);
  });
});
