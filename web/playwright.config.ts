import { defineConfig } from "@playwright/test";

// Journeys need a seeded backend: run them through `make e2e-web` (scripts/e2e-web.sh), which
// creates a throwaway database, starts the API and exports ORGFLOW_API_URL for the preview proxy.
export default defineConfig({
  testDir: "./e2e",
  // The cross-client steps only make sense with the Android flows (scripts/e2e-cross.sh).
  testIgnore: process.env.E2E_CROSS ? [] : /cross\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    browserName:
      (process.env.E2E_BROWSER as "chromium" | "firefox" | "webkit" | undefined) ?? "chromium",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "pnpm build && pnpm preview",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
