/** The Access tab of an employee profile (web EmployeeAccess.tsx): can this person sign in, and with
 * what access levels. Create or reset an account (one-time password shown once), activate or
 * deactivate it, and manage its access levels and their department or branch targets. */
import {
  roleAssignmentTargetsAdd,
  roleAssignmentTargetsRemove,
  roleAssignmentsCreate,
  roleAssignmentsDelete,
  roleAssignmentsList,
  usersActivate,
  usersCreate,
  usersDeactivate,
  usersGet,
  usersResetPassword,
  type Employee,
  type Role,
  type RoleAssignment,
} from "@orgflow/api-client";
import {
  KeyRound,
  LockKeyhole,
  Plus,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { relativeTime } from "../format";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space, useTheme } from "../theme";
import {
  Body,
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  OneTimePassword,
  Picker,
  PickerField,
  RadioRow,
  SectionCard,
  SegmentedControl,
  Skeleton,
  StatusPill,
  SwitchRow,
  TextField,
  Txt,
} from "../ui";
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import { branchOptions, departmentOptions, useBranches, useDepartments, useRoles } from "./data";
import {
  canLimit,
  initialLimit,
  limitLine,
  limitModes,
  reachesOf,
  targetsOf,
  type Limit,
} from "./access";
import { levelOptions, useSensitiveLevels } from "./levels";
import { FullAccess } from "./FullAccess";
import { OWNER_KEY, adminAccess, can, isOwner } from "./permissions";
import { FormSheet } from "./QuickCreate";

