# Push notifications and location: setup guide for the Product Owner

Status: built and tested without credentials. Push stays off until you complete this guide. Everything
else in OrgFlow works without it. Decisions: DR-07 and DR-47 (decision register Part H, 2026-12-15
11:35), and **2026-12-15 16:24: the server sends through Firebase Cloud Messaging (FCM) directly; no
Expo account is needed.**

## What you get

- The OrgFlow Android app can show a phone notification when something needs a person: an approval
  waiting, a request decided, a reminder. Since 2026-12-21 (PO decision, decision register Part H,
  row 21:09; supersedes the "fixed text" rule of DR-07 and BR-99) the phone shows the **same title and
  body as the in-app notification**, cut at 100 characters (title) and 240 (body) with an ellipsis.
  **Chat is the exception**: a push for a message shows only who or where ("New message from ...")
  and the fixed text "Open OrgFlow to read it", never the message text. Only the person responsible
  for the next step is notified (see `docs/testing/test-cases-notifications.md`), so the text on a
  locked screen concerns that person.
- The OrgFlow **server** sends each message to Google's FCM (HTTP v1 API) with a Google
  service-account key that lives on the server. The phone registers its native FCM token with the
  server. The notification title and body (chat: no message text), the notification ID and an in-app link travel through Google.
- The web app has no push. Its Notifications page shows whether push is on for the organization.
- Check-in and check-out also read the phone's location (once, after an explanation), to flag a
  check-in away from the branch. This needs no credentials.

## What you must collect

| # | Value | Where you get it | Where it goes | Secret? |
|---|---|---|---|---|
| 1 | `google-services.json` (Firebase config of the Android app) | Firebase console > Project settings > Your apps > Android | `mobile/credentials/google-services.json` on the build machine, or any path named by `ORGFLOW_GOOGLE_SERVICES_JSON` when you build the app. It is compiled into the APK | Not a password, but do not publish it |
| 2 | Key of a **dedicated** service account (a JSON file, "private key") | Google Cloud console > IAM & Admin > Service Accounts > your push account > Keys > **Add key > Create new key > JSON** (step 2) | **Only on each server**: `/etc/orgflow/fcm-service-account.json`, owner `orgflow`, mode `600`; `ORGFLOW_FCM_CREDENTIALS_FILE=/etc/orgflow/fcm-service-account.json` in `/etc/orgflow/orgflow.env` | **Yes** |

Nothing else. In particular there is no Expo account, no Expo project ID and no access token for the
default setup (see "Alternative: the Expo push service" at the end).

The key file is **not** in the repository, **not** in the app and **not** in backups. Keep the
original in your safe storage (password manager or encrypted vault); restoring a server means
copying it from there again.

Android package name (read from `mobile/app.json`): **`dev.orgflow.mobile`**. Use exactly this when
Firebase asks for the Android application ID.

## Step by step

### 1. Firebase project and Android app

1. Open <https://console.firebase.google.com> and sign in with the Google account that will own the project.
2. **Create a project** owned by the app publisher (one project for the shared OrgFlow app, for example "OrgFlow"; not one per client unless you choose per-client builds, see "The shared key"). Google Analytics can be off.
3. In the project: **Project overview > Add app > Android**.
4. Android package name: `dev.orgflow.mobile`. App nickname is optional. SHA-1 is not needed for push. Register the app.
5. **Download `google-services.json`** (value 1). Skip the "add the SDK" steps; OrgFlow's build does that.
6. Put the file at `mobile/credentials/google-services.json` on the machine that builds the app (the folder is ignored by git, see `mobile/credentials/README.md`).

### 2. Enable the FCM API and create the key (value 2)

