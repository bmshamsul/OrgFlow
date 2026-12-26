import {
  roleAssignmentsCreate,
  usersActivate,
  usersCreate,
  usersDeactivate,
  usersGet,
  usersResetPassword,
  type Employee,
} from "@orgflow/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, LockKeyhole, UserCheck, UserPlus, UserX, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { ApiError, call } from "../api";
import { Combobox } from "../components/Combobox";
import { ConfirmDialog } from "../components/Dialog";
import { OneTimePassword } from "../components/OneTimePassword";
import { useToast } from "../components/Toast";
import {
  ActivePill,
  Button,
  DetailList,
  EmptyState,
  ErrorBanner,
  Loading,
  Notice,
  RelativeTime,
  SectionCard,
  StatusPill,
  TextField,
  fieldError,
} from "../components/ui";
import { roleOptions, useRoles, useSensitiveLevels } from "../data";
import { can, isOwner } from "../permissions";
import { useSession } from "../session";
import { t } from "../strings";
import { FullAccess } from "../components/FullAccess";
import { Assignments } from "./Users";
import { FormProblem, useFormGuard } from "../components/formFocus";

/** Several access levels: pick from the list, each becomes a removable chip. */
function LevelPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const { me } = useSession();
  const roles = useRoles();
  const lockedLevels = useSensitiveLevels(roles.data, isOwner(me));
  const options = roleOptions(roles.data, isOwner(me), lockedLevels);
  const names = new Map(options.map((o) => [o.value, o.label]));
  return (
    <div className="level-picker">
      <Combobox
        label={t("accessLevelPick")}
        hint={t("accessLevelPickHelp")}
        value=""
        options={options.filter((o) => !value.includes(o.value))}
        placeholder={t("choose")}
        onChange={(id) => id && onChange([...value, id])}
      />
      {value.length > 0 ? (
        <ul className="chip-row" aria-label={t("accessLevelsHeading")}>
          {value.map((id) => (
            <li key={id} className="chip chip-primary chip-removable">
              {names.get(id) ?? id}
              <button
                type="button"
                className="chip-remove"
                aria-label={t("removeAccessLevel", { name: names.get(id) ?? id })}
                onClick={() => onChange(value.filter((x) => x !== id))}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The Access tab of an employee profile: can this person sign in, and with what access. */
export function AccessTab({ employee }: { employee: Employee }) {
  const formGuard = useFormGuard();
  const { me } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const userId = employee.user_id ?? null;
  const canCreate = can(me, "accounts.user.create");
  const canAssign = can(me, "accounts.user.assign_role");
  const self = me?.user.id === userId;
  const [email, setEmail] = useState(employee.work_email);
  const [levels, setLevels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [partial, setPartial] = useState<string | null>(null);
  const [issued, setIssued] = useState<{ title: string; password: string; email: string } | null>(
    null,
  );
  const [pending, setPending] = useState<"reset" | "deactivate" | null>(null);

  const account = useQuery({
    queryKey: ["user", userId],
    queryFn: () => call(usersGet({ path: { user_id: userId ?? "" } })),
    enabled: Boolean(userId),
    retry: false,
  });
  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["employee", employee.id] });
    await queryClient.invalidateQueries({ queryKey: ["users"] });
    await queryClient.invalidateQueries({ queryKey: ["user", userId] });
    await queryClient.invalidateQueries({ queryKey: ["assignments"] });
  };

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    if (
      !formGuard.check([
        [!!email.trim(), t("needEmail")],
        [!canAssign || levels.length > 0, t("needLevel")],
      ])
    )
      return;
    setBusy(true);
    setError(null);
    setPartial(null);
    try {
      const made = await call(
        usersCreate({
          body: { email, display_name: employee.full_name, employee_id: employee.id },
        }),
      );
      setIssued({
        title: t("oneTimePassword"),
        password: made.temporary_password,
        email: made.user.email,
      });
      if (canAssign) {
        try {
          for (const roleId of levels)
            await call(roleAssignmentsCreate({ body: { user_id: made.user.id, role_id: roleId } }));
        } catch (caught) {
          setPartial(caught instanceof ApiError ? caught.text : t("error.UNKNOWN"));
        }
      }
      toast(t("accessCreated"));
      await refresh();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  async function run(action: () => Promise<void>, message: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      toast(message);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ["employees"] });
    } catch (caught) {
      setError(caught);
    } finally {
      setPending(null);
      setBusy(false);
    }
  }

  const callout = issued ? (
    <SectionCard>
      <OneTimePassword password={issued.password} email={issued.email} title={issued.title} />
      <div className="form-actions form-actions-end">
        <Button onClick={() => setIssued(null)}>{t("close")}</Button>
      </div>
    </SectionCard>
  ) : null;

  if (!userId) {
    return (
      <div className="tab-stack">
        {callout}
        {partial ? <Notice>{t("accessLevelNotGivenBody", { reason: partial })}</Notice> : null}
        <SectionCard>
          <EmptyState
            icon={LockKeyhole}
            title={t("cannotSignIn")}
            body={canCreate ? t("cannotSignInBody") : undefined}
          />
        </SectionCard>
        {canCreate ? (
          <SectionCard title={t("giveAccessTitle")}>
            <form noValidate className="form-stack" onSubmit={(e) => void createAccount(e)}>
              <ErrorBanner error={error} />
              <div className="form-grid">
                <TextField
                  label={t("accountEmail")}
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  error={fieldError(error, "email")}
                />
                {canAssign ? <LevelPicker value={levels} onChange={setLevels} /> : null}
              </div>
              <FormProblem problem={formGuard.problem} />
              <div className="form-actions form-actions-end">
                <Button kind="primary" type="submit" icon={UserPlus} busy={busy}>
                  {t("giveAccess")}
                </Button>
              </div>
            </form>
          </SectionCard>
        ) : null}
      </div>
    );
  }

  const u = account.data;
  // ``can_manage`` (server): the Owner, sensitive-level and Administrator rules allow this.
  const canReset = can(me, "accounts.user.reset_password") && !self && u?.can_manage === true;
  const canActivate = can(me, "accounts.user.activate") && !self && u?.can_manage === true;
  return (
    <div className="tab-stack">
      {callout}
      {partial ? <Notice>{t("accessLevelNotGivenBody", { reason: partial })}</Notice> : null}
      <ErrorBanner error={error ?? account.error} />
      {account.isPending ? (
        <Loading />
      ) : u ? (
        <SectionCard
          title={t("accountDetails")}
          actions={
            <Link to={`/users/${u.id}`} className="link-with-icon">
              {t("openAccount")}
            </Link>
          }
        >
          <DetailList
            rows={[
              { label: t("accountEmail"), value: u.email },
              {
                label: t("status"),
                value: u.is_active ? (
                  <ActivePill active />
                ) : (
                  <StatusPill tone="neutral">{t("accessInactive")}</StatusPill>
                ),
              },
              {
                label: t("lastSignIn"),
                value: u.last_login_at ? (
                  <RelativeTime value={u.last_login_at} />
                ) : (
                  <span className="muted">{t("neverSignedInYet")}</span>
                ),
              },
              ...(u.must_change_password
                ? [{ label: t("mustChangePassword"), value: t("mustChangeAtSignIn") }]
                : []),
            ]}
          />
          {canReset || canActivate ? (
            <div className="form-actions section-actions">
              {canReset ? (
                <Button icon={KeyRound} onClick={() => setPending("reset")}>
                  {t("resetPassword")}
                </Button>
              ) : null}
              {canActivate ? (
                u.is_active ? (
                  <Button kind="danger" icon={UserX} onClick={() => setPending("deactivate")}>
                    {t("deactivateAccount")}
                  </Button>
                ) : (
                  <Button
                    icon={UserCheck}
                    onClick={() =>
                      void run(async () => {
                        await call(usersActivate({ path: { user_id: u.id } }));
                      }, t("userReactivated"))
                    }
                  >
                    {t("reactivateAccount")}
                  </Button>
                )
              ) : null}
            </div>
          ) : null}
        </SectionCard>
      ) : null}
      <Assignments userId={userId} self={self} />
      {can(me, "accounts.role.view") ? <FullAccess userId={userId} /> : null}
      <ConfirmDialog
        open={pending === "deactivate"}
        danger
        title={t("deactivateUserTitle", { name: employee.full_name })}
        body={t("deactivateUserBody")}
        confirmLabel={t("deactivateAccount")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(async () => {
            await call(usersDeactivate({ path: { user_id: userId } }));
          }, t("userDeactivated"))
        }
      />
      <ConfirmDialog
        open={pending === "reset"}
        title={t("resetPasswordTitle", { name: employee.full_name })}
        body={t("resetPasswordBody")}
        confirmLabel={t("resetPassword")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(async () => {
            const result = await call(usersResetPassword({ path: { user_id: userId } }));
            setIssued({
              title: t("newOneTimePassword"),
              password: result.temporary_password,
              email: result.user.email,
            });
          }, t("resetPassword"))
        }
      />
    </div>
  );
}
