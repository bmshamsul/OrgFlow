/** Push notifications on this phone (DR-07), through Firebase Cloud Messaging.
 *
 * What the phone does: ask the system for permission (after the app's own explanation, shown once right after the person lands on Home), get the
 * native FCM token, tell the OrgFlow server about it (again whenever Firebase issues a new one),
 * and tell the server when the person signs out or turns push off. A build that has an Expo
 * project ID also registers an Expo token (kind ``expo``) for servers that send through Expo. The server sends; a message only says "you have a new notification" (or the
 * title, if the organization chose that) and carries the notification id and its app link. Tapping
 * it opens the linked screen.
 *
 * Push is available only in a build that has the credentials (``extra.pushConfigured``, set by
 * ``app.config.ts``; docs/operations/push-notifications.md). Without them everything here is
 * a quiet no-op and Me says why. Nothing in this file throws to its callers: push is never a reason
 * for an error screen. */
import { notificationsDevicesDelete, notificationsDevicesRegister } from "@orgflow/api-client";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";

import { call } from "../admin/api";
import { routeForLink } from "../features";
import { APP_PLATFORM, APP_VERSION } from "../version";

export const CHANNEL_ID = "orgflow";

export type PushPreference = "on" | "off" | null;

/** What the build offers: whether the Firebase file is in, and the optional Expo project. */
export function pushBuild(): { projectId: string | null; configured: boolean } {
  const extra = (Constants.expoConfig?.extra ?? {}) as {
    eas?: { projectId?: unknown };
    pushConfigured?: unknown;
  };
  const projectId = typeof extra.eas?.projectId === "string" ? extra.eas.projectId : null;
  return { projectId, configured: extra.pushConfigured === true };
}

// --- what is remembered on the phone (per signed-in person) -------------------------------------

const key = (name: string, userId: string) => `orgflow.push.${name}.${userId}`;

export async function getPreference(userId: string): Promise<PushPreference> {
  try {
    const value = await SecureStore.getItemAsync(key("pref", userId));
    return value === "on" || value === "off" ? value : null;
  } catch {
    return null;
  }
}

export async function setPreference(userId: string, value: "on" | "off"): Promise<void> {
  try {
    await SecureStore.setItemAsync(key("pref", userId), value);
  } catch {
    // Not remembering a choice only means asking again.
  }
}

const DEVICE = "orgflow.push.device";

/** The registrations of this phone: one per token kind. An older build stored a single ``id``. */
async function storedDevices(): Promise<{ ids: string[]; userId: string } | null> {
  try {
    const text = await SecureStore.getItemAsync(DEVICE);
    const parsed = text
      ? (JSON.parse(text) as { id?: unknown; ids?: unknown; userId?: unknown })
      : null;
    if (!parsed || typeof parsed.userId !== "string") return null;
    const ids = Array.isArray(parsed.ids) ? parsed.ids : [parsed.id];
    const clean = ids.filter((id): id is string => typeof id === "string");
    return clean.length > 0 ? { ids: clean, userId: parsed.userId } : null;
  } catch {
    return null;
  }
}

// --- permission, token, registration ------------------------------------------------------------

export type Enabled = "ok" | "not_configured" | "blocked" | "failed";

async function ensureChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "OrgFlow",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

/** The system permission: ``askIfNeeded`` shows the system question (only after our explanation). */
export async function notificationPermission(askIfNeeded: boolean): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!askIfNeeded || !current.canAskAgain) return false;
    return (await Notifications.requestPermissionsAsync()).granted;
  } catch {
    return false;
  }
}

/** What the phone says about notification permission: ``granted``, ``ask`` (the system may still
 * ask) or ``blocked`` (denied and Android will not ask again; only the app's settings can change it). */
export type PermissionState = "granted" | "ask" | "blocked";

export async function permissionState(): Promise<PermissionState> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return "granted";
    return current.canAskAgain ? "ask" : "blocked";
  } catch {
    return "ask";
  }
}

type Kind = "fcm" | "expo";

async function registerToken(kind: Kind, token: string): Promise<string | null> {
  const result = await call(
    notificationsDevicesRegister({
      body: { token, kind, platform: APP_PLATFORM, app_version: APP_VERSION },
    }),
  );
  return result.ok ? result.data.id : null;
}

/** The FCM token this app run last registered. On Android every ``getDevicePushTokenAsync`` call
 * also fires the token listener, so the listener must compare, never fetch. */
let lastFcmToken: string | null = null;

async function rememberDevices(userId: string, ids: string[]): Promise<void> {
  await SecureStore.setItemAsync(DEVICE, JSON.stringify({ ids, userId }));
}

