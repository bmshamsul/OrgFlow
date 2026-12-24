import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useSessionManager } from "../SessionContext";
import type { FieldError } from "../session";
import { t } from "../strings";
import { AuthFrame, Button, ErrorText, Screen, SectionCard, Snackbar, TextField } from "../ui";

/** Change password; used for the forced change after a reset and from the profile. */
export function PasswordForm({ forced, onDone }: { forced: boolean; onDone?: () => void }) {
  const manager = useSessionManager();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [done, setDone] = useState(false);
  const [tried, setTried] = useState(false);

  async function submit() {
    setTried(true);
    if (!current || !next || !repeat) return;
    if (next !== repeat) {
      setErrors([{ field: "confirm", code: "MISMATCH", message: t("passwordMismatch") }]);
      return;
    }
    setBusy(true);
    setErrors([]);
    const result = await manager.changePassword(current, next);
    setBusy(false);
    if (result.ok) {
      setDone(true);
      setCurrent("");
      setNext("");
      setRepeat("");
      onDone?.();
    } else {
      setErrors(
        result.details.length
          ? result.details
          : [{ field: null, code: result.code, message: t("loadFailed") }],
      );
    }
  }

  const form = (
    <>
      <TextField
        label={t("currentPassword")}
        value={current}
        onChangeText={setCurrent}
        secureTextEntry
        autoComplete="current-password"
        error={tried && !current ? t("enterCurrentPassword") : undefined}
        testID="current-password"
      />
      <TextField
        label={t("newPassword")}
        value={next}
        onChangeText={setNext}
        secureTextEntry
        autoComplete="new-password"
        error={tried && !next ? t("enterNewPassword") : undefined}
        testID="new-password"
      />
      <TextField
        label={t("confirmPassword")}
        value={repeat}
        onChangeText={setRepeat}
        secureTextEntry
        autoComplete="new-password"
        error={tried && !repeat ? t("enterRepeatPassword") : undefined}
        testID="repeat-password"
      />
      <ErrorText>{errors.map((e) => e.message).join("\n")}</ErrorText>
      <Button
        label={busy ? t("saving") : t("save")}
        busy={busy}
        onPress={() => void submit()}
        testID="save-password"
      />
    </>
  );

  if (forced) {
    return (
      <AuthFrame title={t("changePasswordTitle")} subtitle={t("changePasswordRequired")}>
        {form}
        <Button label={t("signOut")} kind="text" onPress={() => void manager.logout()} />
      </AuthFrame>
    );
  }
  return (
    <Screen
      overlay={
        <Snackbar
          message={done ? t("passwordChanged") : ""}
          onDismiss={() => setDone(false)}
          testID="password-changed"
        />
      }
    >
      <SectionCard>
        <View style={styles.form}>{form}</View>
      </SectionCard>
    </Screen>
  );
}

const styles = StyleSheet.create({ form: { gap: 16 } });
