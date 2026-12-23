# Test cases: optional two-step sign-in (PO decision 2026-12-23 07:08, item N2)

A person can switch on a second sign-in step: a six-digit code from an authenticator app (time-based, RFC 6238, SHA-1, 30 seconds,
the previous and the next code also work). Ten one-time recovery codes are made at setup. Accounts are the ZOJE demo accounts in
`test-accounts.md` (passwords from the environment file). Use an authenticator app on a second phone or a desktop one (for example
Aegis, Google Authenticator, Microsoft Authenticator, KeePassXC). Run the database migrations first (`accounts.0004`, `organization.0007`).

Cases A to E and G to H use any normal account, for example `service.engineer@zoje.test` (Employee level). Case F needs the Owner,
`owner@zoje.test`. Run the cases in order; A leaves two-step switched on for the next cases.

## A. Set up (web, "Account and password" page)

| # | Steps | Expected |
|---|---|---|
| A1 | Sign in, open the account menu, "Account and password". Find "Two-step sign-in". | It says **Off** and offers "Set up two-step sign-in". |
| A2 | Press "Set up two-step sign-in". | A setup key (32 letters and digits in groups of four) and a setup address starting `otpauth://totp/OrgFlow:` appear, each with a copy button. No QR code is drawn (the product has no QR library). |
| A3 | In the authenticator app add an account by entering the key (time-based). Type a wrong code, for example `000000`, and press "Switch on". | "That code is not correct." next to the field. Status stays Off. |
| A4 | Type the code the app shows now and press "Switch on". | Ten recovery codes appear once, with "Copy all" and "Download as text". Download opens a text file with the codes. |
| A5 | Press "I have saved my recovery codes". | The section says **On**, the date, and "10 recovery codes left". The codes are not shown again anywhere (reload the page: no codes, no key). |
| A6 | Press "Set up" again is not possible: the button is gone. (API: `POST /auth/two-step/start` while on) | 409 `STATE_INVALID`. |

## B. Sign in with the code (web)

| # | Steps | Expected |
|---|---|---|
| B1 | Sign out. Sign in with the correct password. | Not signed in yet. A screen "Enter your code" asks for the six-digit code. The field is a one-time-code field (the browser offers codes from a password manager). |
| B2 | Type a wrong code. | "That code is not correct." The page stays on the code step. |
| B3 | Type the right code from the app. | You are signed in. |
| B4 | Sign out, sign in again at once and type the **same** code that you used a moment ago (within 30 seconds). | Refused: a code works once. Wait for the next code in the app; it works. |
| B5 | Sign in with the password and wait more than 5 minutes before typing a code. | "This sign-in step has expired. Sign in again." Only "Back to sign in" is offered. |
| B6 | Sign in with the password, then press "Back to sign in" and sign in with the password again. Use the code from the **first** attempt's screen (the first attempt is no longer valid). | Only the newest sign-in step works. |
| B7 | Sign in with the password and give five wrong codes in a row. | After the fifth the step ends ("expired"): the password must be entered again. |
| B8 | Repeat B7 twice in a row. | After about five wrong codes in all, the next try says "Too many requests" with a wait (30 seconds, growing). Typing the password again does **not** clear the wait. A right code works again once the wait is over. |

## C. Recovery codes (web)

| # | Steps | Expected |
|---|---|---|
| C1 | Sign in with the password, press "Use a recovery code", type the first recovery code (capitals and the dash do not matter). | Signed in. |
| C2 | Sign out, sign in, use the **same** recovery code again. | "That code is not correct." Each recovery code works once. |
| C3 | Account page: "Two-step sign-in" now shows "9 recovery codes left". | Correct count. |
| C4 | "Make new recovery codes": give a wrong password. | "The password is not correct." next to the password field. |
| C5 | Same dialog with the right password and a code from the app. | Ten new codes are shown once. The old codes no longer work (try one at sign-in). |
| C6 | Open Administration > Audit log (as `owner@zoje.test`) and filter by the person. | Security entries "two_step.enable", "two_step.recovery_used" (with "recovery codes left"), "two_step.recovery_codes_renewed". **No code, key or recovery code appears in any entry.** |

