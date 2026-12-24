import {
  authLogin,
  authPasswordChange,
  authPasswordResetConfirm,
  authPasswordResetRequest,
  systemInfo,
  twoStepVerify,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CircleCheck, KeyRound, LogIn, Mail, ShieldCheck } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router";

import { ApiError, call } from "../api";
import markImage from "../assets/brand/mark-512.png";
import wordmark from "../assets/brand/wordmark.png";
import wordmarkDark from "../assets/brand/wordmark-dark.png";
import { useToast } from "../components/Toast";
import { TwoStepSetup } from "../components/TwoStep";
import { Button, ErrorBanner, Notice, SectionCard, TextField, fieldError } from "../components/ui";
import { useSession } from "../session";
import { t } from "../strings";

/** Self-service reset is offered only when the server has email (DR-18 a, ``/system/info``). */
function useResetByEmail(): boolean {
  const info = useQuery({
    queryKey: ["system-info"],
    queryFn: () => call(systemInfo()),
    staleTime: 60_000,
  });
  return Boolean(info.data?.auth_methods.includes("password_reset_email"));
}

/** Centred card shared by sign-in, forced password change, forgot and reset password. */
export function AuthFrame({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="auth-screen">
      <main id="main" className="auth-main" tabIndex={-1}>
        <div className="auth-card">
          <div className="auth-lockup">
            <img src={markImage} alt="" className="auth-lockup-mark" width={56} height={56} />
            <img
              src={wordmark}
              alt={t("appName")}
              width={900}
              height={221}
              className="auth-lockup-wordmark wordmark-light"
            />
            <img
              src={wordmarkDark}
              alt=""
              aria-hidden="true"
              width={900}
              height={221}
              className="auth-lockup-wordmark wordmark-dark"
            />
            <p className="auth-tagline">{t("tagline")}</p>
          </div>
          <h1 className="auth-title">{title}</h1>
          {subtitle ? <p className="auth-subtitle">{subtitle}</p> : null}
          {children}
        </div>
      </main>
    </div>
  );
}

export function Login() {
  const { refresh, notice, clearNotice } = useSession();
  const resetByEmail = useResetByEmail();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!email || !password) return;
    setBusy(true);
    setError(null);
    try {
      const result = await call(authLogin({ body: { email, password } }));
      setPassword("");
      if ("challenge" in result) {
        setChallenge(result.challenge); // the password was right; a code is the second step
        return;
      }
      clearNotice();
      await refresh();
    } catch (caught) {
      setPassword("");
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  if (challenge) {
    return (
      <SecondStep
        challenge={challenge}
        onSignedIn={async () => {
          clearNotice();
          await refresh();
        }}
        onBack={() => setChallenge(null)}
      />
    );
  }
  return (
    <AuthFrame title={t("signInTitle")} subtitle={t("signInSubtitle")}>
      {notice === "sessionEnded" ? <Notice>{t("sessionEnded")}</Notice> : null}
      <ErrorBanner error={error} />
      <form onSubmit={(e) => void submit(e)} noValidate className="form-stack">
        <TextField
          label={t("email")}
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={tried && !email ? t("enterEmail") : undefined}
          required
        />
        <TextField
          label={t("password")}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={tried && !password ? t("enterPassword") : undefined}
          required
        />
        <Button kind="primary" type="submit" icon={LogIn} className="button-block" busy={busy}>
          {busy ? t("signingIn") : t("signIn")}
        </Button>
      </form>
      {resetByEmail ? (
        <p className="auth-footnote">
          <Link to="/forgot-password">{t("forgotPasswordEmail")}</Link>
        </p>
      ) : (
        <p className="auth-footnote muted">{t("forgotPassword")}</p>
      )}
    </AuthFrame>
  );
}

/** The second sign-in step: the six-digit code, or a recovery code. */
function SecondStep({
  challenge,
  onSignedIn,
  onBack,
}: {
  challenge: string;
  onSignedIn: () => Promise<void>;
  onBack: () => void;
}) {
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await call(
        twoStepVerify({
          body: useRecovery ? { challenge, recovery_code: code } : { challenge, code },
        }),
      );
      await onSignedIn();
    } catch (caught) {
      setCode("");
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  const expired = error instanceof ApiError && error.code === "TWO_STEP_CHALLENGE_INVALID";
  return (
    <AuthFrame
      title={t("tsSignInTitle")}
      subtitle={useRecovery ? t("tsSignInRecoveryHelp") : t("tsSignInHelp")}
    >
      <ErrorBanner error={error} />
      {expired ? null : (
        <form onSubmit={(e) => void submit(e)} noValidate className="form-stack">
          <TextField
            label={useRecovery ? t("tsRecoveryCode") : t("tsCode")}
            inputMode={useRecovery ? "text" : "numeric"}
            autoComplete={useRecovery ? "off" : "one-time-code"}
            spellCheck={false}
            maxLength={useRecovery ? 20 : 7}
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={tried && !code.trim() ? t("enterCode") : undefined}
            required
          />
          <Button
            kind="primary"
            type="submit"
            icon={ShieldCheck}
            className="button-block"
            busy={busy}
          >
            {t("tsContinue")}
          </Button>
          <Button
            kind="ghost"
            onClick={() => {
              setUseRecovery(!useRecovery);
              setCode("");
              setError(null);
            }}
          >
            {useRecovery ? t("tsUseApp") : t("tsUseRecovery")}
          </Button>
        </form>
      )}
      <p className="auth-footnote">
        <Button kind="ghost" icon={ArrowLeft} onClick={onBack}>
          {t("tsBack")}
        </Button>
      </p>
    </AuthFrame>
  );
}

