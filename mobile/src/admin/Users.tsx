/** User accounts (web Users.tsx): list with search and status filter, create (one-time password
 * shown once), and the account page: edit name, reset password, sign out everywhere, activate or
 * deactivate, link or unlink the employee, access levels with their targets, effective access. */
import {
  usersActivate,
  usersCreate,
  usersDeactivate,
  usersGet,
  usersLinkEmployee,
  usersList,
  usersResetPassword,
  usersRevokeSessions,
  usersUpdate,
  type User,
} from "@orgflow/api-client";
import {
  KeyRound,
  LogOut,
  Pencil,
  Unlink,
  UserCheck,
  UserCog,
  UserPlus,
  UserX,
} from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { relativeTime } from "../format";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  ListGroup,
  ListRow,
  OneTimePassword,
  PageHeader,
  PersonRow,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  Skeleton,
  SkeletonRows,
  Snackbar,
  StatusPill,
  TextField,
  Txt,
} from "../ui";
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import { formatDateTime } from "./auditFormat";
import { EffectiveAccess } from "./EffectiveAccess";
import { FullAccess } from "./FullAccess";
import { Assignments } from "./EmployeeAccess";
import { takeFlash, flash } from "./flash";
import { useFeed } from "./paging";
import { adminAccess, can } from "./permissions";
import { PersonPicker, type PersonRef } from "./PersonPicker";

const PAGE_SIZE = 25;
const accountName = (u: { display_name: string; email: string }) => u.display_name || u.email;

// --- list ----------------------------------------------------------------------------------------