1. In the Google Cloud console for the same project (<https://console.cloud.google.com/apis/library/fcm.googleapis.com>) make sure **Firebase Cloud Messaging API** is **enabled**. (In Firebase: Project settings > Cloud Messaging shows "Firebase Cloud Messaging API (V1): Enabled". The old "Cloud Messaging API (Legacy)" is not used and may stay disabled.)
2. **Create a dedicated service account with only the right to send.** Google Cloud console > IAM & Admin > **Service Accounts** > **Create service account** (name it for example `orgflow-push`) > in "Grant this service account access to the project" choose the single role **Firebase Cloud Messaging API Admin** (`roles/firebasecloudmessaging.admin`) > Done.
3. Open that service account > **Keys** > **Add key** > **Create new key** > **JSON**. A file downloads. This is value 2.
4. Do **not** use Firebase console > Project settings > Service accounts > "Generate new private key" for this. That key belongs to the `firebase-adminsdk` account, which has administrator rights over every Firebase product in the project (database, storage, authentication), not only messaging. It works with OrgFlow, but a leak would cost far more.
5. Copy the file to the server (step 3) and store the original in your safe storage. Delete other copies. Anyone holding it can send phone notifications with text of their own choosing (see "The shared key"); keep it off shared drives, chat and git.

### 3. Install the key on each server

On the server, as root (the directory `/etc/orgflow` must be readable by the service user, see the deployment guide, section 3 step 5):

```
install -o orgflow -g orgflow -m 600 /path/you/uploaded/key.json /etc/orgflow/fcm-service-account.json
```

Then in `/etc/orgflow/orgflow.env` add (the environment file stays root-only):

```
ORGFLOW_FCM_CREDENTIALS_FILE=/etc/orgflow/fcm-service-account.json
```

and `systemctl restart orgflow-web orgflow-worker`.

What the server checks when it starts: the path is absolute; the file exists, is valid JSON and a
Firebase service-account key; in production it **refuses to start** when group or others can read the
file (mode must be `600` or `400`). In development it only logs a warning and push stays unavailable.
The project ID is read from the file, so there is nothing else to configure. Without the file, push is
off: nothing is sent, registration returns `FEATURE_DISABLED`, `/me` does not list
`notifications.push`, and the app says push is unavailable. Everything else works.

### 4. Network

The server needs outbound HTTPS (port 443) to:

- `fcm.googleapis.com` (sending), and
- `oauth2.googleapis.com` (the one-hour access token for the key).

Nothing is opened inbound. With a default `ufw` (outbound allowed) nothing needs to change. If outbound
traffic is restricted, allow these two hosts.

### 5. Build the app with the Firebase file

On the build machine, from the repository root:

```
# optional when the file is not in mobile/credentials/:
# export ORGFLOW_GOOGLE_SERVICES_JSON=/path/to/google-services.json
cd mobile
npx expo prebuild --platform android --no-install
cd android && ./gradlew app:assembleRelease    # or assembleDebug for testing
```

The build refuses to continue if `ORGFLOW_GOOGLE_SERVICES_JSON` names a file that does not exist.
Without the Firebase file the build is the build without push: the app starts and works, and Me >
"Notifications on this phone" says "Push notifications are not set up in this app build." Install the
APK on the phone as before.

**Optional built-in server address (test builds).** To save testers from typing the address, build
with `ORGFLOW_DEFAULT_SERVER=https://orgflow.example.org` (https only, host and optional port, no path;
an invalid value stops the build). On the first start, when no server is stored, the app runs the
normal check against that address and opens the sign-in screen; if the check fails, the server screen
opens with the address filled in and the reason. Sign-in keeps a "Use a different server" link, and a
server the person types or confirms is stored and wins over the built-in one. Without the variable
the build asks for the address as before. The address is not a secret; it is readable in the APK.

### 6. In OrgFlow

Modules > Notifications > **Push notifications** must be on (it is on by default). `ORGFLOW_PUSH_ENABLED=false`
switches push off for the whole installation.

### 7. Verify

1. On the server: `deploy/bin/orgflow-manage orgflow_verify_install` shows `PASS  push: through Firebase Cloud Messaging`. `WARN  push: off: no Firebase key file` means the key is missing or unusable (production would have refused to start on a bad key).
2. Sign in on the phone with the new build. On the second app start OrgFlow explains push and asks; choose **Allow**, then accept the Android question. You can also use Me > Notifications on this phone > Push notifications.
3. Cause a notification for that person, for example submit a leave request that names them as approver.
4. The phone shows the notification's title and body (for example "Approval needed"). Tapping it opens the request.
5. If nothing arrives: Settings > Background jobs lists failed jobs with the reason.
   - `Google refused the FCM service-account key` or `FCM refused the service-account credentials (401)`: the key is wrong or revoked.
   - `The Google token service is unavailable`: a short Google outage; the job retries by itself.
   - `FCM refused the request (403 ...)` or `(404 ...)`: the Firebase Cloud Messaging API (V1) is not enabled for the project (step 2.1), the service account lacks the role (step 2.2), or the key belongs to another project. A 404 that is not "UNREGISTERED" always fails the job; it never switches phones off.
   - `could not be reached`: outbound HTTPS is blocked (step 4).
   - The job succeeds but nothing arrives and the server log says `push device switched off` for many phones (fields `fcm_status`, `fcm_error`, never the token): FCM answered `SENDER_ID_MISMATCH`, which nearly always means the key's project differs from the project of the app's `google-services.json`. Phones are switched off, not lost: once the key matches the build, each phone registers again at its next app start.
   - Also check the phone's notification settings for OrgFlow.
6. Signing out on the phone removes it from push; deactivating an account or revoking its sessions ends push for it.

### Rotating the key

1. Google Cloud console > IAM & Admin > Service Accounts > the push account > Keys > **Add key > Create new key > JSON** (a second key now exists).
2. Install it on every server as in step 3 (same path; `install` replaces the file) and restart `orgflow-web orgflow-worker`. Send a test notification (step 7).
3. When all servers use the new key, delete the old one: the same Keys tab > delete the old key.
4. If a key leaked: delete it there first, then create and install a new one. Messages cannot be sent in between; in-app notifications are unaffected.

## The shared key (accepted risk)

With one shared app (DR-06) all client installations hold the same service-account key, and
security-architecture.md section 2 says push credentials are not shared across clients. You accepted
this on 2026-12-15 16:24 (decision register Part H, DR-07). **The wording of that acceptance was
corrected afterwards and needs your confirmation** (decision register Part H, 2026-12-15 evening).

What the key allows, stated plainly:

- Whoever holds the key writes their own requests to Google. They can send **any title and any text**
  to **any phone token they hold**, with OrgFlow's name and icon on it (for example a phishing text
  on a locked screen). The fixed text "You have a new notification" is a rule of OrgFlow's own server
  code, not something the key enforces.
