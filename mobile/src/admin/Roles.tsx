/** Access levels (web Roles.tsx): the list as cards with the number of people, and the plain-words
 * editor (templates, who they can see, what they can do, areas, a summary sentence). The editor
 * saves the same grants the web editor does (access.ts). */
import {
  rolesCopy,
  rolesCreate,
  rolesDeactivate,
  rolesDelete,
  rolesGet,
  rolesList,
  rolesReactivate,
  rolesUpdate,
  type Permission,
  type Role,
} from "@orgflow/api-client";
import {
  Copy,
  Lock,
  Plus,
  Power,
  PowerOff,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useSession } from "../SessionContext";
import { t } from "../strings";
import { radius, space, useTheme } from "../theme";
import {
  Button,
  Chip,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  Fab,
  Notice,
  PageHeader,
  RadioRow,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  StatusPill,
  TextField,
  Txt,
} from "../ui";
import {
  TEMPLATES,
  fromGrants,
  modelFromTemplate,
  summarize,
  toGrants,
  type AccessModel,
} from "./access";
import { PermissionEditor } from "./PermissionEditor";
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import { loadAllPermissions } from "./data";
import { flash, takeFlash } from "./flash";
import { LevelPeople } from "./LevelPeople";
import { OWNER_KEY, can, isOwner } from "./permissions";
import { ReadyMadeLevels } from "./ReadyMade";

// --- list ----------------------------------------------------------------------------------------

export function RoleList() {
  const { me } = useSession();
  const theme = useTheme();
  const loaded = useLoad(async () => {
    const result = await call(rolesList({ query: { page_size: 100 } }));
    return result.ok ? { ok: true as const, data: result.data.results } : result;
  }, "roles-list");
  const { reload } = loaded;
  const seen = useRef(false);
  const [message, setMessage] = useState("");
  const [readyMade, setReadyMade] = useState(false);
  useFocusEffect(
    useCallback(() => {
      const saved = takeFlash();
      if (saved) setMessage(saved);
      if (seen.current) reload();
      seen.current = true;
    }, [reload]),
  );
  const rows = loaded.data ?? [];
  return (
    <Screen
      testID="roles"
      overlay={
        <>
          {can(me, "accounts.role.manage") ? (
            <Fab
              label={t("newRole")}
              icon={Plus}
              onPress={() => router.push("/admin/role/new")}
              testID="add-role"
            />
          ) : null}
          <Snackbar message={message} onDismiss={() => setMessage("")} />
        </>
      }
    >
      <Txt variant="secondary" tone="secondary">
        {t("rolesDescription")}
      </Txt>
      {can(me, "accounts.role.manage") ? (
        <Button
          label={t("acxFromTemplate")}
          icon={Sparkles}
          kind="outlined"
          onPress={() => setReadyMade(true)}
          testID="add-ready-made"
        />
      ) : null}
      <ReadyMadeLevels visible={readyMade} onClose={() => setReadyMade(false)} />
      {loaded.loading && !loaded.data ? (
        <>
          <Skeleton height={96} />
          <Skeleton height={96} />
        </>
      ) : loaded.failed && !loaded.data ? (
        <View style={styles.stack}>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={reload} />
        </View>
      ) : rows.length === 0 ? (
        <EmptyState icon={ShieldCheck} title={t("noResults")} body={t("rolesEmpty")} />
      ) : (
        rows.map((r) => (
          <Pressable
            key={r.id}
            accessibilityRole="button"
            accessibilityLabel={`${r.name}. ${holders(r)}`}
            onPress={() => router.push({ pathname: "/admin/role/[id]", params: { id: r.id } })}
            android_ripple={{ color: theme.ripple }}
            testID={`role-${r.name}`}
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
          >
            <View style={styles.cardHead}>
              <ShieldCheck size={20} strokeWidth={1.75} color={theme.primary} />
              <Txt variant="cardTitle" style={styles.grow} numberOfLines={2}>
                {r.name}
              </Txt>
              {r.is_system ? (
                <Chip
                  icon={Lock}
                  label={r.system_key === OWNER_KEY ? t("builtIn") : t("systemRoleShort")}
                />
              ) : null}
              {!r.is_active ? <StatusPill label={t("inactiveLabel")} tone="neutral" /> : null}
            </View>
            {r.system_key === OWNER_KEY || r.description ? (
              <Txt variant="secondary" tone="secondary">
                {r.system_key === OWNER_KEY ? t("ownerLevelTagline") : r.description}
              </Txt>
            ) : null}
            <View style={styles.cardHead}>
              <Users size={16} strokeWidth={1.75} color={theme.textMuted} />
              <Txt variant="caption" tone="muted" testID={`role-count-${r.name}`}>
                {holders(r)}
              </Txt>
            </View>
          </Pressable>
        ))
      )}
    </Screen>
  );
}

