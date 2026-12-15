/** Keeps this phone registered for push while a person is signed in, asks once (with an
 * explanation) on the second open, and opens the screen of a message that was tapped. Renders only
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
  countOpen,
  enablePush,
  getPreference,
  installForegroundHandler,
  pushBuild,
  routeForPush,
  setPreference,
  syncRegistration,
  watchTokenRefresh,
} from "./push";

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

  // Registration: refresh it on sign-in and start; ask once, on the second open.
  useEffect(() => {
    if (!userId || !featureOn || !pushBuild().configured) return;
    let cancelled = false;
    void (async () => {
      const opens = await countOpen(userId);
      const preference = await getPreference(userId);
      if (cancelled) return;
      if (preference === "on") void syncRegistration(userId);
      else if (preference === null && opens >= 2) setAsking(true);
    })();
    return () => {
      cancelled = true;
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
