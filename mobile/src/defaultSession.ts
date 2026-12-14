import { purgeFileCache } from "./files";
import { SessionManager } from "./session";

/** The app's session manager. Debug builds may connect to a developer machine over plain HTTP
 * (emulator only); release builds never can (3a.6). Tests replace this module. */
export function createSessionManager(): SessionManager {
  return new SessionManager({ allowInsecureLocalhost: __DEV__, purgeCache: purgeFileCache });
}
