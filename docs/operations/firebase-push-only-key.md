# A Firebase key that can only send push messages

Audience: the Product Owner (or whoever runs a server). Written 2026-12-25 (decision row 2026-12-25 00:34, item 4). This is a focused companion to [push-notifications.md](push-notifications.md); read that guide for the whole push setup (the app build, the network, troubleshooting).

## Why

OrgFlow's server sends phone notifications through Firebase Cloud Messaging (FCM, HTTP v1) with a Google service-account key (`ORGFLOW_FCM_CREDENTIALS_FILE`). The key you get from Firebase console > Project settings > Service accounts > "Generate new private key" belongs to the `firebase-adminsdk-...` account. That account is an administrator of every Firebase product in the project, so a leaked file would allow far more than sending messages. This guide makes a **separate service account that can only send messages**, and then removes the administrator key from your servers and your safe storage.

## What "only send" means (verified 2026-12-25)

Google's documentation lists the roles for Firebase Cloud Messaging:

| Role (console name) | Role ID | Notes |
|---|---|---|
| **Firebase Cloud Messaging API Admin** | `roles/firebasecloudmessaging.admin` | Includes `cloudmessaging.messages.create` (send), plus topic subscription management and read access to the project. The narrowest predefined role that can send. |
| Firebase Cloud Messaging Service Editor | `roles/cloudmessaging.editor` | The same FCM permissions as the Admin role above. |
| Firebase Cloud Messaging API Viewer | `roles/firebasecloudmessaging.viewer` | Read only. **Cannot send.** Do not use. |
| Firebase Cloud Messaging Admin (Deprecated) | `roles/firebasenotifications.admin` | Despite the name it cannot send with the FCM API. **Do not use.** |

The single permission the server needs is `cloudmessaging.messages.create`. OrgFlow sends one message per phone through `POST https://fcm.googleapis.com/v1/projects/<project>/messages:send`; it never subscribes to topics.

Sources:

- Firebase, "Predefined roles for Firebase products" (Cloud Messaging section): <https://firebase.google.com/docs/projects/iam/roles-predefined-product>
- Google Cloud, "Firebase Cloud Messaging roles and permissions": <https://cloud.google.com/iam/docs/roles-permissions/firebasecloudmessaging>
- Firebase, "Send a message using the FCM HTTP v1 API" (the sender service account needs the "Firebase Cloud Messaging API Admin" role): <https://firebase.google.com/docs/cloud-messaging/send/v1-api>

Choose one of two ways:

- **A. Predefined role (simple, recommended):** `Firebase Cloud Messaging API Admin`. It also lets the key manage topic subscriptions, which OrgFlow does not use.
- **B. Custom role (narrowest):** a role with only `cloudmessaging.messages.create`. See "Optional: a custom role" below.

## Steps

You need the Owner or Editor role on the Firebase/Google Cloud project, and about 10 minutes. Nothing on a running server changes until step 5.

### 1. Make sure the FCM API is on

Open <https://console.cloud.google.com/apis/library/fcm.googleapis.com> for your Firebase project and check that **Firebase Cloud Messaging API** says "API Enabled". (Firebase console > Project settings > Cloud Messaging shows "Firebase Cloud Messaging API (V1): Enabled". The old "Cloud Messaging API (Legacy)" is not used.)

### 2. Create the service account

1. Google Cloud console > **IAM & Admin > Service Accounts** (pick your project at the top).
2. **Create service account**. Name: `orgflow-push`. Description: "Sends OrgFlow push notifications. No other rights."
3. At "Grant this service account access to the project" choose exactly one role: **Firebase Cloud Messaging API Admin** (`roles/firebasecloudmessaging.admin`). Add no other role. Skip the optional "Grant users access" step. **Done**.
4. Check: IAM & Admin > **IAM**, find `orgflow-push@<project>.iam.gserviceaccount.com`. Its only role must be "Firebase Cloud Messaging API Admin". If it shows "Editor", "Owner" or "Firebase Admin", remove that role.

### 3. Download the key

1. Open the `orgflow-push` service account > **Keys** > **Add key** > **Create new key** > **JSON** > Create. A `.json` file downloads. This is the only copy Google gives you.
2. Put it in your safe storage (password manager or encrypted vault) first. Do not email it, chat it or commit it to git.

