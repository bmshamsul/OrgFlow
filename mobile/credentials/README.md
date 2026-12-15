# Build credentials (not committed)

This folder holds files that belong to one installation's Android build. Everything here except
this README is ignored by git.

| File | What it is | Where it comes from |
|---|---|---|
| `google-services.json` | The Firebase configuration of the Android app (`dev.orgflow.mobile`). | Firebase console > Project settings > Your apps > Android app > `google-services.json`. |

The build also reads two environment variables (see `app.config.ts`):

- `ORGFLOW_EAS_PROJECT_ID`: the project ID of the Expo project (a UUID, shown on expo.dev).
- `ORGFLOW_GOOGLE_SERVICES_JSON`: optional path to the Firebase file when it is not in this folder.

Without these the app still builds and works; push notifications are then not available in that
build. The step-by-step guide is `docs/operations/push-notifications.md`.

Never commit these files and never paste their contents into tickets or chat.
The Firebase service account key (a different file) is uploaded to Expo and is never stored here.
