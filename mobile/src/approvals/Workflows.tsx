/** Approval workflow settings (approvals.workflow.manage): the levels a request passes and who
 * decides at each. Requests already submitted keep the levels they were submitted with. */
import {
  approvalWorkflowsGet,
  approvalWorkflowsList,
  approvalWorkflowsPut,
  usersList,
  type ApprovalWorkflow,
} from "@orgflow/api-client";
import { ArrowDown, ArrowUp, GitBranch, Plus, Trash2 } from "lucide-react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useRoles } from "../admin/data";
import { flash, takeFlash } from "../admin/flash";
import { useSession } from "../SessionContext";
import { t, type MessageKey } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Picker,
  PickerField,
  Screen,
  SectionCard,
  Skeleton,
  Snackbar,
  StatusPill,
  SwitchRow,
  TextField,
  Txt,
  type PickerOption,
} from "../ui";

const RULES = ["line_manager", "department_head", "branch_head", "role", "user"] as const;
const ruleLabel = (rule: string) => t(`rule.${rule}` as MessageKey);

const WHEN = ["pass_up", "wait"] as const;
type When = (typeof WHEN)[number];
type LevelDraft = { rule: string; param: string; label: string; name: string; when: When };
type StoredLevel = {
  approver_rule: string;
  rule_param: string;
  rule_label?: string;
  name: string;
  when_unavailable?: When;
};

export function WorkflowList() {
  const loaded = useLoad(() => call(approvalWorkflowsList()), "workflows");
  const [message, setMessage] = useState("");
  const seen = useRef(false);
  const { reload } = loaded;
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
      testID="workflows"
      overlay={<Snackbar message={message} onDismiss={() => setMessage("")} />}
    >
      <SectionCard padded={false}>
        {!loaded.data ? (
          loaded.failed ? (
            <View style={styles.pad}>
              <ErrorText>{t("loadFailed")}</ErrorText>
              <Button label={t("retry")} kind="outlined" onPress={reload} />
            </View>
          ) : (
            <View style={styles.pad}>
              <Skeleton height={56} />
            </View>
          )
        ) : loaded.data.length === 0 ? (
          <EmptyState icon={GitBranch} title={t("workflowsEmpty")} />
        ) : (
          <ListGroup>
            {loaded.data.map((w) => (
              <ListRow
                key={w.key}
                icon={GitBranch}
                title={w.name}
                subtitle={`${(w.levels as unknown[]).length} · ${w.is_default ? t("workflowDefault") : w.subject_type}`}
                onPress={() =>
                  router.push({ pathname: "/admin/workflow/[key]", params: { key: w.key } })
                }
                testID={`workflow-${w.key}`}
              />
            ))}
          </ListGroup>
        )}
      </SectionCard>
    </Screen>
  );
}

export function UserChoice({
  label,
  value,
  error,
  onChange,
  testID,
  exclude,
}: {
  exclude?: string;
  label: string;
  value: { id: string; name: string } | null;
  error?: string;
  onChange: (value: { id: string; name: string }) => void;
  testID: string;
}) {
  const [open, setOpen] = useState(false);
  const [found, setFound] = useState<PickerOption[]>([]);
  const [searching, setSearching] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ticket = useRef(0);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const run = (query: string) => {
    if (timer.current) clearTimeout(timer.current);
    setSearching(true);
    timer.current = setTimeout(() => {
      const mine = ++ticket.current;
      void call(
        usersList({ query: { q: query.trim() || undefined, status: "active", page_size: 25 } }),
      ).then((r) => {
        if (mine !== ticket.current) return;
        setSearching(false);
        setFound(
          r.ok
            ? // You cannot name yourself as an approver; the server refuses it.
              r.data.results
                .filter((u) => u.id !== exclude)
                .map((u) => ({
                  key: u.id,
                  label: u.display_name || u.email,
                  detail: u.display_name ? u.email : undefined,
                }))
            : [],
        );
      });
    }, 250);
  };
  return (
    <>
      <PickerField
        label={label}
        value={value?.name}
        placeholder={t("workflowChoosePerson")}
        error={error}
        onPress={() => {
          setOpen(true);
          run("");
        }}
        testID={testID}
      />
      <Picker
        visible={open}
        title={label}
        options={found}
        selected={value?.id ?? null}
        searchable
        onSearch={run}
        loading={searching}
        searchPlaceholder={t("search")}
        onClose={() => setOpen(false)}
        onSelect={(key) => {
          setOpen(false);
          const hit = found.find((o) => o.key === key);
          if (key && hit) onChange({ id: key, name: hit.label });
        }}
        testID={`${testID}-picker`}
      />
    </>
  );
}

