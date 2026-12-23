import { createHmac } from "node:crypto";

import { expect, expectAccessible, signIn, signInOk, signOut, test } from "./fixtures";
import type { Page } from "@playwright/test";

const USER = "twostep@example.invalid";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 6238 (SHA-1, 6 digits, 30 s), the same algorithm an authenticator app runs. */
function totp(secret: string, secondsFromNow = 0): string {
  let bits = "";
  for (const ch of secret.replace(/[\s=]/g, "").toUpperCase()) {
    bits += ALPHABET.indexOf(ch).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Math.floor((Date.now() / 1000 + secondsFromNow) / 30);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", key).update(message).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const value = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, "0");
}

/** Signs out and waits until the server has ended the session (a navigation would cancel it). */
async function leave(page: Page): Promise<void> {
  await signOut(page);
  await expect(page.getByRole("heading", { name: "Sign in to OrgFlow" })).toBeVisible();
}

async function passwordStep(page: Page): Promise<void> {
  await signIn(page, USER);
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test("a person sets up two-step sign-in, signs in with a code and with a recovery code", async ({
  page,
}) => {
  await signInOk(page, USER, false);
  await page.goto("/account");
  await page.getByRole("button", { name: "Set up two-step sign-in" }).click();
  const keyText = (await page.getByTestId("two-step-key").textContent()) ?? "";
  const secret = keyText.replace(/\s/g, "");
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  // The QR code is drawn next to the key (the codes below are still computed from the key).
  const qr = page.getByRole("img", { name: "QR code for your authenticator app" });
  await expect(qr).toBeVisible();
  expect(await qr.locator("path").getAttribute("d")).toMatch(/^M\d+ \d+h\d+v1h-\d+z/);
  await expectAccessible(page);

  // A wrong code is refused next to the field; the right one switches two-step on.
  await page.getByLabel("Six-digit code").fill("000000");
  await page.getByRole("button", { name: "Switch on" }).click();
  await expect(page.getByText("That code is not correct.")).toBeVisible();
  await page.getByLabel("Six-digit code").fill(totp(secret));
  await page.getByRole("button", { name: "Switch on" }).click();
  const list = page.getByRole("list", { name: "Recovery codes" });
  await expect(list.getByRole("listitem")).toHaveCount(10);
  const codes = (await list.getByRole("listitem").allTextContents()).map((c) => c.trim());
  await page.getByRole("button", { name: "I have saved my recovery codes" }).click();
  await expect(page.getByText(/10 recovery codes left/)).toBeVisible();

  // Password and code. The set-up code was used already; the next one is accepted once.
  await leave(page);
  await passwordStep(page);
  await page.getByLabel("Six-digit code").fill("000000");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("code is not correct");
  await page.getByLabel("Six-digit code").fill(totp(secret, 30));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator('nav[aria-label="Main navigation"]')).toBeAttached();
  await leave(page);

  // Password and a recovery code; each recovery code works once.
  await passwordStep(page);
  await page.getByRole("button", { name: "Use a recovery code" }).click();
  await page.getByLabel("Recovery code").fill(codes[0]!);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator('nav[aria-label="Main navigation"]')).toBeAttached();
  await leave(page);
  await passwordStep(page);
  await page.getByRole("button", { name: "Use a recovery code" }).click();
  await page.getByLabel("Recovery code").fill(codes[0]!);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("alert")).toContainText("code is not correct");

  // Switch it off again with the password and another recovery code.
  await page.getByRole("button", { name: "Back to sign in" }).click();
  await passwordStep(page);
  await page.getByRole("button", { name: "Use a recovery code" }).click();
  await page.getByLabel("Recovery code").fill(codes[1]!);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator('nav[aria-label="Main navigation"]')).toBeAttached();
  await page.goto("/account");
  await page.getByRole("button", { name: "Switch off" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Your password").fill(process.env.E2E_PASSWORD ?? "");
  await dialog.getByRole("button", { name: "Use a recovery code" }).click();
  await dialog.getByLabel("Recovery code").fill(codes[2]!);
  await dialog.getByRole("button", { name: "Switch off" }).click();
  await expect(page.getByText("Off", { exact: true })).toBeVisible();
  await leave(page);
  await signInOk(page, USER, false);
});
