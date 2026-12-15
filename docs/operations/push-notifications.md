# Push notifications and location: setup guide for the Product Owner

Status: built and tested without credentials. Push stays off until you complete this guide. Everything
else in OrgFlow works without it (DR-07, DR-47; decision register Part H, 2026-12-15 11:35).

## What you get

- The OrgFlow Android app can show a phone notification when something needs a person: an approval
  waiting, a request decided, a reminder. The message always says only "You have a new notification".
  It never carries the title or text of the notification, because titles can name people and a
  message can appear on a locked screen. The text stays in the app (BR-99). Showing titles would need
  your written acceptance (BR-99 says "unless the PO accepts richer content") and a code change; it is
  not available.
- Messages are delivered by the **Expo push service**, which hands them to Google's Firebase Cloud
  Messaging (FCM). The OrgFlow server sends only the fixed message, the notification ID and an in-app
  link. The Expo push token and device details go to Expo; no notification text does.
- The web app has no push. Its Notifications page shows whether push is on for the organization.
- Check-in and check-out also read the phone's location (once, after an explanation), to flag a
  check-in away from the branch. This needs no credentials.

## What you must provide

| # | Value | Where you get it | Where it goes | Secret? |
|---|---|---|---|---|
| 1 | `google-services.json` (Firebase config of the Android app) | Firebase console | `mobile/credentials/google-services.json` on the build machine, or any path named by `ORGFLOW_GOOGLE_SERVICES_JSON` at build time | Not a password, but do not publish it |
| 2 | Expo project ID (a UUID) | expo.dev project page (create the project there; `npx eas-cli init` cannot write into the dynamic `app.config.ts`, so copy the ID by hand) | `ORGFLOW_EAS_PROJECT_ID` environment variable at build time | No |
| 3 | FCM service account key (a JSON file) | Firebase console > Service accounts | Uploaded to the Expo project (expo.dev > Credentials). Never stored in OrgFlow, the repository or the server | **Yes** |
| 4 | Expo access token (optional) | expo.dev > Organization settings > Robot users > token (see step 7) | `ORGFLOW_EXPO_ACCESS_TOKEN` in `/etc/orgflow/orgflow.env` on the server | **Yes** |

Values 1 and 2 are needed at build time of the app. Value 3 is held by Expo. Value 4 is needed only if
you turn on "enhanced push security" in Expo.

Android package name (read from `mobile/app.json`): **`dev.orgflow.mobile`**. Use exactly this when
Firebase and Expo ask for the Android application ID.

## Step by step

### 1. Firebase project and Android app

1. Open <https://console.firebase.google.com> and sign in with the Google account that will own the project.
2. **Create a project** owned by the app publisher (one project for the shared OrgFlow app, for example "OrgFlow"; not one per client). Google Analytics can be off.
3. In the project: **Project overview > Add app > Android**.
4. Android package name: `dev.orgflow.mobile`. App nickname is optional. SHA-1 is not needed for push. Register the app.
5. **Download `google-services.json`**. Skip the "add the SDK" steps; OrgFlow's build does that.
6. Put the file at `mobile/credentials/google-services.json` on the machine that builds the app (the folder is ignored by git, see `mobile/credentials/README.md`).

### 2. FCM service account key (value 3)

1. Firebase console > **Project settings** (gear icon) > **Service accounts**.
2. Confirm "Firebase Cloud Messaging API (V1)" is enabled (Project settings > Cloud Messaging). Enable it there if it is not.
3. **Generate new private key** and download the JSON file. Anyone holding it can send messages as your app. Keep it off shared drives and out of git. You need it only for the next step; delete your copy afterwards (you can generate another).

### 3. Expo account and project (value 2)

1. Create an account at <https://expo.dev> (free).
2. Create a project: on expo.dev choose **Create a project**, name it, or run `npx eas-cli init` in `mobile/` after signing in with `npx eas-cli login`. Slug: `orgflow`.
3. Copy the **Project ID** (a UUID such as `4b8c1f64-9a3e-4d7a-8b1e-2c5d6e7f8a9b`) from the project page.

### 4. Give Expo the FCM key

1. On expo.dev open the project > **Credentials** > **Android** > application identifier `dev.orgflow.mobile` (add it if missing).
2. Under **Service Credentials > FCM V1 service account key** choose **Add a service account key** and upload the JSON file from step 2.
3. Delete the downloaded key file from your computer.

### 5. Build the app with the credentials

On the build machine, from the repository root:

