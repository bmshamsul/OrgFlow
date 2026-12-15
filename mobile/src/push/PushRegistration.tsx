/** Keeps this phone registered for push while a person is signed in, asks once (with an
 * explanation) right after the person lands on Home, and opens the screen of a message that was tapped. Renders only
 * the explanation dialog. */
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";

import { useSession } from "../SessionContext";
import { pushFeatureOn } from "../features";
import { useUnread } from "../notifications/Unread";
import { t } from "../strings";
import { ConfirmDialog } from "../ui/forms";
import {
  enablePush,
  getPreference,
  permissionState,
  installForegroundHandler,
  pushBuild,
  routeForPush,
  setPreference,
  syncRegistration,
  watchTokenRefresh,
} from "./push";

/** Time given to Home to render before the explanation covers it. */
export const ASK_DELAY_MS = 1000;

export function PushRegistration() {
  const { me } = useSession();
  const userId = me?.user.id ?? "";
  const featureOn = pushFeatureOn(me);
  const { refresh } = useUnread();
  const [asking, setAsking] = useState(false);
  const handled = useRef<string | null>(null);

  // Taps: a message tapped while the app runs, and the one that started the app.
  useEffect(() => {
    if (!userId) return undefined;
    installForegroundHandler();
    const open = (response: Notifications.NotificationResponse | null) => {
      const id = response?.notification.request.identifier ?? null;
      if (!response || !id || handled.current === id) return;
      handled.current = id;
      router.push(routeForPush(response.notification.request.content.data) as never);
    };
    const tapped = Notifications.addNotificationResponseReceivedListener(open);
    const arrived = Notifications.addNotificationReceivedListener(() => refresh());
    try {
      open(Notifications.getLastNotificationResponse());
    } catch {
      // No earlier tap to follow.
    }
    return () => {
      tapped.remove();
      arrived.remove();
    };
  }, [userId, refresh]);

  // A new token from Firebase is registered again.
  useEffect(() => {
    if (!userId || !featureOn || !pushBuild().configured) return undefined;
    return watchTokenRefresh(userId);
  }, [userId, featureOn]);

  // Registration: refresh it on sign-in and start. A person who has not decided yet (no stored
  // choice) gets the explanation once, a moment after Home appears, then the system question. When
  // Android no longer asks (denied for good) the explanation is skipped; Me explains and links to
  // the app's settings.
  useEffect(() => {
    if (!userId || !featureOn || !pushBuild().configured) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const preference = await getPreference(userId);
      if (cancelled) return;
      if (preference === "on") {
        void syncRegistration(userId);
      } else if (preference === null && (await permissionState()) !== "blocked") {
        if (cancelled) return;
        timer = setTimeout(() => {
          if (!cancelled) setAsking(true);
        }, ASK_DELAY_MS);
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [userId, featureOn]);

  return (
    <ConfirmDialog
      visible={asking}
      title={t("pushAskTitle")}
      body={t("pushAskBody")}
      confirmLabel={t("pushAskAllow")}
      onConfirm={() => {
        setAsking(false);
        void enablePush(userId);
      }}
      onCancel={() => {
        setAsking(false);
        void setPreference(userId, "off");
      }}
      testID="push-ask"
    />
  );
}
