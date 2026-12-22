/** Access levels (web Roles.tsx): the list as cards with the number of people, and the plain-words
 * editor (templates, who they can see, what they can do, areas, a summary sentence). The editor
 * saves the same grants the web editor does (access.ts). */
import {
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
import { Lock, Plus, Power, PowerOff, Save, ShieldCheck, Trash2, Users } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { radius, space, useTheme } from "../theme";
import {
  Button,
  CheckRow,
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
  PEOPLE_ACTIONS,
  REACHES,
  SECTIONS,
  TEMPLATES,
  fromGrants,
  modelFromTemplate,
  summarize,
  toGrants,
  type AccessModel,
  type Reach,
} from "./access";
import { call, errorText, fieldErrors, useLoad, type Outcome } from "./api";
import { loadAllPermissions } from "./data";
import { flash, takeFlash } from "./flash";
import { OWNER_KEY, can, isOwner } from "./permissions";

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

const REACH_LABEL: Record<Reach, [MessageKey, MessageKey]> = {
  none: ["reachNone", "reachNoneHelp"],
  own: ["reachOwn", "reachOwnHelp"],
  reports: ["reachReports", "reachReportsHelp"],
  department: ["reachDepartment", "reachDepartmentHelp"],
  branch: ["reachBranch", "reachBranchHelp"],
  organization: ["reachOrganization", "reachOrganizationHelp"],
};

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
  const [confirm, setConfirm] = useState<"deactivate" | "delete" | null>(null);
  const system = Boolean(role?.is_system);
  const readOnly = system || !can(me, "accounts.role.manage");
  const noPeople = model.reach === "none";
  const grants = toGrants(model, permissions);
  const fields = fieldErrors(failure);
  const refusedSensitive =
    failure !== null &&
    !failure.ok &&
    (failure.status === 403 ||
      failure.code === "FORBIDDEN" ||
      failure.code === "PERMISSION_DENIED") &&
    grants.some((g) => g.permission === "people.employee.view_personal");

  // A sensitive right can be given only by an Owner; taking one away is always allowed.
  const sensitiveCodes = new Set(permissions.filter((p) => p.sensitive).map((p) => p.code));
  const lockedRight = (code: string) =>
    !isOwner(me) && sensitiveCodes.has(code) && !stored?.model.rights.has(code);
  const rightLabel = (code: string, label: MessageKey) =>
    lockedRight(code) ? `${t(label)} (${t("ownerOnlyGive")})` : t(label);

  const toggle = (code: string, on: boolean) => {
    const rights = new Set(model.rights);
    if (on) rights.add(code);
    else rights.delete(code);
    setModel({ ...model, rights });
  };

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
      {stored?.aligned && !readOnly ? <Notice>{t("alignedNotice")}</Notice> : null}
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

      <SectionCard title={t("peopleQuestion")}>
        <Txt variant="secondary" tone="secondary">
          {t("peopleQuestionHelp")}
        </Txt>
        {REACHES.map((reach) => (
          <RadioRow
            key={reach}
            label={t(REACH_LABEL[reach][0])}
            help={t(REACH_LABEL[reach][1])}
            checked={model.reach === reach}
            disabled={readOnly}
            onChange={() => setModel({ ...model, reach })}
            testID={`reach-${reach}`}
          />
        ))}
        <Txt variant="label" tone="secondary" style={styles.groupLabel}>
          {t("peopleActions")}
        </Txt>
        {PEOPLE_ACTIONS.map((action) => (
          <CheckRow
            key={action.code}
            label={rightLabel(action.code, action.label)}
            checked={!noPeople && model.rights.has(action.code)}
            disabled={readOnly || noPeople || lockedRight(action.code)}
            onChange={(on) => toggle(action.code, on)}
            testID={`right-${action.code}`}
          />
        ))}
      </SectionCard>

      {SECTIONS.map((section) => (
        <SectionCard key={section.key} title={t(section.title)}>
          <Txt variant="secondary" tone="secondary">
            {t(section.help)}
          </Txt>
          {section.items.map((item) => (
            <CheckRow
              key={item.code}
              label={rightLabel(item.code, item.label)}
              checked={model.rights.has(item.code)}
              disabled={readOnly || lockedRight(item.code)}
              onChange={(on) => toggle(item.code, on)}
              testID={`right-${item.code}`}
            />
          ))}
        </SectionCard>
      ))}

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
          {summarize(model)}
        </Txt>
        {model.kept.length > 0 ? (
          <Txt variant="secondary" tone="muted">
            {t("keptRights", { count: model.kept.length })}
          </Txt>
        ) : null}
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
  groupLabel: { marginTop: space.md },
  card: {
    borderWidth: 1,
    borderRadius: radius.card,
    padding: space.lg,
    gap: space.sm,
  },
  cardHead: { flexDirection: "row", alignItems: "center", gap: space.sm },
});