```
export ORGFLOW_EAS_PROJECT_ID=<the project ID>
# optional when the file is not in mobile/credentials/:
# export ORGFLOW_GOOGLE_SERVICES_JSON=/path/to/google-services.json
cd mobile
npx expo prebuild --platform android --no-install
cd android && ./gradlew app:assembleRelease    # or assembleDebug for testing
```

The build refuses to continue if `ORGFLOW_GOOGLE_SERVICES_JSON` names a file that does not exist or the
project ID is not a UUID. Without both values the build is the same as before: the app starts and
works, and Me > "Notifications on this phone" says "Push notifications are not set up in this app
build." Install the APK on the phone as before.

### 6. Server settings

1. The server needs outbound HTTPS to `exp.host` (port 443). Nothing else is opened.
2. Optional (only with enhanced push security, step 7): on the server edit `/etc/orgflow/orgflow.env` and set `ORGFLOW_EXPO_ACCESS_TOKEN=<token>`, then `systemctl restart orgflow-web orgflow-worker`.
3. The defaults need no change: `ORGFLOW_PUSH_ENABLED=true` (set `false` to switch push off for the installation), `ORGFLOW_EXPO_PUSH_URL=https://exp.host/--/api/v2/push/send`.
4. In OrgFlow: Modules > Notifications > **Push notifications** must be on (it is on by default).

### 7. Enhanced push security (optional, open point DR-07)

With one shared app (DR-06), the same Expo token would sit on every client installation, and
security-architecture.md section 2 says push credentials are not shared across clients. Until the PO
decides this point, leave enhanced security off: payloads carry no personal data (BR-99).

If you turn it on:
1. expo.dev > the project > **Settings** > turn on **Enhanced security for push notifications**.
2. Do not use a personal access token (it can manage builds and credentials of the whole account).
   Create a **robot user** in the Expo organization with the lowest role that may send push, and
   create its token (name: "OrgFlow server").
3. Put it in `ORGFLOW_EXPO_ACCESS_TOKEN` as in step 6.2. With enhanced security on and no token, Expo refuses every message and the job log shows "refused the request (401)".

### 8. Verify

1. Sign in on the phone with the new build. On the second app start OrgFlow explains push and asks; choose **Allow**, then accept the Android question. You can also use Me > Notifications on this phone > Push notifications.
2. Cause a notification for that person, for example submit a leave request that names them as approver.
3. The phone shows "OrgFlow: You have a new notification". Tapping it opens the request.
4. If nothing arrives: Settings > Background jobs lists failed jobs with the reason (for example "Expo push service refused the request (401)": the access token is missing or wrong). Check the phone's notification settings for OrgFlow, and that the Firebase file and the project ID belong to the same build.
5. Signing out on the phone removes it from push; deactivating an account or revoking its sessions ends push for it.

## Location (no setup)

The first check-in or check-out shows an explanation, then Android's own question. If the person
chooses "Not now" on the explanation, it is not shown again on that phone; they can allow location
later in Android's app settings, and the next check-in then uses it. A position the phone calls
less precise than 100 km (a guess from the network) is treated as no position. If the person
agrees, latitude, longitude and accuracy are sent with the record; if not, or if the phone cannot find
its position within about 5 seconds, the record is made without a position and a short note says so.
The app asks for the foreground location only (`ACCESS_COARSE_LOCATION` and `ACCESS_FINE_LOCATION`), never in the background. A check-in
outside the branch's check-in area is flagged for review ("Outside the check-in area"), never blocked.
On the web the browser asks itself; the web page's `Permissions-Policy` allows location for the app's own origin.

## Privacy and security notes

- The Expo push token addresses one phone. It is stored on the server, never shown in the API, never written to the audit log, logs or job arguments.
- Each message carries the notification ID and an in-app link; the app opens a screen only for links it knows.
- Delivery is at least once: if a request to Expo times out after Expo accepted it, the retry can send that batch again, so a phone may rarely show the same message twice.
- A phone stops receiving push when its sign-in ends in any way: sign-out, password reset, deactivation, or expiry of the session (30 days without use, 90 days at most). A person may have at most 10 active phones; the least recently used is switched off beyond that. Only the phone app can register, not a web session.
- The Firebase key (value 3) and the Expo access token (value 4) are secrets. They are never committed: `.gitignore` excludes `mobile/credentials/` (except its README), and the secret scan reads tracked files.
- Switching push off (Modules, or `ORGFLOW_PUSH_ENABLED=false`) stops sending at once; queued jobs are skipped. With `ORGFLOW_PUSH_ENABLED=false` registration is refused with `FEATURE_DISABLED` and `/me` no longer lists `notifications.push`, so the app shows push as unavailable.
