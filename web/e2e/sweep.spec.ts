import { type Page } from "@playwright/test";

import { enableAllModules, expect, signInOk, test, watch } from "./fixtures";

// Visual sweep (polish round): a screenshot of every page of the main navigation for a line manager
// and the Administrator, at 1366 and 375 px wide, in the light and the dark colour scheme.
// Skipped unless E2E_SCREENSHOTS names a directory:
//   E2E_SCREENSHOTS=/tmp/sweep E2E_WEB_PORT=4273 bash scripts/e2e-web.sh e2e/sweep.spec.ts
const out = process.env.E2E_SCREENSHOTS;
const ROLES = ["role-linemanager", "role-admin"] as const;
const SIZES = [
  { name: "desktop", width: 1366, height: 900 },
  { name: "phone", width: 375, height: 812 },
] as const;
const SCHEMES = ["light", "dark"] as const;

test.beforeAll(() => {
  if (out) enableAllModules();
});

async function settle(page: Page): Promise<void> {
  await expect(page.locator("#main")).toBeVisible();
  await expect(page.locator("#main .skeleton, #main .skeleton-row")).toHaveCount(0, {
    timeout: 20_000,
  });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(200);
}

for (const role of ROLES) {
  for (const size of SIZES) {
    for (const scheme of SCHEMES) {
      test(`sweep ${role} ${size.name} ${scheme}`, async ({ browser, problems }) => {
        test.skip(!out, "set E2E_SCREENSHOTS to a directory to capture screenshots");
        test.setTimeout(600_000);
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          colorScheme: scheme,
        });
        const page = await context.newPage();
        page.setDefaultTimeout(15_000);
        watch(page, problems);
        await signInOk(page, `${role}@example.invalid`);
        await settle(page);
        if (size.width < 960) await page.getByRole("button", { name: "Open menu" }).click();
        const hrefs = await page
          .locator('nav[aria-label="Main navigation"] a')
          .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
        let n = 0;
        for (const href of hrefs.filter((h) => h.startsWith("/"))) {
          n += 1;
          await page.goto(href);
          await settle(page);
          const slug = href === "/" ? "home" : href.slice(1).replace(/\//g, "-");
          await page.screenshot({
            path: `${out}/${role}-${size.name}-${scheme}/${String(n).padStart(2, "0")}-${slug}.png`,
            fullPage: true,
          });
        }
        await context.close();
      });
    }
  }
}
