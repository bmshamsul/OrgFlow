import type { Page } from "@playwright/test";

import { expect, expectAccessible, seedPerformance, signInOk, signOut, test } from "./fixtures";

// Performance reviews: HR opens a cycle, the employee writes the self review, the line manager
// reviews, HR releases it and the employee acknowledges. Makes no account of its own beyond
// perfhr@ (set up by scripts/e2e-web.sh) and uses employee@ and manager@.

const iso = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};
const CYCLE = "E2E Year End Review";
let person = "";

test.beforeAll(() => {
  person = seedPerformance();
});

async function rate(page: Page, competency: string, value: number) {
  await page
    .getByRole("group", { name: `${competency}: rating from 1 to 5` })
    .getByRole("radio", { name: new RegExp(`^${value} `) })
    .check();
}

// The row whose first cell is the person (the name also shows in the manager column of others).
const personRow = (page: Page) =>
  page.locator("tbody tr").filter({
    has: page.locator("td:first-child", { hasText: new RegExp(`^\\s*${person}`) }),
  });

const COMPETENCIES = [
  "Job knowledge",
  "Quality of work",
  "Teamwork",
  "Communication",
  "Initiative",
];

test.describe.serial("performance reviews", () => {
  test("HR makes a cycle, opens it and sees every person's progress", async ({ page }) => {
    test.setTimeout(120_000);
    await signInOk(page, "perfhr@example.invalid");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav.getByRole("link", { name: "My reviews" })).toHaveCount(0); // no employee record
    await nav.getByRole("link", { name: "Review cycles" }).click();
    await expect(page.getByRole("heading", { name: "Review cycles", level: 1 })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "New cycle" }).click();

    // What is missing is named; nothing is saved.
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Enter a name.")).toBeVisible();
    await page.getByLabel(/^Name/).fill(CYCLE);
    await page.getByLabel(/^Period starts/).fill(iso(-180));
    await page.getByLabel(/^Period ends/).fill(iso(30));
    await page.getByLabel(/^Self review due/).fill(iso(10));
    await page.getByLabel(/^Manager review due/).fill(iso(20));
    await expect(page.getByLabel("Competency")).toHaveCount(5);
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("The cycle was saved.")).toBeVisible();
    await expect(page.getByRole("heading", { name: CYCLE, level: 1 })).toBeVisible();

    // Opening asks first.
    await page.getByRole("button", { name: "Open cycle" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText(/A review is created for every included person/)).toBeVisible();
    await dialog.getByRole("button", { name: "Open cycle" }).click();
    await expect(page.getByText(/The cycle is open: \d+ reviews were created\./)).toBeVisible();
    await expect(personRow(page)).toContainText("Waiting for the self review");
    await expectAccessible(page);
  });

  test("the employee writes the self review, saves a draft and submits it", async ({ page }) => {
    test.setTimeout(120_000);
    await signInOk(page, "employee@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "My reviews" })
      .click();
    await expect(page.getByRole("cell", { name: CYCLE, exact: true })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: /Open review/ }).click();
    await expect(page.getByRole("button", { name: "Submit self review" })).toBeVisible();

    // A missing rating is named; nothing is sent.
    await page.getByRole("button", { name: "Submit self review" }).click();
    await expect(page.getByText("Give Job knowledge a rating from 1 to 5.")).toBeVisible();

    // A draft is saved without the checks and comes back after a reload.
    await rate(page, "Job knowledge", 4);
    await page.getByLabel("Goals for the next period").fill("Lead the spare parts project.");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Goals for the next period")).toHaveValue(
      "Lead the spare parts project.",
    );
    await expect(
      page
        .getByRole("group", { name: "Job knowledge: rating from 1 to 5" })
        .getByRole("radio", { name: /^4 / }),
    ).toBeChecked();

    for (const name of COMPETENCIES) await rate(page, name, 4);
    await page.getByLabel("Comments", { exact: true }).fill("A steady half year.");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Submit self review" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Submitted.")).toBeVisible();

    // Submitted means read-only.
    await expect(page.getByRole("button", { name: "Submit self review" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save draft" })).toHaveCount(0);
    await expect(page.getByText("A steady half year.")).toBeVisible();
    await expect(
      page.getByText("The manager's review is shared with you after HR releases the result."),
    ).toBeVisible();
    await expectAccessible(page);
  });

  test("the line manager sees the self review and writes the manager review", async ({ page }) => {
    test.setTimeout(120_000);
    await signInOk(page, "manager@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Team reviews" })
      .click();
    const row = personRow(page);
    await expect(row).toContainText("Waiting for the manager");
    await expectAccessible(page);
    await row.getByRole("link", { name: /Open review/ }).click();
    await expect(page.getByText("A steady half year.")).toBeVisible();
    await expectAccessible(page);
    for (const name of COMPETENCIES) await rate(page, name, 3);
    await page.getByRole("button", { name: "Submit manager review" }).click();
    await expect(page.getByText("Give an overall rating from 1 to 5.")).toBeVisible();
    await page
      .getByRole("group", { name: "Overall rating: rating from 1 to 5" })
      .getByRole("radio", { name: /^4 / })
      .check();
    await page.getByLabel("Comments", { exact: true }).fill("Reliable and improving.");
    await page.getByRole("button", { name: "Submit manager review" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Submitted.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit manager review" })).toHaveCount(0);
  });

  test("HR releases the review and the employee acknowledges it", async ({ page }) => {
    test.setTimeout(120_000);
    await signInOk(page, "perfhr@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Review cycles" })
      .click();
    await page.getByRole("link", { name: CYCLE }).click();
    const row = personRow(page);
    await expect(row).toContainText("Complete, waiting for release");
    await row.getByRole("link", { name: /Open review/ }).click();
    // HR reads what was written; it cannot write a step.
    await expect(page.getByText("Reliable and improving.")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Submit/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Release to the employee" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Release to the employee" }).click();
    await expect(page.getByText("The review was released.")).toBeVisible();
    await signOut(page);

    await signInOk(page, "employee@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "My reviews" })
      .click();
    await page.getByRole("link", { name: /Open review/ }).click();
    await expect(page.getByText("Reliable and improving.")).toBeVisible();
    await page.getByRole("button", { name: "Submit acknowledgement" }).click();
    await expect(page.getByText("Say whether you agree.")).toBeVisible();
    await page.getByRole("radio", { name: "I agree with this review" }).check();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Submit acknowledgement" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Submitted.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit acknowledgement" })).toHaveCount(0);
    await expect(page.getByText("Acknowledged").first()).toBeVisible();
  });
});