## D. Phone (Android build)

| # | Steps | Expected |
|---|---|---|
| D1 | On the phone sign in as the same person (password). | "Enter your code" screen; the field offers the number keypad. |
| D2 | Enter a right code. | You are in. Me > Security > "Two-step sign-in" shows On, the date and the recovery codes left. |
| D3 | Sign out and sign in with a recovery code ("Use a recovery code"). | You are in; the count goes down. |
| D4 | With two-step off for a second account: Me > Security > "Two-step sign-in" > "Set up two-step sign-in". | A key appears; "Open in authenticator app" opens an installed authenticator app with the account; "Copy or share the key" opens the share sheet. |
| D5 | Enter the first code. | Ten recovery codes; "Copy or share the codes" opens the share sheet; "I have saved my recovery codes" closes them. |
| D6 | Sign in on the phone with a wrong code five times. | The step ends with "This sign-in step has expired. Sign in again." |

## E. Switch off

| # | Steps | Expected |
|---|---|---|
| E1 | Account page > "Switch off". Wrong password, right code. | "The password is not correct." |
| E2 | Right password, wrong code. | "That code is not correct." |
| E3 | Right password and a right code (or "Use a recovery code" and a recovery code). | Status Off. Signing in needs only the password again. Audit: "two_step.disable". |

## F. Owner resets a lost phone

| # | Steps | Expected |
|---|---|---|
| F1 | Set two-step on for a person (A). Sign in as `owner@zoje.test`, Administration > Users, open that person. | The menu has "Reset two-step sign-in". |
| F2 | Choose it and confirm. | "Two-step sign-in was reset." The person is signed out everywhere and can sign in with the password only. Audit (security): "two_step.reset". |
| F3 | Sign in as an Administrator (`admin@zoje.test`) or any non-Owner with user rights and open the same person. | No "Reset two-step sign-in" entry. (API: `POST /users/<id>/two-step/reset` answers 403.) |
| F4 | An Administrator resets the person's **password** (Users > Reset password). | Allowed as before, and two-step stays on: the person still needs a code after the new password. |

## G. Organization policy

| # | Steps | Expected |
|---|---|---|
| G1 | As the Owner open Administration > Organization. | A card "Two-step sign-in" with the box "Require two-step sign-in for holders of sensitive levels", off by default. |
| G2 | As a person who can change organization settings but is not an Owner, open the same page. | The box is disabled with "Only an Owner can change this setting." |
| G3 | The Owner turns it on and saves. | Saved. The Owner (who holds sensitive rights) is asked at once to set up two-step: the page shows only "Set up two-step sign-in" and "Sign out". |
| G4 | The Owner sets it up. | The normal pages work again. |
| G5 | Sign in as `accounts@zoje.test` (Payroll Officer, a sensitive level) without two-step. | After the password, only "Set up two-step sign-in" is shown. Any direct address (for example `/employees`) shows the same page; the API answers 403 `TWO_STEP_SETUP_REQUIRED` to everything except sign-out, `/me`, password change and the two-step setup. |
| G6 | Sign in as `service.engineer@zoje.test` (Employee level, nothing sensitive). | Not asked. |
| G7 | The Owner turns the box off. | A person already signed in and waiting at the setup page can use the app after the next page load. |
| G8 | On the phone, sign in as `accounts@zoje.test` with the policy on and no two-step. | A "Set up two-step sign-in" screen with "Sign out"; after setup the app opens. |

## H. Things that must not work

| # | Try | Expected |
|---|---|---|
| H1 | `POST /auth/two-step/verify` with a made-up challenge. | 401 `TWO_STEP_CHALLENGE_INVALID`. |
| H2 | Use a web sign-in challenge from a script without the CSRF token. | 403 (CSRF). A phone challenge never starts a web session and the other way round. |
| H3 | Read `GET /auth/two-step` after setup. | Only `enabled`, `enabled_at`, `recovery_codes_left`, `setup_required`. Never the key or the codes. |
| H4 | Start a setup and abandon it, then sign in. | Two-step is **not** asked for: it is on only after the first code was confirmed. |
