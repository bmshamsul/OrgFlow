# Build credentials (not committed)

This folder holds files that belong to one installation's Android build. Everything here except
this README is ignored by git.

| File | What it is | Where it comes from |
|---|---|---|
| `google-services.json` | The Firebase configuration of the Android app (`dev.orgflow.mobile`). | Firebase console > Project settings > Your apps > Android app > `google-services.json`. |

The build also reads environment variables (see `app.config.ts`):

- `ORGFLOW_GOOGLE_SERVICES_JSON`: optional path to the Firebase file when it is not in this folder.
- `ORGFLOW_EAS_PROJECT_ID`: optional; the Expo project ID (a UUID), only for installations whose
  server sends push through the Expo service instead of Firebase directly.

Without the Firebase file the app still builds and works; push notifications are then not available
in that build. The step-by-step guide is `docs/operations/push-notifications.md`.

Never commit these files and never paste their contents into tickets or chat.
The Firebase service-account key (a different file, the private key that lets a server send push)
is never stored here or in the app: it lives only on each server (`ORGFLOW_FCM_CREDENTIALS_FILE`).