const holders = (r: Role): string =>
  r.active_holders === 0
    ? t("nobodyYet")
    : r.active_holders === 1
      ? t("peopleWithThisOne")
      : t("peopleWithThis", { count: r.active_holders });

// --- editor --------------------------------------------------------------------------------------

/** /admin/role/new (no id) and /admin/role/<id>. */
export function RoleEditor({ creating = false }: { creating?: boolean }) {
  const params = useLocalSearchParams<{ id?: string }>();
  const id = creating ? "" : String(params.id ?? "");
  const permissions = useLoad(loadAllPermissions, "permissions");
  const role = useLoad(() => call(rolesGet({ path: { role_id: id } })), id, !creating);
  const waiting =
    (!creating && role.loading && !role.data) || (permissions.loading && !permissions.data);
  if (waiting)
    return (
      <Screen testID="role">
        <Skeleton height={56} />
        <Skeleton height={160} />
      </Screen>
    );
  if (!creating && !role.data)
    return (
      <Screen centered testID="role-missing">
        <EmptyState icon={ShieldCheck} title={t("notFound")} />
      </Screen>
    );
  return (
    <RoleForm
      role={creating ? null : role.data}
      permissions={permissions.data ?? []}
      reload={role.reload}
    />
  );
}

function RoleForm({
  role,
  permissions,
  reload,
}: {
  role: Role | null;
  permissions: Permission[];
  reload: () => void;
}) {
  const { me } = useSession();
  const creating = role === null;
  const stored = useMemo(() => (role ? fromGrants(role.grants) : null), [role]);
  const [template, setTemplate] = useState("blank");
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [model, setModel] = useState<AccessModel>(stored?.model ?? modelFromTemplate("blank"));
  const [nameError, setNameError] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState<"deactivate" | "delete" | "copy" | null>(null);
  const [copyName, setCopyName] = useState("");
  const system = Boolean(role?.is_system);
  const readOnly = system || !can(me, "accounts.role.manage");
  const grants = toGrants(model);
  const fields = fieldErrors(failure);
  const refusedSensitive =
    failure !== null &&
    !failure.ok &&
    (failure.status === 403 ||
      failure.code === "FORBIDDEN" ||
      failure.code === "PERMISSION_DENIED") &&
    !isOwner(me) &&
    permissions.some((p) => p.sensitive && model.grants[p.code] !== undefined);

  const ownerOnlyRight = (p: Permission) => !isOwner(me) && p.sensitive;
  // A copy of a level with a sensitive right is Owner-only (the server answers OWNER_REQUIRED).
  const sensitiveCodes = new Set(permissions.filter((p) => p.sensitive).map((p) => p.code));
  const mayCopy =
    isOwner(me) || !(role?.grants ?? []).some((g) => sensitiveCodes.has(g.permission));

  async function save() {
    if (!name.trim()) {
      setNameError(t("roleNameRequired"));
      return;
    }
    setNameError("");
    setBusy(true);
    setFailure(null);
    const body = { name: name.trim(), description: description.trim(), grants };
    const result = creating
      ? await call(rolesCreate({ body }))
      : await call(rolesUpdate({ path: { role_id: role.id }, body }));
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    if (creating) {
      flash(t("roleCreated"));
      router.replace({ pathname: "/admin/role/[id]", params: { id: result.data.id } });
    } else {
      setMessage(t("roleSaved"));
      reload();
    }
  }

  async function act(action: () => Promise<Outcome<unknown>>, done: string, leave = false) {
    setBusy(true);
    setFailure(null);
    const result = await action();
    setBusy(false);
    setConfirm(null);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    if (leave) {
      flash(done);
      router.back();
    } else {
      setMessage(done);
      reload();
    }
  }

  async function copyLevel() {
    if (!role) return;
    setBusy(true);
    setFailure(null);
    const result = await call(
      rolesCopy({ path: { role_id: role.id }, body: { name: copyName.trim() || undefined } }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      return;
    }
    setConfirm(null);
    flash(t("acxCopied"));
    router.replace({ pathname: "/admin/role/[id]", params: { id: result.data.id } });
  }

  if (role?.system_key === OWNER_KEY) {
    return (
      <Screen testID="role">
        <PageHeader icon={ShieldCheck} title={role.name} subtitle={t("ownerLevelTagline")} />
        <Notice>{`${t("builtIn")}. ${t("ownerLevelExplain")}`}</Notice>
        <SectionCard title={t("ownerLevelHolders")}>
          <Txt variant="body" testID="owner-holders">
            {holders(role)}
          </Txt>
          <Txt variant="secondary" tone="muted">
            {t("ownerLevelOnlyOwners")}
          </Txt>
        </SectionCard>
        {role.active_holders > 0 ? <LevelPeople roleId={role.id} /> : null}
        <SectionCard title={t("summaryTitle")}>
          <Txt variant="body" testID="role-summary">
            {t("ownerLevelSummary")}
          </Txt>
        </SectionCard>
      </Screen>
    );
  }

  return (
    <Screen
      testID="role"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} testID="role-note" />}
    >
      <PageHeader
        icon={ShieldCheck}
        title={creating ? t("newRole") : role.name}
        subtitle={creating ? t("newRoleDescription") : role.description || undefined}
      >
        {!creating && !role.is_active ? (
          <StatusPill label={t("inactiveLabel")} tone="neutral" />
        ) : null}
      </PageHeader>

      {system ? (
        <Notice>{`${t("builtIn")}. ${t("builtInExplain")}`}</Notice>
      ) : !creating && readOnly ? (
        <Notice>{t("readOnlyAccess")}</Notice>
      ) : null}
      {stored && stored.merged > 0 && !readOnly ? (
        <Notice>{t("mergedNotice", { count: stored.merged })}</Notice>
      ) : null}
      {refusedSensitive ? (
        <ErrorText testID="role-error">{t("sensitiveGrantRefused")}</ErrorText>
      ) : failure && !failure.ok && Object.keys(fields).length === 0 ? (
        <ErrorText testID="role-error">{errorText(failure)}</ErrorText>
      ) : null}

      {creating ? (
        <SectionCard title={t("accessLevelTemplate")}>
          <Txt variant="secondary" tone="secondary">
            {t("accessLevelTemplateHelp")}
          </Txt>
          {TEMPLATES.map((tpl) => (
            <RadioRow
              key={tpl.key}
              label={t(tpl.title)}
              help={t(tpl.help)}
              checked={template === tpl.key}
              onChange={() => {
                setTemplate(tpl.key);
                setModel(modelFromTemplate(tpl.key));
              }}
              testID={`template-${tpl.key}`}
            />
          ))}
        </SectionCard>
      ) : null}

      <SectionCard title={t("roleDetails")}>
        <View style={styles.stack}>
          <TextField
            label={t("accessLevelName")}
            value={name}
            onChangeText={setName}
            editable={!readOnly}
            placeholder={t("accessLevelNameHint")}
            error={nameError || fields.name}
            testID="role-name"
          />
          <TextField
            label={t("accessLevelDescription")}
            value={description}
            onChangeText={setDescription}
            editable={!readOnly}
            multiline
            error={fields.description}
            testID="role-description"
          />
        </View>
      </SectionCard>

      <SectionCard title={t("permissionsQuestion")}>
        <Txt variant="secondary" tone="secondary">
          {t("permissionsQuestionHelp")}
        </Txt>
        <PermissionEditor
          permissions={permissions}
          model={model}
          onChange={setModel}
          readOnly={readOnly}
          ownerOnly={ownerOnlyRight}
          stored={stored?.model ?? null}
        />
      </SectionCard>

      {system && role ? (
        <SectionCard title={t("technicalDetails")}>
          <Txt variant="secondary" tone="secondary">
            {t("technicalDetailsHelp")}
          </Txt>
          {role.grants.map((g) => (
            <Txt key={g.permission} variant="caption" tone="muted">
              {`${g.permission} · ${g.scope}`}
            </Txt>
          ))}
        </SectionCard>
      ) : null}

      <SectionCard title={t("summaryTitle")}>
        <Txt variant="body" accessibilityLiveRegion="polite" testID="role-summary">
          {summarize(model, permissions)}
        </Txt>
        <Txt variant="secondary" tone="muted">
          {t("permTotal", { count: Object.keys(model.grants).length })}
        </Txt>
      </SectionCard>

      {!readOnly ? (
        <Button
          label={creating ? t("createAccessLevel") : t("save")}
          icon={creating ? Plus : Save}
          busy={busy}
          onPress={() => void save()}
          testID="role-save"
        />
      ) : null}

      {!creating && !readOnly ? (
        <SectionCard title={t("actions")}>
          <View style={styles.actions}>
            {role.is_active ? (
              <Button
                label={t("deactivate")}
                icon={PowerOff}
                kind="outlined"
                fullWidth={false}
                onPress={() => setConfirm("deactivate")}
                testID="role-deactivate"
              />
            ) : (
              <Button
                label={t("reactivate")}
                icon={Power}
                kind="outlined"
                fullWidth={false}
                busy={busy}
                onPress={() =>
                  void act(
                    () => call(rolesReactivate({ path: { role_id: role.id } })),
                    t("roleReactivated"),
                  )
                }
                testID="role-reactivate"
              />
            )}
            {mayCopy ? (
              <Button
                label={t("acxCopyLevel")}
                icon={Copy}
                kind="outlined"
                fullWidth={false}
                onPress={() => {
                  setCopyName(t("acxCopyDefault", { name: role.name }));
                  setFailure(null);
                  setConfirm("copy");
                }}
                testID="role-copy"
              />
            ) : null}
            <Button
              label={t("delete")}
              icon={Trash2}
              kind="danger"
              fullWidth={false}
              onPress={() => setConfirm("delete")}
              testID="role-delete"
            />
          </View>
        </SectionCard>
      ) : null}

      {!creating && role ? <LevelPeople roleId={role.id} /> : null}

      <ConfirmDialog
        visible={confirm === "copy"}
        title={t("acxCopyTitle", { name: role?.name ?? "" })}
        body={t("acxCopyBody")}
        confirmLabel={t("acxCopyAction")}
        busy={busy}
        error={failure && !failure.ok && !fields.name ? errorText(failure) : undefined}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void copyLevel()}
        testID="confirm-role-copy"
      >
        <TextField
          label={t("acxCopyName")}
          value={copyName}
          onChangeText={setCopyName}
          error={fields.name}
          testID="copy-name"
        />
      </ConfirmDialog>
      <ConfirmDialog
        visible={confirm === "deactivate"}
        title={t("deactivateRoleTitle", { name: role?.name ?? "" })}
        body={t("deactivateRoleBody")}
        confirmLabel={t("deactivate")}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          role
            ? void act(
                () => call(rolesDeactivate({ path: { role_id: role.id } })),
                t("roleDeactivated"),
              )
            : undefined
        }
        testID="confirm-role-deactivate"
      />
      <ConfirmDialog
        visible={confirm === "delete"}
        danger
        title={t("deleteRoleTitle", { name: role?.name ?? "" })}
        body={t("deleteRoleBody")}
        confirmLabel={t("delete")}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() =>
          role
            ? void act(
                () => call(rolesDelete({ path: { role_id: role.id } })),
                t("roleDeleted"),
                true,
              )
            : undefined
        }
        testID="confirm-role-delete"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.lg },
  grow: { flex: 1 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  card: {
    borderWidth: 1,
    borderRadius: radius.card,
    padding: space.lg,
    gap: space.sm,
  },
  cardHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
