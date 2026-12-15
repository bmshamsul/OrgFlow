/** The few Node.js names ``app.config.ts`` uses. Expo evaluates that file in Node at build time; the
 * app itself never runs on Node and the mobile package does not depend on @types/node. */
declare module "node:fs" {
  export function existsSync(path: string): boolean;
}
declare module "node:path" {
  const path: {
    join(...parts: string[]): string;
    resolve(...parts: string[]): string;
  };
  export default path;
}
declare const __dirname: string;
declare const process: { env: Record<string, string | undefined> };
