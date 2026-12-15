/** Push notifications on this phone (DR-07), through the Expo push service.
 *
 * What the phone does: ask the system for permission (after the app's own explanation), get an Expo
 * push token, tell the OrgFlow server about it, and tell the server again when the person signs out
 * or turns push off. The server sends; a message only says "you have a new notification" (or the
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

/** What the build offers: the project that issues tokens, and whether the credentials are in. */
export function pushBuild(): { projectId: string | null; configured: boolean } {
  const extra = (Constants.expoConfig?.extra ?? {}) as {
    eas?: { projectId?: unknown };
    pushConfigured?: unknown;
  };
  const projectId = typeof extra.eas?.projectId === "string" ? extra.eas.projectId : null;
  return { projectId, configured: Boolean(projectId) && extra.pushConfigured === true };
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

/** How many times the signed-in app was opened by this person (the first explanation waits for
 * the second open, so the first thing a person sees is not a permission question). */
export async function countOpen(userId: string): Promise<number> {
  try {
    const before = Number.parseInt(
      (await SecureStore.getItemAsync(key("opens", userId))) ?? "0",
      10,
    );
    const next = (Number.isFinite(before) ? before : 0) + 1;
    await SecureStore.setItemAsync(key("opens", userId), String(next));
    return next;
  } catch {
    return 0;
  }
}

const DEVICE = "orgflow.push.device";

async function storedDevice(): Promise<{ id: string; userId: string } | null> {
  try {
    const text = await SecureStore.getItemAsync(DEVICE);
    const parsed = text ? (JSON.parse(text) as { id?: unknown; userId?: unknown }) : null;
    return parsed && typeof parsed.id === "string" && typeof parsed.userId === "string"
      ? { id: parsed.id, userId: parsed.userId }
      : null;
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

/** Get this phone's token and register it with the server (also refreshes an existing entry). */
export async function registerDevice(userId: string): Promise<Enabled> {
  const build = pushBuild();
  if (!build.configured || !build.projectId) return "not_configured";
  try {
    if (!(await notificationPermission(false))) return "blocked";
    await ensureChannel();
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: build.projectId })).data;
    const result = await call(
      notificationsDevicesRegister({
        body: { expo_token: token, platform: APP_PLATFORM, app_version: APP_VERSION },
      }),
    );
    if (!result.ok) return "failed";
    await SecureStore.setItemAsync(DEVICE, JSON.stringify({ id: result.data.id, userId }));
    return "ok";
  } catch {
    return "failed";
  }
}

/** Remove this phone from the server and forget it. Never throws; a failed call is cleaned up by
 * the server when the session ends (a device of a revoked session receives nothing). */
export async function unregisterDevice(): Promise<void> {
  try {
    const device = await storedDevice();
    if (!device) return;
    await SecureStore.deleteItemAsync(DEVICE);
    await call(notificationsDevicesDelete({ path: { device_id: device.id } }));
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
