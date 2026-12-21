/** The build slot for push credentials (app.config.ts): nothing changes without them, and a wrong
 * value stops the build instead of producing an app that looks configured. */
import { describe, expect, it } from "@jest/globals";
import type { ExpoConfig } from "expo/config";

import { defaultServerFrom, withCredentials } from "../app.config";

const BASE: ExpoConfig = {
  name: "OrgFlow",
  slug: "orgflow",
  android: { package: "dev.orgflow.mobile" },
};
const PROJECT = "4b8c1f64-9a3e-4d7a-8b1e-2c5d6e7f8a9b";
const ROOT = "/repo/mobile";
const never = () => false;

describe("withCredentials", () => {
  it("adds nothing without credentials, so the build is the build without push", () => {
    const config = withCredentials(BASE, {}, ROOT, never);
    expect(config.android).toEqual({ package: "dev.orgflow.mobile" });
    expect(config.extra).toEqual({ pushConfigured: false });
  });

  it("uses the project ID from the environment", () => {
    const config = withCredentials(BASE, { ORGFLOW_EAS_PROJECT_ID: PROJECT }, ROOT, never);
    expect(config.extra).toEqual({ eas: { projectId: PROJECT }, pushConfigured: false });
  });

  it("uses credentials/google-services.json when it exists", () => {
    const config = withCredentials(
      BASE,
      { ORGFLOW_EAS_PROJECT_ID: PROJECT },
      ROOT,
      (file) => file === "/repo/mobile/credentials/google-services.json",
    );
    expect(config.android?.googleServicesFile).toBe("./credentials/google-services.json");
    expect(config.extra?.pushConfigured).toBe(true);
  });

  it("uses the path named by ORGFLOW_GOOGLE_SERVICES_JSON", () => {
    const config = withCredentials(
      BASE,
      { ORGFLOW_EAS_PROJECT_ID: PROJECT, ORGFLOW_GOOGLE_SERVICES_JSON: "/secure/gs.json" },
      ROOT,
      (file) => file === "/secure/gs.json",
    );
    expect(config.android?.googleServicesFile).toBe("/secure/gs.json");
    expect(config.android?.package).toBe("dev.orgflow.mobile");
  });

  it("is configured with the Firebase file alone: the Expo project is optional", () => {
    const config = withCredentials(BASE, {}, ROOT, () => true);
    expect(config.extra?.pushConfigured).toBe(true);
    expect(config.extra?.eas).toBeUndefined();
  });

  it("is not configured with the Expo project alone", () => {
    const config = withCredentials(BASE, { ORGFLOW_EAS_PROJECT_ID: PROJECT }, ROOT, never);
    expect(config.extra?.pushConfigured).toBe(false);
  });

  it("stops the build when a named file is missing", () => {
    expect(() =>
      withCredentials(BASE, { ORGFLOW_GOOGLE_SERVICES_JSON: "nope.json" }, ROOT, never),
    ).toThrow(/does not exist/);
  });

  it("stops the build when the project ID is not a UUID, without printing it", () => {
    expect(() =>
      withCredentials(BASE, { ORGFLOW_EAS_PROJECT_ID: "secret-looking" }, ROOT, never),
    ).toThrow(/must be the project ID/);
    try {
      withCredentials(BASE, { ORGFLOW_EAS_PROJECT_ID: "secret-looking" }, ROOT, never);
    } catch (error) {
      expect(String(error)).not.toContain("secret-looking");
    }
  });
});

describe("ORGFLOW_DEFAULT_SERVER", () => {
  it("adds nothing without the variable, so the build is unchanged", () => {
    expect(withCredentials(BASE, {}, ROOT, never).extra).toEqual({ pushConfigured: false });
    expect(withCredentials(BASE, { ORGFLOW_DEFAULT_SERVER: "  " }, ROOT, never).extra).toEqual({
      pushConfigured: false,
    });
  });

  it("puts the normalized https address in extra.defaultServer", () => {
    const config = withCredentials(
      BASE,
      { ORGFLOW_DEFAULT_SERVER: " HTTPS://OrgFlow.Example.org:8443/ " },
      ROOT,
      never,
    );
    expect(config.extra?.defaultServer).toBe("https://orgflow.example.org:8443");
    expect(config.extra?.pushConfigured).toBe(false);
  });

  it("accepts a bare host as https", () => {
    expect(defaultServerFrom({ ORGFLOW_DEFAULT_SERVER: "orgflow.example.org" })).toBe(
      "https://orgflow.example.org",
    );
  });

  it.each([
    ["http://orgflow.example.org", /insecure/],
    ["http://localhost:8000", /insecure/],
    ["https://user:pw@orgflow.example.org", /credentials/],
    ["https://orgflow.example.org/app", /path/],
    ["https://bad host", /invalid/],
  ])("stops the build for %s", (value, problem) => {
    expect(() => withCredentials(BASE, { ORGFLOW_DEFAULT_SERVER: value }, ROOT, never)).toThrow(
      problem,
    );
  });
});