function toDrafts(workflow: ApprovalWorkflow): LevelDraft[] {
  return (workflow.levels as unknown as StoredLevel[]).map((l) => ({
    rule: l.approver_rule,
    param: l.rule_param,
    label: l.rule_label ?? "",
    name: l.name,
    when: l.when_unavailable === "wait" ? "wait" : "pass_up",
  }));
}

export function WorkflowEdit() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const loaded = useLoad(() => call(approvalWorkflowsGet({ path: { key } })), key);
  const roles = useRoles();
  return (
    <Screen testID="workflow-edit">
      {loaded.data ? (
        <Editor
          key={`${loaded.data.key}-${loaded.data.updated_at ?? "new"}`}
          workflow={loaded.data}
          // The Administrator access level cannot approve (it is not a data viewer).
          roles={(roles.data ?? []).filter((r) => r.is_active && !r.is_system)}
        />
      ) : loaded.failed ? (
        <>
          <ErrorText>{t("loadFailed")}</ErrorText>
          <Button label={t("retry")} kind="outlined" onPress={loaded.reload} />
        </>
      ) : (
        <Skeleton height={160} />
      )}
    </Screen>
  );
}

function Editor({
  workflow,
  roles,
}: {
  workflow: ApprovalWorkflow;
  roles: { id: string; name: string }[];
}) {
  const { me } = useSession();
  const [name, setName] = useState(workflow.name);
  const [active, setActive] = useState(workflow.is_active);
  const [levels, setLevels] = useState<LevelDraft[]>(() => toDrafts(workflow));
  const [pickRule, setPickRule] = useState<number | null>(null);
  const [pickRole, setPickRole] = useState<number | null>(null);
  const [pickWhen, setPickWhen] = useState<number | null>(null);
  const [noticeRoles, setNoticeRoles] = useState<{ id: string; name: string }[]>(
    () => (workflow.notice_only_roles ?? []) as { id: string; name: string }[],
  );
  const [pickNotice, setPickNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [error, setError] = useState("");
  const fields = fieldErrors(failure);

  const ruleOptions = useMemo<PickerOption[]>(
    () => RULES.map((r) => ({ key: r, label: ruleLabel(r) })),
    [],
  );
  const whenOptions = useMemo<PickerOption[]>(
    () => WHEN.map((w) => ({ key: w, label: t(`workflowWhen.${w}` as MessageKey) })),
    [],
  );
  const roleOptions = useMemo<PickerOption[]>(
    () => roles.map((r) => ({ key: r.id, label: r.name })),
    [roles],
  );
  const patch = (index: number, change: Partial<LevelDraft>) =>
    setLevels((all) => all.map((l, i) => (i === index ? { ...l, ...change } : l)));
  const move = (index: number, by: number) =>
    setLevels((all) => {
      const next = [...all];
      const [item] = next.splice(index, 1);
      if (item) next.splice(index + by, 0, item);
      return next;
    });

  async function save() {
    if (levels.length === 0) {
      setError(t("workflowAtLeastOne"));
      return;
    }
    setBusy(true);
    setError("");
    setFailure(null);
    const result = await call(
      approvalWorkflowsPut({
        path: { key: workflow.key },
        body: {
          name: name.trim(),
          is_active: active,
          notice_only_role_ids: noticeRoles.map((r) => r.id),
          levels: levels.map((l) => ({
            approver_rule: l.rule as (typeof RULES)[number],
            rule_param: l.rule === "user" || l.rule === "role" ? l.param : "",
            name: l.name.trim(),
            when_unavailable: l.when,
          })),
        },
      }),
    );
    setBusy(false);
    if (!result.ok) {
      setFailure(result);
      setError(errorText(result));
      return;
    }
    flash(t("workflowSaved"));
    router.back();
  }

  return (
    <>
      <TextField
        label={t("workflowName")}
        value={name}
        onChangeText={setName}
        error={fields.name}
        testID="workflow-name"
      />
      <SwitchRow
        label={t("workflowActive")}
        value={active}
        onChange={setActive}
        testID="workflow-active"
      />
      <Txt variant="sectionTitle" accessibilityRole="header">
        {t("workflowLevels")}
      </Txt>
      <Txt variant="secondary" tone="secondary">
        {t("workflowWhenHelp")}
      </Txt>
      {levels.map((level, index) => (
        <SectionCard
          key={index}
          title={t("workflowLevelTitle", { level: index + 1 })}
          testID={`workflow-level-${index + 1}`}
        >
          <View style={styles.gap}>
            <PickerField
              label={t("workflowApprover")}
              value={ruleLabel(level.rule)}
              onPress={() => setPickRule(index)}
              error={fields[`levels[${index}].approver_rule`]}
              testID={`workflow-rule-${index + 1}`}
            />
            {level.rule === "role" ? (
              <PickerField
                label={t("rule.role")}
                value={level.label || roles.find((r) => r.id === level.param)?.name}
                placeholder={t("workflowChooseRole")}
                onPress={() => setPickRole(index)}
                error={fields[`levels[${index}].rule_param`]}
                testID={`workflow-role-${index + 1}`}
              />
            ) : null}
            {level.rule === "user" ? (
              <UserChoice
                label={t("rule.user")}
                value={level.param ? { id: level.param, name: level.label } : null}
                error={fields[`levels[${index}].rule_param`]}
                onChange={(u) => patch(index, { param: u.id, label: u.name })}
                exclude={me?.user.id}
                testID={`workflow-user-${index + 1}`}
              />
            ) : null}
            <TextField
              label={t("workflowLevelName")}
              value={level.name}
              onChangeText={(v) => patch(index, { name: v })}
              error={fields[`levels[${index}].name`]}
              testID={`workflow-level-name-${index + 1}`}
            />
            <PickerField
              label={t("workflowWhenUnavailable")}
              value={t(`workflowWhen.${level.when}` as MessageKey)}
              onPress={() => setPickWhen(index)}
              error={fields[`levels[${index}].when_unavailable`]}
              testID={`workflow-when-${index + 1}`}
            />
            {levels.length > 1 ? (
              <View style={styles.moves}>
                <Button
                  label={t("workflowMoveUp", { level: index + 1 })}
                  kind="outlined"
                  icon={ArrowUp}
                  disabled={index === 0}
                  onPress={() => move(index, -1)}
                  testID={`workflow-up-${index + 1}`}
                />
                <Button
                  label={t("workflowMoveDown", { level: index + 1 })}
                  kind="outlined"
                  icon={ArrowDown}
                  disabled={index === levels.length - 1}
                  onPress={() => move(index, 1)}
                  testID={`workflow-down-${index + 1}`}
                />
              </View>
            ) : null}
            {levels.length > 1 ? (
              <Button
                label={t("workflowRemoveLevel", { level: index + 1 })}
                kind="danger"
                icon={Trash2}
                onPress={() => setLevels((all) => all.filter((_, i) => i !== index))}
                testID={`workflow-remove-${index + 1}`}
              />
            ) : null}
          </View>
        </SectionCard>
      ))}
      {fields.levels ? <ErrorText>{fields.levels}</ErrorText> : null}
      <Button
        label={t("workflowAddLevel")}
        kind="outlined"
        icon={Plus}
        onPress={() =>
          setLevels((all) => [
            ...all,
            { rule: "line_manager", param: "", label: "", name: "", when: "pass_up" },
          ])
        }
        testID="workflow-add-level"
      />
      <SectionCard title={t("workflowNoticeTitle")} testID="workflow-notice">
        <View style={styles.gap}>
          <Txt variant="secondary" tone="secondary">
            {t("workflowNoticeBody")}
          </Txt>
          {noticeRoles.length === 0 ? (
            <Txt variant="secondary" tone="muted">
              {t("workflowNoticeNone")}
            </Txt>
          ) : null}
          {noticeRoles.map((role) => (
            <Button
              key={role.id}
              label={t("workflowNoticeRemove", { name: role.name })}
              kind="outlined"
              icon={Trash2}
              onPress={() => setNoticeRoles((all) => all.filter((r) => r.id !== role.id))}
              testID={`workflow-notice-remove-${role.name}`}
            />
          ))}
          <PickerField
            label={t("workflowNoticeAdd")}
            placeholder={t("workflowChooseRole")}
            onPress={() => setPickNotice(true)}
            error={fields.notice_only_role_ids}
            testID="workflow-notice-add"
          />
        </View>
      </SectionCard>
      <ErrorText>{error}</ErrorText>
      <Button label={t("save")} busy={busy} onPress={() => void save()} testID="workflow-save" />
      {workflow.is_default ? <StatusPill label={t("workflowDefault")} tone="neutral" /> : null}

      <Picker
        visible={pickRule !== null}
        title={t("workflowApprover")}
        options={ruleOptions}
        selected={pickRule !== null ? (levels[pickRule]?.rule ?? null) : null}
        onClose={() => setPickRule(null)}
        onSelect={(key) => {
          if (pickRule !== null && key)
            patch(pickRule, {
              rule: key,
              ...(key === "user" || key === "role" ? {} : { param: "", label: "" }),
            });
          setPickRule(null);
        }}
        testID="workflow-rule-picker"
      />
      <Picker
        visible={pickWhen !== null}
        title={t("workflowWhenUnavailable")}
        options={whenOptions}
        selected={pickWhen !== null ? (levels[pickWhen]?.when ?? null) : null}
        onClose={() => setPickWhen(null)}
        onSelect={(key) => {
          if (pickWhen !== null && (key === "pass_up" || key === "wait"))
            patch(pickWhen, { when: key });
          setPickWhen(null);
        }}
        testID="workflow-when-picker"
      />
      <Picker
        visible={pickNotice}
        title={t("workflowNoticeAdd")}
        options={roleOptions.filter((o) => !noticeRoles.some((r) => r.id === o.key))}
        selected={null}
        onClose={() => setPickNotice(false)}
        onSelect={(key) => {
          const found = roleOptions.find((o) => o.key === key);
          if (key && found) setNoticeRoles((all) => [...all, { id: key, name: found.label }]);
          setPickNotice(false);
        }}
        testID="workflow-notice-picker"
      />
      <Picker
        visible={pickRole !== null}
        title={t("rule.role")}
        options={roleOptions}
        selected={pickRole !== null ? (levels[pickRole]?.param ?? null) : null}
        onClose={() => setPickRole(null)}
        onSelect={(key) => {
          if (pickRole !== null && key)
            patch(pickRole, {
              param: key,
              label: roleOptions.find((o) => o.key === key)?.label ?? "",
            });
          setPickRole(null);
        }}
        testID="workflow-role-picker"
      />
    </>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  gap: { gap: space.md },
  moves: { gap: space.sm },
});
