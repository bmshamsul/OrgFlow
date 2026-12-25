import { spawn, type ChildProcess } from "node:child_process";

import { expect, expectAccessible, seedRecruitment, signInOk, signOut, test } from "./fixtures";

// Recruitment (PO decision 2026-12-25): the careers website add-on and the hiring journey. Runs after
// the other journeys; it makes its own accounts (recruiter@, interviewer@) and its own opening.

const APPLICANT = "Nadia Applicant";
const EMAIL = "nadia.applicant@example.invalid";
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n",
);

const SAMPLE_PORT = process.env.E2E_SAMPLE_PORT ?? "4291";
const SITE = `http://localhost:${SAMPLE_PORT}`;
let sample: ChildProcess | null = null;

test.beforeAll(() => {
  seedRecruitment();
});

// Only the sample website this file started is stopped (never by name).
test.afterAll(() => {
  sample?.kill();
});

test.describe.serial("recruitment", () => {
  test("HR allows a website, an applicant applies through the add-on on that website", async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    // HR switches the add-on on for the sample website and copies the snippet's key.
    await signInOk(page, "recruiter@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Careers website add-on" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Careers website add-on", level: 1 }),
    ).toBeVisible();
    await expectAccessible(page);
    await page
      .getByRole("switch", { name: "Show the careers add-on on the websites below" })
      .check();
    // A wildcard is refused with a message; nothing is saved.
    await page.getByLabel("Website address").fill("*.example.com");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/Use a website address such as/)).toBeVisible();
    await page.getByLabel("Website address").fill(SITE);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("The add-on settings were saved.")).toBeVisible();
    const code = await page.getByLabel("Script code").inputValue();
    const key = /data-key="([^"]+)"/.exec(code)?.[1] ?? "";
    const server = /src="(https?:\/\/[^/]+)\/api\/v1\/careers\/addon\.js"/.exec(code)?.[1] ?? "";
    expect(key.length).toBeGreaterThan(20);
    expect(server).toContain("http");
    await signOut(page);

    sample = spawn("python3", ["../scripts/careers-addon-sample/serve.py", "--port", SAMPLE_PORT], {
      stdio: "ignore",
    });
    await expect
      .poll(async () => (await fetch(SITE).catch(() => null))?.status ?? 0, { timeout: 15_000 })
      .toBe(200);

    // A visitor with nothing: no sign-in, no cookie. The add-on lists the position.
    const context = await browser.newContext();
    const visitor = await context.newPage();
    await visitor.goto(`${SITE}/?server=${encodeURIComponent(server)}&key=${key}`);
    await expect(visitor.getByRole("heading", { name: "Open positions" })).toBeVisible();
    await expectAccessible(visitor);
    await visitor.getByRole("button", { name: /E2E Service Engineer/ }).click();
    await expect(
      visitor.getByRole("heading", { name: "E2E Service Engineer", level: 2 }),
    ).toBeVisible();
    await expect(visitor.getByText("machines", { exact: true })).toBeVisible();
    // The salary range is not public unless HR ticked it.
    await expect(visitor.getByText("40,000")).toHaveCount(0);
    // The host site's rude styles do not reach the add-on.
    const labelSize = await visitor
      .getByText("Full name")
      .evaluate((node) => getComputedStyle(node).fontSize);
    expect(labelSize).not.toBe("8px");

    // An incomplete form says what is missing.
    await visitor.getByRole("button", { name: "Send my application" }).click();
    await expect(visitor.getByText("Enter your name.")).toBeVisible();
    await expect(visitor.getByText("Attach your CV.")).toBeVisible();
    await visitor.getByLabel(/Full name/).fill(APPLICANT);
    await visitor.getByLabel(/Email address/).fill(EMAIL);
    await visitor.getByLabel("Country code").selectOption("+880");
    await visitor.getByLabel(/Phone number/).fill("1712 345678");
    await visitor.getByLabel(/A few words/).fill("I repair sewing machines.");
    await visitor
      .getByLabel(/Your CV/)
      .setInputFiles({ name: "nadia-cv.pdf", mimeType: "application/pdf", buffer: PDF });
    await visitor.getByLabel(/I agree that/).check();
    await expectAccessible(visitor);
    await visitor.getByRole("button", { name: "Send my application" }).click();
    await expect(
      visitor.getByText("Thank you, we received your application for E2E Service Engineer."),
    ).toBeVisible();
    // No cookie was set for the visitor, on either site.
    expect(await context.cookies()).toEqual([]);

    // A snippet with a wrong key shows nothing but a plain message.
    await visitor.goto(`${SITE}/?server=${encodeURIComponent(server)}&key=wrong-key`);
    await expect(visitor.getByText("Open positions cannot be shown right now.")).toBeVisible();
    await expect(visitor.getByText("E2E Service Engineer")).toHaveCount(0);
    await context.close();
  });

  test("HR moves the candidate, schedules an interview, an interviewer scores it, then HR offers, prints and hires", async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    await signInOk(page, "recruiter@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Job openings" })
      .click();
    await page.getByRole("link", { name: "E2E Service Engineer" }).click();
    await page.getByRole("tab", { name: /Candidates/ }).click();
    const card = page.locator(".tboard-card", { hasText: APPLICANT });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: `Move ${APPLICANT}` }).click();
    await page.getByRole("menuitem", { name: "Interview" }).click();
    await expect(page.getByText("Moved to Interview.")).toBeVisible();
    await expect(
      page
        .locator(".tboard-column", { hasText: "Interview" })
        .locator(".tboard-card", { hasText: APPLICANT }),
    ).toBeVisible();

    // The candidate's page: schedule the interview with the interviewer.
    await card
      .getByRole("link", { name: APPLICANT })
      .click()
      .catch(async () => {
        await page
          .locator(".tboard-card", { hasText: APPLICANT })
          .getByRole("link", { name: APPLICANT })
          .click();
      });
    await expect(page.getByRole("heading", { name: APPLICANT, level: 1 })).toBeVisible();
    await expect(page.getByText(EMAIL)).toBeVisible();
    await page.getByRole("button", { name: "Schedule an interview" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/Date and time/).fill("2031-03-10T10:00");
    await dialog.getByLabel(/Place or online link/).fill("Room 2");
    await dialog.getByLabel("Ivan Interviewer").check();
    await dialog.getByRole("button", { name: "Schedule an interview" }).click();
    await expect(page.getByText("The interview is scheduled.")).toBeVisible();
    await expect(page.getByText("Room 2")).toBeVisible();
    await signOut(page);

    // The interviewer sees the candidate through the interview only and submits a scorecard.
    await signInOk(page, "interviewer@example.invalid");
    // The interview is on the interviewer's calendar, read-only, with a way back to it.
    await page.goto("/calendar?view=agenda&date=2031-03-10");
    await page
      .locator("a.cal-event", { hasText: "Interview: Nadia Applicant for E2E Service Engineer" })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Interview: Nadia Applicant for E2E Service Engineer",
        level: 1,
      }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Edit" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
    await page.getByRole("link", { name: "Open the interview" }).click();
    await expect(
      page.getByRole("heading", { name: /Nadia Applicant · E2E Service Engineer/ }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "My interviews" })
      .click();
    await expect(page.getByRole("link", { name: APPLICANT })).toBeVisible();
    await page.getByRole("button", { name: new RegExp(`Open my scorecard: ${APPLICANT}`) }).click();
    const card2 = page.getByRole("dialog");
    for (const criterion of ["Experience", "Skills", "Communication", "Culture fit"]) {
      await card2
        .getByRole("group", { name: new RegExp(criterion) })
        .getByRole("radio", { name: "4" })
        .check({ force: true });
    }
    await card2.getByRole("radio", { name: "Hire", exact: true }).check({ force: true });
    await card2.getByRole("button", { name: "Submit scorecard" }).click();
    await expect(page.getByText("Scorecard submitted. It can no longer be changed.")).toBeVisible();
    await signOut(page);

    // HR reads the scorecard, makes the offer, prints the letter and hires.
    await signInOk(page, "recruiter@example.invalid");
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "Candidates" })
      .click();
    await page.getByRole("link", { name: APPLICANT }).click();
    await expect(page.getByText("Ivan Interviewer")).toBeVisible();
    await expect(page.getByText("Skills")).toBeVisible();
    await page.getByLabel("Salary", { exact: true }).fill("52000");
    await page.getByLabel("Currency").fill("BDT");
    await page.getByLabel("Start date").fill("2031-04-01");
    await page.getByRole("button", { name: "Save offer" }).click();
    await expect(page.getByText("The offer was saved.")).toBeVisible();
    await page.getByRole("button", { name: /Print/ }).click();
    const viewer = page.getByRole("dialog");
    await expect(viewer.locator("iframe, object, embed").first()).toBeAttached();
    await viewer.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Hire", exact: true }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Hire", exact: true }).click();
    await expect(page.getByText(`${APPLICANT} was hired.`)).toBeVisible();

    // The employee exists and onboarding has started.
    await page.getByRole("link", { name: "Open the employee" }).click();
    await expect(page.getByRole("heading", { name: APPLICANT, level: 1 })).toBeVisible();
    await page.getByRole("tab", { name: "Onboarding" }).click();
    await expect(page.getByText("Prepare the laptop")).toBeVisible();
    await signOut(page);
    void browser;
  });
});
