/** Build-time configuration. ``app.json`` holds the fixed settings; this file adds the values that
 * belong to one installation's build and are not committed (docs/operations/push-notifications.md):
 *
 * - ``ORGFLOW_GOOGLE_SERVICES_JSON`` -> ``android.googleServicesFile``: the Firebase file of the
 *   Android app (not a secret key, but not committed either). Without the variable the file
 *   ``credentials/google-services.json`` is used when it exists. With it the phone gets a native
 *   FCM token and the server sends through Firebase directly (DR-07).
 * - ``ORGFLOW_EAS_PROJECT_ID`` -> ``extra.eas.projectId``: optional, only for installations whose
 *   server uses the Expo push service instead of FCM.
 *
 * - ``ORGFLOW_DEFAULT_SERVER`` -> ``extra.defaultServer``: optional built-in server address for\n *   test builds (https only, same rules as the server screen). On first start the app checks it\n *   and goes straight to sign-in. A wrong value stops the build. Without it nothing changes.\n *\n * Without the Firebase file the build is exactly the build without push: nothing is added, the app
 * starts and works, and Me > Notifications says push is not set up in this build.
 */
import { existsSync } from "node:fs";
import path from "node:path";

import type { ExpoConfig } from "expo/config";

// The ".ts" is needed: Expo compiles this file to plain JavaScript and Node then loads the import.
import { normalizeServerUrl } from "./src/serverUrl.ts";

export const DEFAULT_GOOGLE_SERVICES = path.join("credentials", "google-services.json");

type Env = Record<string, string | undefined>;

/** The built-in server address of the build, normalized, or null when none was named. Only https
 * is accepted (no local-development exception); anything else stops the build. */
export function defaultServerFrom(env: Env): string | null {
  const named = (env.ORGFLOW_DEFAULT_SERVER ?? "").trim();
  if (!named) return null;
  const result = normalizeServerUrl(named);
  if (!result.ok) {
    throw new Error(
      `ORGFLOW_DEFAULT_SERVER is not a usable server address (${result.problem}). ` +
        "Use https://host or https://host:port, with no path, user name or http.",
    );
  }
  return result.url;
}

/** The base configuration with the build's credentials applied. ``exists`` is replaceable for
 * tests. A path that was named but does not exist stops the build with a clear message instead of
 * producing an app that looks configured and is not. */
export function withCredentials(
  base: ExpoConfig,
  env: Env,
  root: string,
  exists: (file: string) => boolean = existsSync,
): ExpoConfig {
  const projectId = (env.ORGFLOW_EAS_PROJECT_ID ?? "").trim();
  const named = (env.ORGFLOW_GOOGLE_SERVICES_JSON ?? "").trim();
  let googleServices: string | null = null;
  if (named) {
    const resolved = path.resolve(root, named);
    if (!exists(resolved)) {
      throw new Error(
        "ORGFLOW_GOOGLE_SERVICES_JSON names a file that does not exist. " +
          "See docs/operations/push-notifications.md.",
      );
    }
    googleServices = resolved;
  } else if (exists(path.join(root, DEFAULT_GOOGLE_SERVICES))) {
    googleServices = `./${DEFAULT_GOOGLE_SERVICES.replace(/\\/g, "/")}`;
  }
  if (projectId && !/^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/.test(projectId)) {
    throw new Error("ORGFLOW_EAS_PROJECT_ID must be the project ID shown on expo.dev (a UUID).");
  }
  const extra = { ...(base.extra ?? {}) };
  if (projectId) extra.eas = { ...(extra.eas as object | undefined), projectId };
  // Push can work with the Firebase file alone (native FCM token). The app reads this flag; it
  // never reads the files.
  extra.pushConfigured = Boolean(googleServices);
  const defaultServer = defaultServerFrom(env);
  if (defaultServer) extra.defaultServer = defaultServer;
  return {
    ...base,
    extra,
    android: {
      ...base.android,
      ...(googleServices ? { googleServicesFile: googleServices } : {}),
    },
  };
}

export default ({ config }: { config: ExpoConfig }): ExpoConfig =>
  withCredentials(config, process.env, __dirname);
