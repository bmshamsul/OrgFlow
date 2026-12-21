import { authPasswordResetRequest } from "@orgflow/api-client";
import { Info, MailCheck, WifiOff } from "lucide-react-native";
import { useState } from "react";

import { messageForCode } from "../src/messages";
import { useSession, useSessionManager } from "../src/SessionContext";
import { t } from "../src/strings";
import { AuthFrame, Button, ErrorText, Notice, TextField } from "../src/ui";

const NOTICES = {
  revoked: "revokedNotice",
  expired: "expiredNotice",
  unreachable: "unreachableNotice",
} as const;

export default function Login() {
  const manager = useSessionManager();
  const { serverHost, notice, info } = useSession();
  const resetByEmail = Boolean(info?.auth_methods.includes("password_reset_email"));
  const [resetMessage, setResetMessage] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setBusy(true);
    setError("");
    const result = await manager.login(email, password);
    setBusy(false);
    if (!result.ok) {
      setPassword("");
      setError(messageForCode(result.code, result.retryAfter));
    }
  }

  async function requestReset() {
    setError("");
    setResetMessage("");
    if (!email) {
      setError(t("enterEmailFirst"));
      return;
    }
    try {
      const result = await authPasswordResetRequest({ body: { email } });
      // 202 whether or not the account exists (no enumeration); a 429 has its own message.
      if (result.response?.status === 429) setError(messageForCode("RATE_LIMITED"));
      else setResetMessage(t("resetSent"));
    } catch {
      setError(t("unreachableNotice"));
    }
  }

  return (
    <AuthFrame title={t("signInTitle")} subtitle={t("signInTo", { host: serverHost ?? "" })}>
      {notice ? (
        <Notice
          testID="notice"
          tone={notice === "unreachable" ? "danger" : "info"}
          icon={notice === "unreachable" ? WifiOff : Info}
        >
          {t(NOTICES[notice])}
        </Notice>
      ) : null}
      {notice === "unreachable" ? (
        <Button label={t("retry")} kind="outlined" onPress={() => void manager.start()} />
      ) : null}
      <TextField
        label={t("email")}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        testID="email"
      />
      <TextField
        label={t("password")}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        testID="password"
        onSubmitEditing={() => void submit()}
      />
      <ErrorText>{error}</ErrorText>
      <Button
        label={busy ? t("signingIn") : t("signIn")}
        busy={busy}
        disabled={!email || !password}
        onPress={() => void submit()}
        testID="sign-in"
      />
      {resetByEmail ? (
        <Button
          label={t("forgotPassword")}
          kind="text"
          onPress={() => void requestReset()}
          testID="forgot-password"
        />
      ) : null}
      {resetMessage ? (
        <Notice testID="reset-sent" icon={MailCheck}>
          {resetMessage}
        </Notice>
      ) : null}
      <Button
        label={t("useDifferentServer")}
        kind="text"
        onPress={() => void manager.changeServer()}
        testID="change-server"
      />
    </AuthFrame>
  );
}
