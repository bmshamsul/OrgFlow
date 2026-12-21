import Constants from "expo-constants";

import { purgeFileCache } from "./files";
import { unregisterDevice } from "./push/push";
import { SessionManager } from "./session";

/** The server address built into this build (``extra.defaultServer``, set by app.config.ts from
 * ORGFLOW_DEFAULT_SERVER), or null. The build already validated it; a value that is not a string
 * is ignored. */
export function builtInServer(): string | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as { defaultServer?: unknown };
  return typeof extra.defaultServer === "string" && extra.defaultServer
    ? extra.defaultServer
    : null;
}

/** The app's session manager. Debug builds may connect to a developer machine over plain HTTP
 * (emulator only); release builds never can (3a.6). Signing out first removes this phone from push
 * notifications. Tests replace this module. */
export function createSessionManager(): SessionManager {
  return new SessionManager({
    allowInsecureLocalhost: __DEV__,
    purgeCache: purgeFileCache,
    beforeSignOut: unregisterDevice,
    defaultServer: builtInServer(),
  });
}