- The key cannot read organization data: that never passes through Google. The phones of other
  clients can be reached only if the holder also has their device tokens (the server of that client
  stores them; the app subscribes to no topics, so there is no list to guess from).
- A key created as in step 2 can do only this (messaging). A key of the default `firebase-adminsdk`
  account can also administer every other Firebase product in the project, which is why step 2 uses
  a dedicated account with the single messaging role.
- A client who can read the key file (root on their server) holds it.

Mitigation, when it matters: give each client (or group of clients) its own Firebase project, its own
`google-services.json` in a separate app build, and its own key on that client's server. No code
change is needed: the build picks the Firebase file, the server picks the key. The cost is one app
build per client and no shared store listing. Rotate the key (above) if a client relationship ends.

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

- The FCM device token addresses one phone. It is stored on the server, never shown in the API, never written to the audit log, logs or job arguments. The service-account key and the one-hour access token derived from it are never logged, audited or placed in job arguments or error text; errors name only the HTTP status and the FCM error code. The access token is kept in memory in each server process.
- Each message carries the notification ID and an in-app link; the app opens a screen only for links it knows.
- Delivery is at least once: if a request to FCM times out after FCM accepted it, the retry can send that message again, so a phone may rarely show the same message twice. A device that FCM reports as unregistered (app removed, token invalid) is switched off. When FCM answers "too many requests" or "unavailable" the job waits (honouring `Retry-After`) and tries again, up to its attempt limit.
- A phone stops receiving push when its sign-in ends in any way: sign-out, password reset, deactivation, or expiry of the session (30 days without use, 90 days at most). A person may have at most 10 active phones; the least recently used is switched off beyond that. Only the phone app can register, not a web session.
- The service-account key (value 2) is a secret. It is never committed: `.gitignore` excludes `mobile/credentials/` (except its README), and the secret scan reads tracked files. It is not part of backups (see backup-and-restore.md): restore it from your safe storage.
- Switching push off (Modules, or `ORGFLOW_PUSH_ENABLED=false`) stops sending at once; queued jobs are skipped. With `ORGFLOW_PUSH_ENABLED=false` registration is refused with `FEATURE_DISABLED` and `/me` no longer lists `notifications.push`, so the app shows push as unavailable.

## Alternative: the Expo push service

Instead of FCM direct, a server can send through Expo's push service (Expo hands messages to FCM).
Set `ORGFLOW_PUSH_PROVIDER=expo` on the server. This needs an Expo account:

1. Create the Expo project (<https://expo.dev>, slug `orgflow`), copy its **Project ID** (a UUID). Build the app with `ORGFLOW_EAS_PROJECT_ID=<id>` as well as the Firebase file; that build registers an Expo token in addition to the FCM token (the server sends only to devices of its provider's kind).
2. Upload the Firebase service-account key (same file as value 2) to the Expo project: expo.dev > the project > Credentials > Android > `dev.orgflow.mobile` > FCM V1 service account key. The key then lives at Expo and not on your server.
3. Optional enhanced security: expo.dev > Settings > turn on "Enhanced security for push notifications", create a robot user with the lowest role that may send push and put its token in `ORGFLOW_EXPO_ACCESS_TOKEN` on the server (a secret). With it on and no token, Expo refuses every message (`refused the request (401)`).
4. The server needs outbound HTTPS to `exp.host` only. `ORGFLOW_EXPO_PUSH_URL` defaults to `https://exp.host/--/api/v2/push/send`.
5. Expo has a second step: tickets are checked for receipts about 15 minutes later (`notifications.push_receipts`) and unregistered devices switched off.

Everything else (gates, minimal message, device cap, sign-out) is identical. Installations can choose
per server; devices registered for the other provider stay stored and unused.