export function AccessTab({
  employee,
  onChanged,
  notify,
}: {
  employee: Employee;
  /** Called after the account changed, so the profile can reload (its user link changed). */
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const theme = useTheme();
  const { me } = useSession();
  const access = adminAccess(me);
  const userId = employee.user_id ?? null;
  const self = me?.user.id === userId;
  const [email, setEmail] = useState(employee.work_email || employee.personal_email || "");
  const [levels, setLevels] = useState<string[]>([]);
  const [pickLevel, setPickLevel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [partial, setPartial] = useState("");
  const [accessVersion, setAccessVersion] = useState(0);
  const [issued, setIssued] = useState<{ title: string; password: string; email: string } | null>(
    null,
  );
  const [pending, setPending] = useState<"reset" | "deactivate" | null>(null);
  const roles = useRoles(access.assignLevel || access.viewAccess);
  const lockedLevels = useSensitiveLevels(roles.data, me);
  const account = useLoad(
    () => call(usersGet({ path: { user_id: userId ?? "" } })),
    `user-${userId}`,
    Boolean(userId),
  );
  const fields = fieldErrors(failure);
  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.name ?? id;

  async function createAccount() {
    setBusy(true);
    setFailure(null);
    setPartial("");
    const made = await call(
      usersCreate({
        body: { email: email.trim(), display_name: employee.full_name, employee_id: employee.id },
      }),
    );
    if (!made.ok) {
      setFailure(made);
      setBusy(false);
      return;
    }
    setIssued({
      title: t("oneTimePassword"),
      password: made.data.temporary_password,
      email: made.data.user.email,
    });
    if (access.assignLevel)
      for (const roleId of levels) {
        const level = await call(
          roleAssignmentsCreate({ body: { user_id: made.data.user.id, role_id: roleId } }),
        );
        if (!level.ok) {
          setPartial(errorText(level));
          break;
        }
      }
    notify(t("accessCreated"));
    setBusy(false);
    onChanged();
  }

  async function run(action: () => Promise<Outcome<unknown>>, message: string) {
    setBusy(true);
    setFailure(null);
    const result = await action();
    setBusy(false);
    setPending(null);
    if (result.ok) {
      notify(message);
      account.reload();
      onChanged();
    } else setFailure(result);
    return result;
  }

  const secret = issued ? (
    <OneTimePassword
      title={issued.title}
      password={issued.password}
      email={issued.email}
      onClose={() => setIssued(null)}
    />
  ) : null;

  if (!userId) {
    return (
      <View style={styles.stack} testID="access-tab">
        {secret}
        {partial ? <Notice>{t("accessLevelNotGivenBody", { reason: partial })}</Notice> : null}
        <SectionCard>
          <EmptyState
            icon={LockKeyhole}
            title={t("cannotSignIn")}
            body={access.createAccount ? t("cannotSignInBody") : undefined}
            testID="cannot-sign-in"
          />
        </SectionCard>
        {access.createAccount ? (
          <SectionCard title={t("giveAccessTitle")}>
            <View style={styles.stack}>
              {failure && !failure.ok && !fields.email ? (
                <ErrorText testID="access-error">{errorText(failure)}</ErrorText>
              ) : null}
              <TextField
                label={t("accountEmail")}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                error={fields.email}
                testID="access-email"
              />
              {access.assignLevel ? (
                <>
                  {levels.map((id) => (
                    <View key={id} style={styles.levelRow}>
                      <ShieldCheck size={18} strokeWidth={1.75} color={theme.textMuted} />
                      <Txt variant="body" style={styles.grow}>
                        {roleName(id)}
                      </Txt>
                      <Button
                        label={t("removeAccessLevel", { name: roleName(id) })}
                        kind="text"
                        fullWidth={false}
                        icon={X}
                        onPress={() => setLevels(levels.filter((x) => x !== id))}
                        testID={`level-remove-${id}`}
                      />
                    </View>
                  ))}
                  <PickerField
                    label={t("accessLevelPick")}
                    placeholder={t("choose")}
                    helper={t("accessLevelPickHelp")}
                    onPress={() => setPickLevel(true)}
                    testID="access-level-add"
                  />
                </>
              ) : null}
              <Button
                label={t("giveAccess")}
                icon={UserPlus}
                busy={busy}
                missing={
                  !email.trim()
                    ? t("missingEmailAddress")
                    : access.assignLevel && levels.length === 0
                      ? t("missingAccessLevel")
                      : null
                }
                onPress={() => void createAccount()}
                testID="give-access"
              />
            </View>
            <Picker
              visible={pickLevel}
              title={t("accessLevelPick")}
              options={levelOptions(roles.data, me, lockedLevels, levels)}
              selected={null}
              onClose={() => setPickLevel(false)}
              onSelect={(key) => {
                setPickLevel(false);
                if (key) setLevels((l) => [...l, key]);
              }}
              testID="picker-level"
            />
          </SectionCard>
        ) : null}
      </View>
    );
  }

  const u = account.data;
  const canReset = access.resetPassword && !self && u?.can_manage === true;
  const canActivate = access.activateAccount && !self && u?.can_manage === true;
  return (
    <View style={styles.stack} testID="access-tab">
      {secret}
      {partial ? <Notice>{t("accessLevelNotGivenBody", { reason: partial })}</Notice> : null}
      {failure && !failure.ok ? (
        <ErrorText testID="access-error">{errorText(failure)}</ErrorText>
      ) : null}
      {account.loading && !u ? (
        <Skeleton height={96} />
      ) : u ? (
        <SectionCard title={t("accountDetails")} padded={false}>
          <ListGroup>
            <ListRow title={t("accountEmail")} value={u.email} testID="account-email" />
            <ListRow
              title={t("status")}
              value={u.is_active ? t("active") : t("accessInactive")}
              testID="account-status"
            />
            <ListRow
              title={t("lastSignIn")}
              value={u.last_login_at ? relativeTime(u.last_login_at) : t("neverSignedInYet")}
            />
            {u.must_change_password ? (
              <ListRow title={t("mustChangePassword")} value={t("mustChangeAtSignIn")} />
            ) : null}
          </ListGroup>
          {canReset || canActivate ? (
            <View style={styles.cardActions}>
              {canReset ? (
                <Button
                  label={t("resetPassword")}
                  icon={KeyRound}
                  kind="outlined"
                  onPress={() => setPending("reset")}
                  testID="reset-password"
                />
              ) : null}
              {canActivate ? (
                u.is_active ? (
                  <Button
                    label={t("deactivateAccount")}
                    icon={UserX}
                    kind="danger"
                    onPress={() => setPending("deactivate")}
                    testID="deactivate-account"
                  />
                ) : (
                  <Button
                    label={t("reactivateAccount")}
                    icon={UserCheck}
                    kind="outlined"
                    busy={busy}
                    onPress={() =>
                      void run(
                        () => call(usersActivate({ path: { user_id: u.id } })),
                        t("userReactivated"),
                      )
                    }
                    testID="reactivate-account"
                  />
                )
              ) : null}
            </View>
          ) : null}
        </SectionCard>
      ) : null}
      <Assignments
        userId={userId}
        self={self}
        notify={(text) => {
          notify(text);
          setAccessVersion((v) => v + 1);
        }}
      />
      {can(me, "accounts.role.view") ? (
        <FullAccess userId={userId} version={accessVersion} />
      ) : null}
      <ConfirmDialog
        visible={pending === "deactivate"}
        danger
        title={t("deactivateUserTitle", { name: employee.full_name })}
        body={t("deactivateUserBody")}
        confirmLabel={t("deactivateAccount")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(() => call(usersDeactivate({ path: { user_id: userId } })), t("userDeactivated"))
        }
        testID="confirm-deactivate-account"
      />
      <ConfirmDialog
        visible={pending === "reset"}
        title={t("resetPasswordTitle", { name: employee.full_name })}
        body={t("resetPasswordBody")}
        confirmLabel={t("resetPassword")}
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() =>
          void run(async () => {
            const result = await call(usersResetPassword({ path: { user_id: userId } }));
            if (result.ok)
              setIssued({
                title: t("newOneTimePassword"),
                password: result.data.temporary_password,
                email: result.data.user.email,
              });
            return result;
          }, t("passwordReset"))
        }
        testID="confirm-reset"
      />
    </View>
  );
}

export function Assignments({
  userId,
  self,
  notify,
}: {
  userId: string;
  self: boolean;
  notify: (message: string) => void;
}) {
  const theme = useTheme();
  const { me } = useSession();
  const manage = adminAccess(me).assignLevel && !self;
  const assignments = useLoad(async () => {
    const result = await call(roleAssignmentsList({ query: { user: userId, page_size: 100 } }));
    return result.ok ? { ok: true as const, data: result.data.results } : result;
  }, `assignments-${userId}`);
  const roles = useRoles(manage);
  const lockedLevels = useSensitiveLevels(roles.data, me);
  const departments = useDepartments(manage);
  const branches = useBranches(manage);
  const [pickLevel, setPickLevel] = useState(false);
  const [limitFor, setLimitFor] = useState<Role | null>(null);
  const [targetFor, setTargetFor] = useState<RoleAssignment | null>(null);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const names = new Map([
    ...(departments.data ?? []).map((d) => [d.id, d.name] as const),
    ...(branches.data ?? []).map((b) => [b.id, b.name] as const),
  ]);

  async function run(action: () => Promise<Outcome<unknown>>, message: string): Promise<boolean> {
    setFailure(null);
    const result = await action();
    if (result.ok) {
      notify(message);
      assignments.reload();
    } else setFailure(result);
    return result.ok;
  }

  const rows = assignments.data ?? [];
  return (
    <SectionCard title={t("roleAssignments")} testID="assignments">
      {failure && !failure.ok ? (
        <ErrorText testID="assignment-error">{errorText(failure)}</ErrorText>
      ) : null}
      {rows.length === 0 && !assignments.loading ? (
        <Body tone="secondary" testID="no-assignments">
          {t("noRoleAssignmentsBody")}
        </Body>
      ) : null}
      {rows.map((a) => (
        <View key={a.id} style={styles.assignment} testID={`assignment-${a.role.name}`}>
          <View style={styles.levelRow}>
            <ShieldCheck size={18} strokeWidth={1.75} color={theme.textMuted} />
            <Txt variant="cardTitle" style={styles.grow}>
              {a.role.name}
            </Txt>
            {a.role.is_system ? (
              <StatusPill
                label={a.role.system_key === OWNER_KEY ? t("builtIn") : t("systemRoleShort")}
                tone="neutral"
              />
            ) : null}
          </View>
          {a.role.system_key === OWNER_KEY ? (
            <Txt variant="secondary" tone="muted">
              {t("ownerLevelTagline")}
            </Txt>
          ) : null}
          <View style={styles.chips}>
            {a.targets.length === 0 ? (
              <Txt variant="secondary" tone="muted">
                {t("noTargets")}
              </Txt>
            ) : null}
            {a.targets.map((tg) => {
              const name = names.get(tg.target_id) ?? tg.target_id;
              const label = `${tg.kind === "department" ? t("department") : t("branch")}: ${name}${tg.kind === "department" && tg.include_descendants ? ` (${t("includeDescendantsShort")})` : ""}`;
              return (
                <View key={tg.id} style={styles.chipRow}>
                  <Chip label={label} />
                  {manage ? (
                    <Button
                      label={t("removeTarget", { name })}
                      kind="text"
                      fullWidth={false}
                      icon={X}
                      onPress={() =>
                        void run(
                          () =>
                            call(
                              roleAssignmentTargetsRemove({
                                path: { assignment_id: a.id, target_id: tg.id },
                              }),
                            ),
                          t("targetRemoved"),
                        )
                      }
                      testID={`target-remove-${tg.target_id}`}
                    />
                  ) : null}
                </View>
              );
            })}
          </View>
          {manage ? (
            <View style={styles.actions}>
              {!a.role.is_system ? (
                <Button
                  label={t("addTarget")}
                  icon={Plus}
                  kind="outlined"
                  fullWidth={false}
                  onPress={() => setTargetFor(a)}
                  testID={`target-add-${a.role.name}`}
                />
              ) : null}
              {a.role.system_key !== OWNER_KEY || isOwner(me) ? (
                <Button
                  label={t("removeAssignment", { name: a.role.name })}
                  icon={Trash2}
                  kind="danger"
                  fullWidth={false}
                  onPress={() =>
                    void run(
                      () => call(roleAssignmentsDelete({ path: { assignment_id: a.id } })),
                      t("assignmentRemoved"),
                    )
                  }
                  testID={`assignment-remove-${a.role.name}`}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ))}
      {manage ? (
        <Button
          label={t("assignRole")}
          icon={Plus}
          kind="tonal"
          onPress={() => setPickLevel(true)}
          testID="assign-level"
        />
      ) : null}
      <Picker
        visible={pickLevel}
        title={t("accessLevelPick")}
        options={levelOptions(roles.data, me, lockedLevels)}
        selected={null}
        onClose={() => setPickLevel(false)}
        onSelect={(key) => {
          setPickLevel(false);
          const level = (roles.data ?? []).find((r) => r.id === key);
          // A level with office or department rights can be limited: ask where it applies first.
          if (level && !level.is_system && canLimit(level)) setLimitFor(level);
          else if (key)
            void run(
              () => call(roleAssignmentsCreate({ body: { user_id: userId, role_id: key } })),
              t("roleAssigned"),
            );
        }}
        testID="picker-assign"
      />
      <LimitSheet
        role={limitFor}
        departments={departmentOptions(departments.data)}
        branches={branchOptions(branches.data)}
        onClose={() => setLimitFor(null)}
        onGive={async (level, targets) => {
          const made = await call(
            roleAssignmentsCreate({ body: { user_id: userId, role_id: level.id } }),
          );
          if (!made.ok) {
            setFailure(made);
            return;
          }
          if (targets.length) {
            const added = await call(
              roleAssignmentTargetsAdd({
                path: { assignment_id: made.data.id },
                body: { targets },
              }),
            );
            if (!added.ok) setFailure(added);
          }
          notify(t("roleAssigned"));
          assignments.reload();
          setLimitFor(null);
        }}
      />
      <TargetSheet
        assignment={targetFor}
        departments={departmentOptions(departments.data)}
        branches={branchOptions(branches.data)}
        onClose={() => setTargetFor(null)}
        onAdd={async (target) => {
          if (!targetFor) return;
          const ok = await run(
            () =>
              call(
                roleAssignmentTargetsAdd({
                  path: { assignment_id: targetFor.id },
                  body: { targets: [target] },
                }),
              ),
            t("targetAdded"),
          );
          if (ok) setTargetFor(null);
        }}
      />
    </SectionCard>
  );
}

function LimitSheet({
  role,
  departments,
  branches,
  onGive,
  onClose,
}: {
  role: Role | null;
  departments: { key: string; label: string; detail?: string }[];
  branches: { key: string; label: string; detail?: string }[];
  onGive: (role: Role, targets: ReturnType<typeof targetsOf>) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <FormSheet visible={role !== null} title={t("limitTo")} onClose={onClose} testID="limit-sheet">
      {role ? (
        <LimitForm
          key={role.id}
          role={role}
          departments={departments}
          branches={branches}
          onGive={onGive}
          onClose={onClose}
        />
      ) : null}
    </FormSheet>
  );
}

const MODE_LABEL = {
  default: "limitDefault",
  branches: "limitBranches",
  departments: "limitDepartments",
  all: "limitAll",
} as const;

function LimitForm({
  role,
  departments,
  branches,
  onGive,
  onClose,
}: {
  role: Role;
  departments: { key: string; label: string; detail?: string }[];
  branches: { key: string; label: string; detail?: string }[];
  onGive: (role: Role, targets: ReturnType<typeof targetsOf>) => Promise<void>;
  onClose: () => void;
}) {
  const [limit, setLimit] = useState<Limit>(initialLimit(role));
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(false);
  const found = reachesOf(role.grants);
  const chosen = limit.mode === "branches" ? limit.branchIds : limit.departmentIds;
  const options = limit.mode === "branches" ? branches : departments;
  const names = options.filter((o) => chosen.includes(o.key)).map((o) => o.label);
  const needsOne =
    (limit.mode === "branches" || limit.mode === "departments") && chosen.length === 0;
  const toggle = (id: string) => {
    const next = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
    setLimit(
      limit.mode === "branches" ? { ...limit, branchIds: next } : { ...limit, departmentIds: next },
    );
  };
  return (
    <>
      <Txt variant="secondary" tone="secondary">
        {t("limitCovers", {
          branch: role.grants.filter((g) => g.scope === "branch").length,
          department: role.grants.filter((g) => g.scope === "department").length,
          organization: role.grants.filter((g) => g.scope === "organization").length,
        })}
      </Txt>
      {limitModes(role).map((mode) => (
        <RadioRow
          key={mode}
          label={t(MODE_LABEL[mode])}
          checked={limit.mode === mode}
          onChange={() => setLimit({ ...limit, mode })}
          testID={`limit-${mode}`}
        />
      ))}
      {limit.mode === "branches" || limit.mode === "departments" ? (
        <PickerField
          label={limit.mode === "branches" ? t("limitBranches") : t("limitDepartments")}
          value={names.join(", ")}
          placeholder={t(limit.mode === "branches" ? "selectBranch" : "selectDepartment")}
          onPress={() => setPick(true)}
          testID="limit-field"
        />
      ) : null}
      {limit.mode === "departments" ? (
        <SwitchRow
          label={t("includeDescendants")}
          value={limit.descendants}
          onChange={(descendants) => setLimit({ ...limit, descendants })}
          testID="limit-descendants"
        />
      ) : null}
      {found.organization && limit.mode !== "all" ? (
        <Txt variant="secondary" tone="muted">
          {t("limitOrgStays")}
        </Txt>
      ) : null}
      <Txt variant="body" accessibilityLiveRegion="polite" testID="limit-line">
        {limitLine(role, limit, names)}
      </Txt>
      <View style={styles.actions}>
        <Button label={t("cancel")} kind="text" fullWidth={false} onPress={onClose} />
        <Button
          label={t("limitGive")}
          fullWidth={false}
          busy={busy}
          disabled={needsOne}
          onPress={() => {
            setBusy(true);
            void onGive(role, targetsOf(limit)).finally(() => setBusy(false));
          }}
          testID="limit-save"
        />
      </View>
      <Picker
        visible={pick}
        title={limit.mode === "branches" ? t("limitBranches") : t("limitDepartments")}
        options={options}
        selected={null}
        searchable
        onClose={() => setPick(false)}
        onSelect={(key) => {
          if (key) toggle(key);
          setPick(false);
        }}
        testID="picker-limit"
      />
    </>
  );
}

function TargetSheet({
  assignment,
  departments,
  branches,
  onAdd,
  onClose,
}: {
  assignment: RoleAssignment | null;
  departments: { key: string; label: string; detail?: string }[];
  branches: { key: string; label: string; detail?: string }[];
  onAdd: (target: {
    kind: "department" | "branch";
    id: string;
    include_descendants: boolean;
  }) => Promise<void>;
  onClose: () => void;
}) {
  return (
    <FormSheet
      visible={assignment !== null}
      title={t("addTarget")}
      onClose={onClose}
      testID="target-sheet"
    >
      <TargetForm departments={departments} branches={branches} onAdd={onAdd} onClose={onClose} />
    </FormSheet>
  );
}

function TargetForm({
  departments,
  branches,
  onAdd,
  onClose,
}: {
  departments: { key: string; label: string; detail?: string }[];
  branches: { key: string; label: string; detail?: string }[];
  onAdd: (target: {
    kind: "department" | "branch";
    id: string;
    include_descendants: boolean;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"department" | "branch">("department");
  const [id, setId] = useState("");
  const [descendants, setDescendants] = useState(true);
  const [pick, setPick] = useState(false);
  const [busy, setBusy] = useState(false);
  const options = kind === "department" ? departments : branches;
  return (
    <>
      <SegmentedControl
        value={kind}
        onChange={(k) => {
          setKind(k as "department" | "branch");
          setId("");
        }}
        segments={[
          { key: "department", label: t("department"), testID: "target-kind-department" },
          { key: "branch", label: t("branch"), testID: "target-kind-branch" },
        ]}
      />
      <PickerField
        label={kind === "department" ? t("department") : t("branch")}
        value={options.find((o) => o.key === id)?.label}
        placeholder={t(kind === "department" ? "selectDepartment" : "selectBranch")}
        onPress={() => setPick(true)}
        testID="target-field"
      />
      {kind === "department" ? (
        <SwitchRow
          label={t("includeDescendants")}
          value={descendants}
          onChange={setDescendants}
          testID="target-descendants"
        />
      ) : null}
      <View style={styles.actions}>
        <Button label={t("cancel")} kind="text" fullWidth={false} onPress={onClose} />
        <Button
          label={t("addTarget")}
          fullWidth={false}
          busy={busy}
          missing={!id ? t("missingChoice") : null}
          onPress={() => {
            setBusy(true);
            void onAdd({
              kind,
              id,
              include_descendants: kind === "department" ? descendants : false,
            }).finally(() => setBusy(false));
          }}
          testID="target-save"
        />
      </View>
      <Picker
        visible={pick}
        title={kind === "department" ? t("department") : t("branch")}
        options={options}
        selected={id || null}
        searchable
        onClose={() => setPick(false)}
        onSelect={(key) => {
          setId(key ?? "");
          setPick(false);
        }}
        testID="picker-target"
      />
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  cardActions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, padding: space.lg },
  levelRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  grow: { flex: 1 },
  assignment: { gap: space.sm, paddingBottom: space.md },
  chips: { gap: space.xs },
  chipRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
});