/** Get this phone's tokens and register them with the server (also refreshes existing entries).
 * The FCM token is the one that counts; the Expo token (only with a project ID) is a bonus for
 * servers that send through Expo, and its failure never fails the registration. */
export function registerDevice(userId: string): Promise<Enabled> {
  const run = registerNow(userId);
  inflight = run;
  const clear = () => {
    if (inflight === run) inflight = null;
  };
  void run.then(clear, clear);
  return run;
}

/** The registration in progress, if any. The token event that our own token request causes
 * arrives while it runs; the listener waits for it and then finds nothing new. */
let inflight: Promise<unknown> | null = null;

async function registerNow(userId: string): Promise<Enabled> {
  const build = pushBuild();
  if (!build.configured) return "not_configured";
  try {
    if (!(await notificationPermission(false))) return "blocked";
    await ensureChannel();
    const device = await Notifications.getDevicePushTokenAsync();
    const native = device.data;
    if (typeof native !== "string" || !native) return "failed";
    const fcmId = await registerToken("fcm", native);
    if (!fcmId) return "failed";
    lastFcmToken = native;
    const ids = [fcmId];
    if (build.projectId) {
      try {
        // Handing over the native token keeps Expo from fetching it a second time.
        const expo = (
          await Notifications.getExpoPushTokenAsync({
            projectId: build.projectId,
            devicePushToken: device,
          })
        ).data;
        const expoId = await registerToken("expo", expo);
        if (expoId) ids.push(expoId);
      } catch {
        // The FCM registration above is enough for a server that sends through FCM.
      }
    }
    await rememberDevices(userId, ids);
    return "ok";
  } catch {
    return "failed";
  }
}

/** Firebase issues a new token now and then; tell the server about it (only for a person who
 * turned push on). The listener works with the token it is given. It never asks for one: on
 * Android that would fire this listener again, for ever. Returns the subscription to remove. */
export function watchTokenRefresh(userId: string): () => void {
  const subscription = Notifications.addPushTokenListener(({ data }) => {
    void (async () => {
      try {
        if (typeof data !== "string" || !data) return;
        if (inflight) await inflight.catch(() => undefined);
        if (data === lastFcmToken) return;
        if ((await getPreference(userId)) !== "on") return;
        if (!pushBuild().configured) return;
        const id = await registerToken("fcm", data);
        if (!id) return;
        lastFcmToken = data;
        if ((await getPreference(userId)) !== "on") {
          // Turned off while the call was in flight: take this phone off the server again.
          await unregisterDevice();
          return;
        }
        const stored = await storedDevices();
        const others = stored && stored.userId === userId ? stored.ids.slice(1) : [];
        await rememberDevices(userId, [id, ...others]);
      } catch {
        // A token that was not passed on is passed on at the next start.
      }
    })();
  });
  return () => subscription.remove();
}

/** Remove this phone from the server and forget it. Never throws; a failed call is cleaned up by
 * the server when the session ends (a device of a revoked session receives nothing). */
export async function unregisterDevice(): Promise<void> {
  try {
    lastFcmToken = null;
    const devices = await storedDevices();
    if (!devices) return;
    await SecureStore.deleteItemAsync(DEVICE);
    for (const id of devices.ids) {
      try {
        await call(notificationsDevicesDelete({ path: { device_id: id } }));
      } catch {
        // See above.
      }
    }
  } catch {
    // See above.
  }
}

/** The person agreed (in the app and, if needed, in the system question): turn push on. */
export async function enablePush(userId: string): Promise<Enabled> {
  const build = pushBuild();
  if (!build.configured) return "not_configured";
  if (!(await notificationPermission(true))) {
    await setPreference(userId, "off");
    return "blocked";
  }
  await setPreference(userId, "on");
  return registerDevice(userId);
}

export async function disablePush(userId: string): Promise<void> {
  await setPreference(userId, "off");
  await unregisterDevice();
}

/** On sign-in and app start: refresh the registration of a person who turned push on. */
export async function syncRegistration(userId: string): Promise<Enabled | "off"> {
  if ((await getPreference(userId)) !== "on") return "off";
  return registerDevice(userId);
}

// --- messages -----------------------------------------------------------------------------------

/** Show a message that arrives while the app is open as an ordinary banner. */
export function installForegroundHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/** The app screen a push message opens: its link when that is an app path the app knows, else
 * the notification list. A link is data from the network; only known routes are followed. */
export function routeForPush(data: unknown): string {
  const link = (data as { link?: unknown } | null)?.link;
  if (typeof link === "string" && link.startsWith("/") && !link.startsWith("//")) {
    const route = routeForLink(link);
    if (route) return route;
  }
  return "/notifications";
}
