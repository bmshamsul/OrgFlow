import { useState } from "react";

import { useSessionManager } from "../SessionContext";
import type { FieldError } from "../session";
import { t } from "../strings";
import { Body, Button, ErrorText, Field, Screen, Title } from "../ui";

/** Change password; used for the forced change after a reset and from the profile. */
export function PasswordForm({ forced, onDone }: { forced: boolean; onDone?: () => void }) {
  const manager = useSessionManager();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [done, setDone] = useState(false);

  async function submit() {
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

  return (
    <Screen>
      <Title>{t("changePasswordTitle")}</Title>
      {forced ? <Body>{t("changePasswordRequired")}</Body> : null}
      {done ? <Body testID="password-changed">{t("passwordChanged")}</Body> : null}
      <Field
        label={t("currentPassword")}
        value={current}
        onChangeText={setCurrent}
        secureTextEntry
        testID="current-password"
      />
      <Field
        label={t("newPassword")}
        value={next}
        onChangeText={setNext}
        secureTextEntry
        testID="new-password"
      />
      <Field
        label={t("confirmPassword")}
        value={repeat}
        onChangeText={setRepeat}
        secureTextEntry
        testID="repeat-password"
      />
      <ErrorText>{errors.map((e) => e.message).join("\n")}</ErrorText>
      <Button
        label={busy ? t("saving") : t("save")}
        busy={busy}
        disabled={!current || !next || !repeat}
        onPress={() => void submit()}
        testID="save-password"
      />
      {forced ? (
        <Button label={t("signOut")} kind="secondary" onPress={() => void manager.logout()} />
      ) : null}
    </Screen>
  );
}
