import {
  authLogin,
  authPasswordChange,
  authPasswordResetConfirm,
  authPasswordResetRequest,
  systemInfo,
} from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { call } from "../api";
import { Button, ErrorBanner, Field, Notice, fieldError } from "../components/ui";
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

export function Login() {
  const { refresh, notice, clearNotice } = useSession();
  const resetByEmail = useResetByEmail();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await call(authLogin({ body: { email, password } }));
      clearNotice();
      await refresh();
    } catch (caught) {
      setPassword("");
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="auth">
      <h1>{t("signInTitle")}</h1>
      {notice === "sessionEnded" ? <Notice>{t("sessionEnded")}</Notice> : null}
      <ErrorBanner error={error} />
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label={t("email")}
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <Field
          label={t("password")}
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <Button kind="primary" type="submit" busy={busy} disabled={!email || !password}>
          {busy ? t("signingIn") : t("signIn")}
        </Button>
      </form>
      {resetByEmail ? (
        <p>
          <Link to="/forgot-password">{t("forgotPasswordEmail")}</Link>
        </p>
      ) : (
        <p className="muted">{t("forgotPassword")}</p>
      )}
    </main>
  );
}

export function PasswordForm({ forced }: { forced: boolean }) {
  const { refresh } = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [mismatch, setMismatch] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMismatch(next !== repeat);
    if (next !== repeat) return;
    setBusy(true);
    setError(null);
    try {
      await call(authPasswordChange({ body: { current_password: current, new_password: next } }));
      setDone(true);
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

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="card">
      <h2>{t("changePasswordTitle")}</h2>
      {forced ? <Notice>{t("changePasswordRequired")}</Notice> : null}
      {done ? <Notice>{t("passwordChanged")}</Notice> : null}
      <ErrorBanner error={error} />
      <Field
        label={t("currentPassword")}
        type="password"
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        error={fieldError(error, "current_password")}
      />
      <Field
        label={t("newPassword")}
        type="password"
        autoComplete="new-password"
        value={next}
        onChange={(e) => setNext(e.target.value)}
        error={fieldError(error, "new_password")}
      />
      <Field
        label={t("repeatPassword")}
        type="password"
        autoComplete="new-password"
        value={repeat}
        onChange={(e) => setRepeat(e.target.value)}
        error={mismatch ? t("passwordMismatch") : undefined}
      />
      <Button kind="primary" type="submit" busy={busy} disabled={!current || !next || !repeat}>
        {busy ? t("saving") : t("save")}
      </Button>
    </form>
  );
}

export function ForcedPasswordChange() {
  const { signOut } = useSession();
  return (
    <main id="main" className="auth">
      <PasswordForm forced />
      <Button onClick={() => void signOut()}>{t("signOut")}</Button>
    </main>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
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
    <main id="main" className="auth">
      <h1>{t("resetRequestTitle")}</h1>
      {sent ? (
        <Notice>{t("resetSent")}</Notice>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <p className="muted">{t("resetRequestHelp")}</p>
          <ErrorBanner error={error} />
          <Field
            label={t("email")}
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button kind="primary" type="submit" busy={busy} disabled={!email}>
            {t("sendResetLink")}
          </Button>
        </form>
      )}
      <p>
        <Link to="/">{t("backToSignIn")}</Link>
      </p>
    </main>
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    setMismatch(next !== repeat);
    if (next !== repeat) return;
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
    <main id="main" className="auth">
      <h1>{t("resetTitle")}</h1>
      {done ? (
        <Notice>{t("resetDone")}</Notice>
      ) : !token ? (
        <Notice>{t("resetMissingToken")}</Notice>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate>
          <ErrorBanner error={error} />
          <small className="field-error" role="alert">
            {fieldError(error, "token")}
          </small>
          <Field
            label={t("newPassword")}
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={fieldError(error, "new_password")}
          />
          <Field
            label={t("repeatPassword")}
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            error={mismatch ? t("passwordMismatch") : undefined}
          />
          <Button kind="primary" type="submit" busy={busy} disabled={!next || !repeat}>
            {t("save")}
          </Button>
        </form>
      )}
      <p>
        <Link to="/">{t("backToSignIn")}</Link>
      </p>
    </main>
  );
}