export function UserList() {
  const { me } = useSession();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), text ? 300 : 0);
    return () => clearTimeout(timer);
  }, [text]);

  const feed = useFeed<User, number>(async (page) => {
    const number = page ?? 1;
    const result = await call(
      usersList({ query: { q: q || undefined, status, page: number, page_size: PAGE_SIZE } }),
    );
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, `${q}|${status}`);

  // Back from the new-user form: show the new account.
  const seen = useRef(false);
  const { reload } = feed;
  const [message, setMessage] = useState("");
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );

  return (
    <Screen
      testID="users"
      overlay={
        <>
          {can(me, "accounts.user.create") ? (
            <Fab
              label={t("newUser")}
              icon={UserPlus}
              onPress={() => router.push("/admin/user/new")}
              testID="add-user"
            />
          ) : null}
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      <SearchField
        value={text}
        onChangeText={setText}
        placeholder={t("searchUsers")}
        testID="user-search"
      />
      <SegmentedControl
        value={status}
        onChange={setStatus}
        segments={[
          { key: "all", label: t("all"), testID: "user-status-all" },
          { key: "active", label: t("active"), testID: "user-status-active" },
          { key: "inactive", label: t("inactiveLabel"), testID: "user-status-inactive" },
        ]}
      />
      {feed.count !== null ? (
        <Txt variant="secondary" tone="secondary" testID="users-count">
          {t("usersCount", { count: feed.count })}
        </Txt>
      ) : null}
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={4} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={reload} testID="users-retry" />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState
            icon={UserCog}
            title={t("noResults")}
            body={t("usersEmpty")}
            testID="users-empty"
          />
        ) : (
          <ListGroup>
            {feed.rows.map((u) => (
              <PersonRow
                key={u.id}
                id={u.id}
                name={accountName(u)}
                detail={[
                  u.display_name ? u.email : "",
                  u.is_active
                    ? u.last_login_at
                      ? `${t("lastLogin")} ${relativeTime(u.last_login_at)}`
                      : t("neverSignedIn")
                    : t("inactiveLabel"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                onPress={() => router.push({ pathname: "/admin/user/[id]", params: { id: u.id } })}
                testID={`user-${u.email}`}
              />
            ))}
          </ListGroup>
        )}
        {feed.hasMore ? (
          <View style={styles.pad}>
            <Button
              label={t("loadMore")}
              kind="outlined"
              busy={feed.loadingMore}
              onPress={feed.more}
              testID="users-load-more"
            />
          </View>
        ) : null}
      </SectionCard>
    </Screen>
  );
}

// --- create --------------------------------------------------------------------------------------

export function UserCreate() {
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [employee, setEmployee] = useState<PersonRef | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [emailError, setEmailError] = useState("");
  const [created, setCreated] = useState<{ id: string; email: string; password: string } | null>(
    null,
  );
  const fields = fieldErrors(failure);

  async function create() {
    if (!email.trim()) {
      setEmailError(t("userEmailRequired"));
      return;
    }
    setEmailError("");
    setBusy(true);
    setFailure(null);
    const result = await call(
      usersCreate({
        body: {
          email: email.trim(),
          display_name: displayName.trim(),
          employee_id: employee?.id ?? null,
        },
      }),
    );
    setBusy(false);
    if (result.ok)
      setCreated({
        id: result.data.user.id,
        email: result.data.user.email,
        password: result.data.temporary_password,
      });
    else setFailure(result);
  }

  if (created)
    return (
      <Screen testID="user-created">
        <SectionCard title={t("userCreatedTitle")}>
          <View style={styles.stack}>
            <Txt variant="body" tone="secondary">
              {t("userCreatedBody", { email: created.email })}
            </Txt>
            <OneTimePassword
              title={t("oneTimePassword")}
              password={created.password}
              email={created.email}
            />
            <Button
              label={t("close")}
              onPress={() => {
                flash(t("userCreated"));
                router.replace({ pathname: "/admin/user/[id]", params: { id: created.id } });
              }}
              testID="user-created-close"
            />
          </View>
        </SectionCard>
      </Screen>
    );

  return (
    <Screen testID="user-new">
      <SectionCard title={t("accountLabel")}>
        <View style={styles.stack}>
          <Txt variant="secondary" tone="secondary">
            {t("newUserHelp")}
          </Txt>
          {failure && !failure.ok && Object.keys(fields).length === 0 ? (
            <ErrorText testID="user-error">{errorText(failure)}</ErrorText>
          ) : null}
          <TextField
            label={t("email")}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            error={emailError || fields.email}
            testID="user-email"
          />
          <TextField
            label={t("displayName")}
            value={displayName}
            onChangeText={setDisplayName}
            error={fields.display_name}
            testID="user-display-name"
          />
          <PersonPicker
            label={t("linkedEmployee")}
            value={employee}
            onChange={setEmployee}
            clearLabel={t("none")}
            placeholder={t("none")}
            error={fields.employee_id}
            testID="user-employee"
          />
        </View>
      </SectionCard>
      <View style={styles.actions}>
        <Button
          label={t("cancel")}
          kind="outlined"
          fullWidth={false}
          onPress={() => router.back()}
        />
        <Button
          label={t("createUser")}
          icon={UserPlus}
          fullWidth={false}
          busy={busy}
          onPress={() => void create()}
          testID="user-create"
        />
      </View>
    </Screen>
  );
}

// --- detail --------------------------------------------------------------------------------------

type Pending = "deactivate" | "reset" | null;

export function UserDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loaded = useLoad(() => call(usersGet({ path: { user_id: String(id) } })), String(id));
  const { reload } = loaded;
  const seen = useRef(false);
  const [message, setMessage] = useState("");
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  if (loaded.loading && !loaded.data)
    return (
      <Screen testID="user">
        <Skeleton height={72} />
        <Skeleton height={160} />
      </Screen>
    );
  if (!loaded.data)
    return (
      <Screen centered testID="user-missing">
        <EmptyState icon={UserCog} title={t("notFound")} />
      </Screen>
    );
  return <UserPage user={loaded.data} reload={reload} message={message} setMessage={setMessage} />;
}