(If your organization policy blocks key creation, "Disable service account key creation" is set; an organization administrator must allow it for this project. Do not work around it with the admin SDK key.)

### 4. Put the key on a server

On the server, as root. `/etc/orgflow` must be `root:orgflow` mode `0750` (see the deployment guide) so the service user can read the file:

```
install -o orgflow -g orgflow -m 600 /path/you/uploaded/orgflow-push-key.json /etc/orgflow/fcm-service-account.json
```

- Path: `/etc/orgflow/fcm-service-account.json`. It must be an absolute path.
- Owner: the service user (`orgflow` in the deployment guide); mode `600` (or `400`). In production OrgFlow **refuses to start** when group or others can read the file.
- In `/etc/orgflow/orgflow.env` (stays `0600 root:root`) set:

```
ORGFLOW_FCM_CREDENTIALS_FILE=/etc/orgflow/fcm-service-account.json
```

If the line already exists (it pointed to the old admin SDK key), the value stays the same; you have replaced the file behind it.

### 5. Restart and verify

```
systemctl restart orgflow-web orgflow-worker
deploy/bin/orgflow-manage orgflow_verify_install
```

Expected: `PASS  push: through Firebase Cloud Messaging`. `WARN  push: off: ...` means the file is missing, unreadable or not a service-account key.

Then send a real test push:

1. Sign in on the phone (a build with the Firebase file, see push-notifications.md step 5) and allow notifications on the second start.
2. Cause a notification for that person, for example submit a leave request that names them as approver.
3. The phone shows the title and body. Tapping it opens the request.

If nothing arrives, Settings > Background jobs lists the failed job with the reason:

- `FCM refused the request (403 ...)`: the service account lacks the role (step 2.3 and 2.4), or the API is off (step 1), or the key belongs to another project. The most common mistake is choosing the deprecated "Firebase Cloud Messaging Admin" role, which cannot send.
- `FCM refused the service-account credentials (401)`: the key was deleted or disabled.

### 6. Delete the administrator key

Only after step 5 works on **every** server that uses push:

1. Google Cloud console > IAM & Admin > Service Accounts > `firebase-adminsdk-...@<project>.iam.gserviceaccount.com` > **Keys**. Delete the key that OrgFlow used (the key ID is in the old JSON file: `private_key_id`). Delete any other key you do not recognise. (Deleting a key takes effect within minutes; the account itself must stay, Firebase uses it.)
2. Delete the old JSON file from the server (`shred -u` or `rm`), from the Downloads folder of the machine that created it, and from your safe storage. Keep only the `orgflow-push` key.
3. Run `deploy/bin/orgflow-manage orgflow_verify_install` again and send one more test push.

### Rotating or revoking later

- **Rotate:** create a second key on `orgflow-push` (Keys > Add key), copy it over the file (step 4), restart, verify, then delete the old key in the console. A service account can hold two keys at once, so there is no gap.
- **Revoke at once** (a file leaked): delete the key in the console. Push stops within minutes, nothing else breaks. Create a new key and install it.

## Optional: a custom role with only `cloudmessaging.messages.create`

1. Google Cloud console > IAM & Admin > **Roles** > **Create role**. Title `OrgFlow push sender`, ID `orgflowPushSender`.
2. **Add permissions**, filter for `cloudmessaging.messages.create`, tick it, Create.
3. IAM > the `orgflow-push` account > edit > replace "Firebase Cloud Messaging API Admin" by the custom role.
4. Verify as in step 5. If a send answers 403 for a missing permission, the custom role lacks `cloudmessaging.messages.create`; if the server cannot read the project, add `resourcemanager.projects.get`, which the predefined role also carries. (This variant was not exercised by Kiro; it follows the permission list in the Google documents above.)

## One key for all installations

OrgFlow has one shared Firebase project and one shared app (DR-06). All installations may use the same `orgflow-push` key; anyone holding it can send a notification with any text to any phone that registered with the app. That risk is accepted (decision register, 2026-12-15) and is the reason to keep this key to the sending role only and to keep it out of git and backups.
