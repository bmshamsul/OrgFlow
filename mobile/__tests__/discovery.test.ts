import { describe, expect, it, jest } from "@jest/globals";

import { discover } from "../src/discovery";
import { SYSTEM_INFO } from "../test-support/fakeServer";

function reply(
  body: unknown,
  { status = 200, url = "https://orgflow.example.org/api/v1/system/info" } = {},
) {
  return jest.fn(async () => {
    const response = new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
    });
    Object.defineProperty(response, "url", { value: url });
    return response;
  }) as unknown as typeof fetch;
}

const BASE = "https://orgflow.example.org";

describe("discover (3a.6, 3a.7)", () => {
  it("accepts an OrgFlow server", async () => {
    expect(await discover(BASE, reply(SYSTEM_INFO))).toEqual({ kind: "ok", info: SYSTEM_INFO });
  });

  it("rejects a server that is not OrgFlow", async () => {
    expect(await discover(BASE, reply({ product: "Other" }))).toEqual({ kind: "not_orgflow" });
    expect(await discover(BASE, reply("<html>", { status: 200 }))).toEqual({ kind: "not_orgflow" });
    expect(await discover(BASE, reply(SYSTEM_INFO, { status: 404 }))).toEqual({
      kind: "not_orgflow",
    });
  });

  it("treats an invalid certificate (platform TLS failure) as unreachable, with no bypass", async () => {
    const tlsFailure = jest.fn(async () => {
      throw new TypeError("Network request failed: certificate not trusted");
    }) as unknown as typeof fetch;
    expect(await discover(BASE, tlsFailure)).toEqual({ kind: "unreachable" });
  });

  it("refuses redirects to another host or to http", async () => {
    expect(
      await discover(
        BASE,
        reply(SYSTEM_INFO, { url: "http://orgflow.example.org/api/v1/system/info" }),
      ),
    ).toEqual({
      kind: "insecure_redirect",
    });
    expect(
      await discover(BASE, reply(SYSTEM_INFO, { url: "https://evil.example/api/v1/system/info" })),
    ).toEqual({
      kind: "insecure_redirect",
    });
  });

  it("never follows a redirect, even when the platform leaves response.url empty (A-10)", async () => {
    const seen: RequestInit[] = [];
    const refused = jest.fn(async (_input: unknown, init?: RequestInit) => {
      seen.push(init ?? {});
      throw new TypeError("Network request failed: redirect mode is set to error");
    }) as unknown as typeof fetch;
    expect(await discover(BASE, refused)).toEqual({ kind: "insecure_redirect" });
    expect(seen[0]?.redirect).toBe("error");
    const emptyUrl = reply(SYSTEM_INFO, { url: "" });
    expect(await discover(BASE, emptyUrl)).toEqual({ kind: "ok", info: SYSTEM_INFO });
    expect(await discover(BASE, reply(SYSTEM_INFO, { status: 302, url: "" }))).toEqual({
      kind: "insecure_redirect",
    });
  });

  it("reports update required and server too old", async () => {
    expect(
      await discover(BASE, reply({ ...SYSTEM_INFO, minimum_app_version: "9.0.0" })),
    ).toMatchObject({
      kind: "update_required",
    });
    expect(
      await discover(BASE, reply({ ...SYSTEM_INFO, supported_api_versions: ["v0"] })),
    ).toMatchObject({
      kind: "server_too_old",
    });
  });

  it("sends no cookies", async () => {
    const fetchSpy = reply(SYSTEM_INFO);
    await discover(BASE, fetchSpy);
    const init = (fetchSpy as unknown as jest.Mock).mock.calls[0]?.[1] as RequestInit;
    expect(init.credentials).toBe("omit");
  });
});
