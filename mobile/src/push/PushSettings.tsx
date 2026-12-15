/** Me > Notifications on this phone: turn push on or off for this phone, and say why it cannot be
 * turned on (not set up in this build, switched off for the organization, blocked by the phone). */
import { useEffect, useState } from "react";
import { AppState, Linking, View } from "react-native";

import { useSession } from "../SessionContext";
import { pushFeatureOn } from "../features";
import { t } from "../strings";
import { space } from "../theme";
import { Button, ErrorText, SectionCard, Txt } from "../ui";
import { SwitchRow } from "../ui/forms";
import {
  disablePush,
  enablePush,
  getPreference,
  notificationPermission,
  permissionState,
  pushBuild,
  type Enabled,
} from "./push";

export function PushSettings() {
  const { me } = useSession();
  const userId = me?.user.id ?? "";
  const featureOn = pushFeatureOn(me);
  const configured = pushBuild().configured;
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState<Enabled | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);

  // Denied for good: only the app's system settings can allow notifications. Looked at again
  // whenever the person returns to the app (they may have changed it there).
  useEffect(() => {
    if (!userId || !featureOn || !configured) return undefined;
    let cancelled = false;
    const check = async () => {
      const state = await permissionState();
      if (cancelled) return;
      setBlocked(state === "blocked");
      if (state === "blocked") setOn(false);
    };
    void check();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void check();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [userId, featureOn, configured]);

  useEffect(() => {
    if (!userId || !featureOn || !configured) return;
    let cancelled = false;
    void (async () => {
      const preference = await getPreference(userId);
      // A switch that is on must agree with the phone's own permission.
      const allowed = preference === "on" ? await notificationPermission(false) : false;
      if (!cancelled) setOn(preference === "on" && allowed);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, featureOn, configured]);

  if (!me?.modules.some((m) => m.key === "notifications")) return null;

  async function change(next: boolean) {
    setBusy(true);
    setProblem(null);
    if (next) {
      const result = await enablePush(userId);
      setOn(result === "ok");
      if (result === "blocked") setBlocked((await permissionState()) === "blocked");
      if (result !== "ok") setProblem(result);
    } else {
      await disablePush(userId);
      setOn(false);
    }
    setBusy(false);
  }

  return (
    <SectionCard title={t("pushSection")} testID="section-push">
      <View style={{ gap: space.sm }}>
        {!featureOn ? (
          <Txt variant="secondary" tone="secondary" testID="push-off-org">
            {t("pushOffForOrganization")}
          </Txt>
        ) : !configured ? (
          <Txt variant="secondary" tone="secondary" testID="push-not-set-up">
            {t("pushNotSetUp")}
          </Txt>
        ) : (
          <>
            <SwitchRow
              label={t("pushSwitch")}
              help={t("pushSwitchHelp")}
              value={on}
              onChange={(value) => {
                if (!busy) void change(value);
              }}
              testID="push-switch"
            />
            {blocked ? (
              <View style={{ gap: space.sm }}>
                <ErrorText testID="push-blocked-settings">{t("pushBlockedSettings")}</ErrorText>
                <Button
                  label={t("pushOpenSettings")}
                  kind="tonal"
                  onPress={() => void Linking.openSettings()}
                  testID="push-open-settings"
                />
              </View>
            ) : problem === "blocked" ? (
              <ErrorText testID="push-blocked">{t("pushBlocked")}</ErrorText>
            ) : problem ? (
              <ErrorText testID="push-failed">{t("pushFailed")}</ErrorText>
            ) : null}
          </>
        )}
      </View>
    </SectionCard>
  );
}