/** A holder of a sensitive level whose organization requires two-step: set it up first. */
export function ForcedTwoStepSetup() {
  const { signOut, refresh } = useSession();
  return (
    <AuthFrame title={t("tsRequiredTitle")} subtitle={t("tsRequiredHelp")}>
      <TwoStepSetup onFinished={() => void refresh()} />
      <p className="auth-footnote">
        <Button kind="ghost" onClick={() => void signOut()}>
          {t("signOut")}
        </Button>
      </p>
    </AuthFrame>
  );
}

function PasswordFields({
  next,
  repeat,
  setNext,
  setRepeat,
  error,
  mismatch,
  tried = false,
}: {
  tried?: boolean;
  next: string;
  repeat: string;
  setNext: (value: string) => void;
  setRepeat: (value: string) => void;
  error: unknown;
  mismatch: boolean;
}) {
  return (
    <>
      <TextField
        label={t("newPassword")}
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        error={
          fieldError(error, "new_password") ?? (tried && !next ? t("enterNewPassword") : undefined)
        }
      />
      <TextField
        label={t("repeatPassword")}
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChange={(e) => setRepeat(e.target.value)}
        error={
          mismatch ? t("passwordMismatch") : tried && !repeat ? t("enterRepeatPassword") : undefined
        }
      />
    </>
  );
}

export function PasswordForm({ forced }: { forced: boolean }) {
  const { refresh } = useSession();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [mismatch, setMismatch] = useState(false);
  const [tried, setTried] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    setMismatch(!!repeat && next !== repeat);
    if (!current || !next || !repeat || next !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await call(authPasswordChange({ body: { current_password: current, new_password: next } }));
      toast(t("passwordChanged"));
      setCurrent("");
      setNext("");
      setRepeat("");
      await refresh();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form onSubmit={(e) => void submit(e)} noValidate className="form-stack">
      {forced ? <Notice>{t("changePasswordRequired")}</Notice> : null}
      <ErrorBanner error={error} />
      <TextField
        label={t("currentPassword")}
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        error={
          fieldError(error, "current_password") ??
          (tried && !current ? t("enterCurrentPassword") : undefined)
        }
      />
      <PasswordFields
        next={next}
        repeat={repeat}
        setNext={setNext}
        setRepeat={setRepeat}
        error={error}
        mismatch={mismatch}
        tried={tried}
      />
      <div className="form-actions">
        <Button kind="primary" type="submit" icon={KeyRound} busy={busy}>
          {busy ? t("saving") : t("save")}
        </Button>
      </div>
    </form>
  );
  if (forced) return form;
  return (
    <SectionCard title={t("changePasswordTitle")} description={t("changePasswordHelp")}>
      {form}
    </SectionCard>
  );
}

export function ForcedPasswordChange() {
  const { signOut } = useSession();
  return (
    <AuthFrame title={t("changePasswordTitle")}>
      <PasswordForm forced />
      <p className="auth-footnote">
        <Button kind="ghost" onClick={() => void signOut()}>
          {t("signOut")}
        </Button>
      </p>
    </AuthFrame>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!email.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await call(authPasswordResetRequest({ body: { email } }));
      setSent(true); // the same answer whether or not the account exists
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("resetRequestTitle")} subtitle={sent ? undefined : t("resetRequestHelp")}>
      {sent ? (
        <Notice>{t("resetSent")}</Notice>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate className="form-stack">
          <ErrorBanner error={error} />
          <TextField
            label={t("email")}
            type="email"
            autoComplete="username"
            spellCheck={false}
            autoCapitalize="none"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={tried && !email.trim() ? t("enterEmail") : undefined}
          />
          <Button kind="primary" type="submit" icon={Mail} className="button-block" busy={busy}>
            {t("sendResetLink")}
          </Button>
        </form>
      )}
      <p className="auth-footnote">
        <Link className="link-with-icon" to="/">
          <ArrowLeft size={16} aria-hidden="true" />
          {t("backToSignIn")}
        </Link>
      </p>
    </AuthFrame>
  );
}

/** The emailed link carries the token in the URL fragment, so it never reaches server logs. */
export function ResetPassword() {
  const token = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token") ?? "";
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [tried, setTried] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    setMismatch(!!repeat && next !== repeat);
    if (!next || !repeat || next !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await call(authPasswordResetConfirm({ body: { token, new_password: next } }));
      setDone(true);
      // Remove the used token from the address bar and history.
      window.history.replaceState(null, "", window.location.pathname);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthFrame title={t("resetTitle")}>
      {done ? (
        <div className="auth-done">
          <span className="icon-circle icon-circle-success">
            <CircleCheck size={22} aria-hidden="true" />
          </span>
          <Notice>{t("resetDone")}</Notice>
        </div>
      ) : !token ? (
        <Notice>{t("resetMissingToken")}</Notice>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate className="form-stack">
          <ErrorBanner error={error} />
          {fieldError(error, "token") ? (
            <small className="field-error" role="alert">
              {fieldError(error, "token")}
            </small>
          ) : null}
          <PasswordFields
            next={next}
            repeat={repeat}
            setNext={setNext}
            setRepeat={setRepeat}
            error={error}
            mismatch={mismatch}
            tried={tried}
          />
          <Button kind="primary" type="submit" icon={KeyRound} className="button-block" busy={busy}>
            {t("save")}
          </Button>
        </form>
      )}
      <p className="auth-footnote">
        <Link className="link-with-icon" to="/">
          <ArrowLeft size={16} aria-hidden="true" />
          {t("backToSignIn")}
        </Link>
      </p>
    </AuthFrame>
  );
}
