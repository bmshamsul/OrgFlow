import { authPasswordResetRequest } from "@orgflow/api-client";
import { Info, MailCheck, WifiOff } from "lucide-react-native";
import { useRef, useState, type ComponentRef } from "react";
import type { TextInput } from "react-native";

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
  const [challenge, setChallenge] = useState<string | null>(null);
  const [factor, setFactor] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [tried, setTried] = useState(false);
  const [triedFactor, setTriedFactor] = useState(false);
  const passwordField = useRef<ComponentRef<typeof TextInput> | null>(null);

  async function submit() {
    setTried(true);
    if (!email.trim() || !password) return;
    setBusy(true);
    setError("");
    const result = await manager.login(email, password);
    setBusy(false);
    setPassword("");
    if (!result.ok) setError(messageForCode(result.code, result.retryAfter));
    else if ("twoStep" in result) setChallenge(result.twoStep.challenge);
  }

  async function verify() {
    if (!challenge) return;
    setTriedFactor(true);
    if (!factor.trim()) return;
    setBusy(true);
    setError("");
    const result = await manager.verifyTwoStep(
      challenge,
      useRecovery ? { recoveryCode: factor } : { code: factor },
    );
    setBusy(false);
    if (result.ok) return;
    setFactor("");
    if (result.code === "TWO_STEP_CHALLENGE_INVALID") {
      setChallenge(null); // expired, used up or too many tries: sign in again
      setError(t("tsExpired"));
    } else if (result.code === "INVALID_TWO_STEP_CODE") setError(t("tsWrongCode"));
    else setError(messageForCode(result.code, result.retryAfter));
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

  if (challenge) {
    return (
      <AuthFrame
        title={t("tsSignInTitle")}
        subtitle={useRecovery ? t("tsSignInRecoveryHelp") : t("tsSignInHelp")}
      >
        <TextField
          label={useRecovery ? t("tsRecoveryCode") : t("tsCode")}
          value={factor}
          onChangeText={setFactor}
          keyboardType={useRecovery ? "default" : "number-pad"}
          autoCapitalize="none"
          autoComplete={useRecovery ? "off" : "one-time-code"}
          maxLength={useRecovery ? 20 : 7}
          error={triedFactor && !factor.trim() ? t("enterCode") : undefined}
          testID="two-step-factor"
          returnKeyType="go"
          onSubmitEditing={() => void verify()}
        />
        <ErrorText>{error}</ErrorText>
        <Button
          label={t("tsContinue")}
          busy={busy}
          onPress={() => void verify()}
          testID="two-step-continue"
        />
        <Button
          label={useRecovery ? t("tsUseApp") : t("tsUseRecovery")}
          kind="text"
          onPress={() => {
            setUseRecovery(!useRecovery);
            setFactor("");
            setError("");
          }}
          testID="two-step-switch"
        />
        <Button
          label={t("tsBack")}
          kind="text"
          onPress={() => {
            setChallenge(null);
            setFactor("");
            setError("");
          }}
          testID="two-step-back"
        />
      </AuthFrame>
    );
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
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={() => passwordField.current?.focus()}
        error={tried && !email.trim() ? t("enterEmail") : undefined}
        testID="email"
      />
      <TextField
        label={t("password")}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        returnKeyType="go"
        inputRef={passwordField}
        error={tried && !password ? t("enterPassword") : undefined}
        testID="password"
        onSubmitEditing={() => void submit()}
      />
      <ErrorText>{error}</ErrorText>
      <Button
        label={busy ? t("signingIn") : t("signIn")}
        busy={busy}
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