function UserPage({
  user: u,
  reload,
  message,
  setMessage,
}: {
  user: User;
  reload: () => void;
  message: string;
  setMessage: (message: string) => void;
}) {
  const { me } = useSession();
  const access = adminAccess(me);
  const self = me?.user.id === u.id;
  const title = accountName(u);
  const canUpdate = can(me, "accounts.user.update");
  // ``can_manage``: the Owner, sensitive-level and Administrator rules allow acting on this account.
  const manageable = u.can_manage === true;
  const canActivate = access.activateAccount && !self && manageable;
  const canReset = access.resetPassword && !self && manageable;
  const canRevoke = can(me, "accounts.session.revoke") && manageable;
  // Nobody changes the employee their own account is linked to.
  const canLink = can(me, "accounts.user.link_employee") && !self;
  const [name, setName] = useState<string | null>(null);
  const [accessVersion, setAccessVersion] = useState(0);
  const [pending, setPending] = useState<Pending>(null);
  const [issued, setIssued] = useState<{ password: string; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);

  async function run(action: () => Promise<Outcome<unknown>>, done: string | null) {
    setBusy(true);
    setFailure(null);
    const result = await action();
    setBusy(false);
    setPending(null);
    if (result.ok) {
      if (done) setMessage(done);
      reload();
    } else setFailure(result);
    return result;
  }

  return (
    <Screen
      testID="user"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="user-note" />}
    >
      <PageHeader
        icon={UserCog}
        title={title}
        subtitle={u.display_name ? u.email : t("accountLabel")}
      >
        <View style={styles.pills}>
          <StatusPill
            label={u.is_active ? t("active") : t("inactiveLabel")}
            tone={u.is_active ? "success" : "neutral"}
          />
          {u.must_change_password ? (
            <StatusPill label={t("mustChangePassword")} tone="warning" />
          ) : null}
        </View>
      </PageHeader>

      {failure && !failure.ok ? (
        <ErrorText testID="user-error">{errorText(failure)}</ErrorText>
      ) : null}
      {issued ? (
        <OneTimePassword
          title={t("newOneTimePassword")}
          password={issued.password}
          email={issued.email}
          onClose={() => setIssued(null)}
        />
      ) : null}

      {canUpdate || canReset || canRevoke || canActivate ? (
        <SectionCard title={t("actions")}>
          <View style={styles.actions}>
            {canUpdate && name === null ? (
              <Button
                label={t("edit")}
                icon={Pencil}
                kind="outlined"
                fullWidth={false}
                onPress={() => setName(u.display_name)}
                testID="user-edit"
              />
            ) : null}
            {canReset ? (
              <Button
                label={t("resetPassword")}
                icon={KeyRound}
                kind="outlined"
                fullWidth={false}
                onPress={() => setPending("reset")}
                testID="reset-password"
              />
            ) : null}
            {canRevoke ? (
              <Button
                label={t("revokeSessions")}
                icon={LogOut}
                kind="outlined"
                fullWidth={false}
                busy={busy}
                onPress={() =>
                  void (async () => {
                    let count = 0;
                    const result = await run(async () => {
                      const r = await call(usersRevokeSessions({ path: { user_id: u.id } }));
                      if (r.ok) count = r.data.revoked_sessions;
                      return r;
                    }, null);
                    if (result.ok) setMessage(t("revoked", { count }));
                  })()
                }
                testID="revoke-sessions"
              />
            ) : null}
            {canActivate ? (
              u.is_active ? (
                <Button
                  label={t("deactivate")}
                  icon={UserX}
                  kind="danger"
                  fullWidth={false}
                  onPress={() => setPending("deactivate")}
                  testID="deactivate-user"
                />
              ) : (
                <Button
                  label={t("reactivate")}
                  icon={UserCheck}
                  kind="outlined"
                  fullWidth={false}
                  busy={busy}
                  onPress={() =>
                    void run(
                      () => call(usersActivate({ path: { user_id: u.id } })),
                      t("userReactivated"),
                    )
                  }
                  testID="reactivate-user"
                />
              )
            ) : null}
          </View>
        </SectionCard>
      ) : null}

      <SectionCard title={t("accountDetails")} padded={name !== null}>
        {name !== null ? (
          <View style={styles.stack}>
            <TextField
              label={t("displayName")}
              value={name}
              onChangeText={setName}
              testID="user-name-input"
            />
            <View style={styles.actions}>
              <Button
                label={t("cancel")}
                kind="text"
                fullWidth={false}
                onPress={() => setName(null)}
              />
              <Button
                label={t("save")}
                fullWidth={false}
                busy={busy}
                onPress={() =>
                  void (async () => {
                    const result = await run(
                      () =>
                        call(
                          usersUpdate({ path: { user_id: u.id }, body: { display_name: name } }),
                        ),
                      t("displayNameSaved"),
                    );
                    if (result.ok) setName(null);
                  })()
                }
                testID="user-name-save"
              />
            </View>
          </View>
        ) : (
          <ListGroup>
            <ListRow title={t("email")} value={u.email} testID="user-email-row" />
            <ListRow title={t("displayName")} value={u.display_name} showEmptyValue />
            <ListRow title={t("status")} value={u.is_active ? t("active") : t("inactiveLabel")} />
            <ListRow
              title={t("mustChangePassword")}
              value={u.must_change_password ? t("yes") : t("no")}
            />
            <ListRow
              title={t("lastLogin")}
              value={u.last_login_at ? relativeTime(u.last_login_at) : t("neverSignedIn")}
            />
            <ListRow title={t("createdAt")} value={formatDateTime(u.created_at)} />
          </ListGroup>
        )}
      </SectionCard>

      <SectionCard title={t("linkedEmployee")} testID="linked-employee">
        <View style={styles.stack}>
          <Txt variant="secondary" tone="secondary">
            {t("linkedEmployeeHelp")}
          </Txt>
          {u.employee ? (
            <>
              <PersonRow
                id={u.employee.id}
                name={u.employee.full_name}
                detail={u.employee.employee_code}
                onPress={
                  access.browsePeople
                    ? () =>
                        router.push({
                          pathname: "/employee/[id]",
                          params: { id: u.employee?.id ?? "" },
                        })
                    : undefined
                }
                testID="linked-person"
              />
              {canLink ? (
                <Button
                  label={t("unlink")}
                  icon={Unlink}
                  kind="outlined"
                  busy={busy}
                  onPress={() =>
                    void run(
                      () =>
                        call(
                          usersLinkEmployee({
                            path: { user_id: u.id },
                            body: { employee_id: null },
                          }),
                        ),
                      t("employeeUnlinked"),
                    )
                  }
                  testID="unlink-employee"
                />
              ) : null}
            </>
          ) : (
            <>
              <Txt variant="body" tone="muted">
                {t("noLinkedEmployee")}
              </Txt>
              {canLink ? (
                <LinkEmployee
                  onLink={(person) =>
                    void run(
                      () =>
                        call(
                          usersLinkEmployee({
                            path: { user_id: u.id },
                            body: { employee_id: person.id },
                          }),
                        ),
                      t("employeeLinked"),
                    )
                  }
                />
              ) : null}
            </>
          )}
        </View>
      </SectionCard>

      <Assignments
        userId={u.id}
        self={self}
        notify={(text) => {
          setMessage(text);
          setAccessVersion((v) => v + 1);
        }}
      />
      {can(me, "accounts.role.view") ? <FullAccess userId={u.id} version={accessVersion} /> : null}
      {can(me, "accounts.role.view") ? <EffectiveAccess userId={u.id} /> : null}

      <ConfirmDialog
        visible={pending === "deactivate"}
        danger
        title={t("deactivateUserTitle", { name: title })}
        body={t("deactivateUserBody")}
        confirmLabel={t("deactivate")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(() => call(usersDeactivate({ path: { user_id: u.id } })), t("userDeactivated"))
        }
        testID="confirm-deactivate-user"
      />
      <ConfirmDialog
        visible={pending === "reset"}
        title={t("resetPasswordTitle", { name: title })}
        body={t("resetPasswordBody")}
        confirmLabel={t("resetPassword")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(async () => {
            const result = await call(usersResetPassword({ path: { user_id: u.id } }));
            if (result.ok)
              setIssued({
                password: result.data.temporary_password,
                email: result.data.user.email,
              });
            return result;
          }, t("passwordReset"))
        }
        testID="confirm-reset-user"
      />
    </Screen>
  );
}

/** Choosing a person links at once (like the web picker): the field shows "Link" until chosen. */
function LinkEmployee({ onLink }: { onLink: (person: PersonRef) => void }) {
  return (
    <View style={styles.row}>
      <PersonPicker
        label={t("linkedEmployee")}
        value={null}
        placeholder={t("link")}
        onChange={(person) => {
          if (person) onLink(person);
        }}
        testID="link-employee"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  stack: { gap: space.lg },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  pills: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  row: { gap: space.sm },
});
